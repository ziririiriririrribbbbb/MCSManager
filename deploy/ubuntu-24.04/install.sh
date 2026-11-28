#!/usr/bin/env bash
# mcsmanager-minefield installer for Ubuntu 24.04 LTS (run as root from a checkout of this repo).
#
#   sudo ./deploy/ubuntu-24.04/install.sh
#
# What it does:  Java 25 (apt) + Node.js (pinned tarball, sha256-verified) -> builds panel/daemon/
# frontend from THIS checkout (npm ci, exact lockfiles) -> installs to /opt/mcsmanager -> creates an
# unprivileged `mcsm` user -> installs hardened systemd units -> creates the first admin with a random
# password -> enables ufw with only SSH/HTTP/HTTPS open.
# It never opens the panel (23333) or daemon (24444) port to the network.
#
# Optional environment variables:
#   MCSM_ADMIN_USER=admin          first administrator name
#   MCSM_JAVA_PACKAGE=openjdk-25-jre-headless
#   MCSM_LIB_SHA256_FILE=/path     sha256sum file used to verify the PTY / Zip-Tools binaries
#   MCSM_SKIP_FIREWALL=1           do not touch ufw
set -euo pipefail

NODE_VERSION="22.23.5"
INSTALL_DIR="/opt/mcsmanager"
SERVICE_USER="mcsm"
ADMIN_USER="${MCSM_ADMIN_USER:-admin}"
JAVA_PACKAGE="${MCSM_JAVA_PACKAGE:-openjdk-25-jre-headless}"
CRED_FILE="/etc/mcsmanager/initial-admin.txt"
PANEL_PORT=23333
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

log() { printf '\n==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo)"
# shellcheck disable=SC1091
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] && [ "${VERSION_ID:-}" = "24.04" ] || die "this script supports Ubuntu 24.04 only (found ${PRETTY_NAME:-unknown})"
[[ "${ADMIN_USER}" =~ ^[A-Za-z0-9_.-]{3,32}$ ]] || die "MCSM_ADMIN_USER must match [A-Za-z0-9_.-]{3,32}"

case "$(uname -m)" in
  x86_64) NODE_ARCH="x64"; LIB_ARCH="x64" ;;
  aarch64) NODE_ARCH="arm64"; LIB_ARCH="arm64" ;;
  *) die "unsupported CPU architecture: $(uname -m)" ;;
esac

log "Installing OS packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends ca-certificates curl xz-utils build-essential python3 unzip ufw jq
if ! apt-get install -y --no-install-recommends "${JAVA_PACKAGE}"; then
  die "${JAVA_PACKAGE} is not available from your apt sources. Enable the 'universe'/'updates' pockets or set MCSM_JAVA_PACKAGE (e.g. openjdk-21-jre-headless) and re-run. Third-party Java repositories are intentionally not added automatically."
fi
java -version 2>&1 | head -1

log "Installing Node.js ${NODE_VERSION} (checksum-verified tarball from nodejs.org)"
if [ ! -x "${INSTALL_DIR}/node/bin/node" ] || [ "$("${INSTALL_DIR}/node/bin/node" -v)" != "v${NODE_VERSION}" ]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "${tmp}"' EXIT
  base="https://nodejs.org/dist/v${NODE_VERSION}"
  tarball="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  curl -fsSL --proto '=https' --tlsv1.2 -o "${tmp}/${tarball}" "${base}/${tarball}"
  curl -fsSL --proto '=https' --tlsv1.2 -o "${tmp}/SHASUMS256.txt" "${base}/SHASUMS256.txt"
  (cd "${tmp}" && grep " ${tarball}\$" SHASUMS256.txt | sha256sum -c -) || die "Node.js checksum mismatch"
  mkdir -p "${INSTALL_DIR}"
  rm -rf "${INSTALL_DIR}/node"; mkdir -p "${INSTALL_DIR}/node"
  tar -xJf "${tmp}/${tarball}" -C "${INSTALL_DIR}/node" --strip-components=1
fi
export PATH="${INSTALL_DIR}/node/bin:${PATH}"
node -v

log "Creating service user and directories"
id -u "${SERVICE_USER}" >/dev/null 2>&1 || useradd --system --create-home --home-dir "${INSTALL_DIR}/home" --shell /usr/sbin/nologin "${SERVICE_USER}"
mkdir -p "${INSTALL_DIR}/web" "${INSTALL_DIR}/daemon" /etc/mcsmanager

log "Building from ${SRC_DIR} (npm ci, exact lockfiles)"
cd "${SRC_DIR}"
export BUNDLE=1
# Root workspace deps (e.g. async-mutex used by panel). --ignore-scripts: the root "install"
# script would otherwise re-run npm install in every package.
npm ci --ignore-scripts --no-audit --no-fund
(cd common && npm ci --no-audit --no-fund && npm run build)
for d in daemon panel frontend; do (cd "$d" && npm ci --no-audit --no-fund); done
(cd daemon && npm run build)
(cd panel && npm run build)
(cd frontend && npm run build)

log "Installing build output"
install -m 0644 daemon/production/app.js "${INSTALL_DIR}/daemon/app.js"
install -m 0644 panel/production/app.js "${INSTALL_DIR}/web/app.js"
install -m 0644 daemon/package.json "${INSTALL_DIR}/daemon/package.json"
install -m 0644 panel/package.json "${INSTALL_DIR}/web/package.json"
rm -rf "${INSTALL_DIR}/web/public"; mkdir -p "${INSTALL_DIR}/web/public"
cp -r frontend/dist/. "${INSTALL_DIR}/web/public/"

log "Downloading native helper binaries (PTY terminal, zip tools) for linux/${LIB_ARCH}"
LIB_DIR="${INSTALL_DIR}/daemon/lib"; mkdir -p "${LIB_DIR}"
for pair in \
  "pty_linux_${LIB_ARCH}|https://github.com/MCSManager/PTY/releases/download/latest/pty_linux_${LIB_ARCH}" \
  "file_zip_linux_${LIB_ARCH}|https://github.com/MCSManager/Zip-Tools/releases/latest/download/file_zip_linux_${LIB_ARCH}" \
  "7z_linux_${LIB_ARCH}|https://github.com/MCSManager/Zip-Tools/releases/latest/download/7z_linux_${LIB_ARCH}"; do
  name="${pair%%|*}"; url="${pair#*|}"
  curl -fsSL --proto '=https' --tlsv1.2 -o "${LIB_DIR}/${name}" "${url}"
  chmod 0755 "${LIB_DIR}/${name}"
done
if [ -n "${MCSM_LIB_SHA256_FILE:-}" ]; then
  (cd "${LIB_DIR}" && sha256sum -c "${MCSM_LIB_SHA256_FILE}") || die "native binary checksum mismatch"
else
  (cd "${LIB_DIR}" && sha256sum pty_* file_zip_* 7z_* | tee SHA256SUMS)
  echo "NOTE: upstream publishes these binaries without a pinned version. Hashes were recorded in ${LIB_DIR}/SHA256SUMS;" \
       "compare them with a trusted source and pass MCSM_LIB_SHA256_FILE on future runs."
fi

log "Installing systemd units"
install -m 0644 "${SRC_DIR}/deploy/ubuntu-24.04/mcsm-daemon.service" /etc/systemd/system/mcsm-daemon.service
install -m 0644 "${SRC_DIR}/deploy/ubuntu-24.04/mcsm-web.service" /etc/systemd/system/mcsm-web.service
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}/web" "${INSTALL_DIR}/daemon" "${INSTALL_DIR}/home"
chown -R root:root "${INSTALL_DIR}/node"
systemctl daemon-reload

log "First start (generates daemon key and default configs, loopback only)"
systemctl enable --now mcsm-daemon.service
for _ in $(seq 1 30); do [ -f "${INSTALL_DIR}/daemon/data/Config/global.json" ] && break; sleep 1; done
systemctl enable --now mcsm-web.service
for _ in $(seq 1 30); do [ -f "${INSTALL_DIR}/web/data/SystemConfig/config.json" ] && break; sleep 1; done

log "Hardening panel config for reverse-proxy use"
systemctl stop mcsm-web.service
cfg="${INSTALL_DIR}/web/data/SystemConfig/config.json"
tmpcfg="$(mktemp)"
jq '.httpIp="127.0.0.1" | .httpPort=23333 | .reverseProxyMode=true | .reverseProxyHeader="X-Real-IP"
    | .dataPlane="proxy" | .loginCheckIp=true | .crossDomain=false | .enableApiKey="ONLY_ADMIN"
    | .allowUsePreset=false | .presetPackAddr=""' "${cfg}" > "${tmpcfg}"
install -m 0600 -o "${SERVICE_USER}" -g "${SERVICE_USER}" "${tmpcfg}" "${cfg}"; rm -f "${tmpcfg}"
systemctl start mcsm-web.service
for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:${PANEL_PORT}/" && break; sleep 1; done

log "Registering the local daemon as a panel node is done in the UI (Nodes -> Add)."
echo "Daemon key: ${INSTALL_DIR}/daemon/data/Config/global.json (field \"key\"; never share it)."

log "Creating the first administrator"
if [ ! -f "${CRED_FILE}" ]; then
  ADMIN_PASS="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 20)Aa1"
  body="$(jq -n --arg u "${ADMIN_USER}" --arg p "${ADMIN_PASS}" '{username:$u,password:$p}')"
  if curl -fsS -X POST -H 'Content-Type: application/json' -d "${body}" "http://127.0.0.1:${PANEL_PORT}/api/auth/install" >/dev/null; then
    umask 077
    printf 'user=%s\npassword=%s\n' "${ADMIN_USER}" "${ADMIN_PASS}" > "${CRED_FILE}"
    echo "Initial admin written to ${CRED_FILE} (mode 600). Log in, change the password, then delete the file."
  else
    echo "Could not create the admin automatically (an account may already exist)."
  fi
fi

if [ -z "${MCSM_SKIP_FIREWALL:-}" ]; then
  log "Firewall: allow only SSH, HTTP, HTTPS"
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw --force enable
fi

log "Done"
cat <<MSG
Panel listens on 127.0.0.1:${PANEL_PORT} only. Put a TLS reverse proxy in front of it:
  see deploy/nginx-mcsmanager.conf and README-minefield.md.
Logs:     journalctl -u mcsm-web -u mcsm-daemon -f
Services: systemctl status mcsm-web mcsm-daemon
MSG
