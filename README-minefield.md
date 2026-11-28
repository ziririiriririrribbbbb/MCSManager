# mcsmanager-minefield

A hardened fork of [MCSManager](https://github.com/MCSManager/MCSManager) for running Minecraft servers
under the control of an automation / AI agent through an **API key**.

- No telemetry, no remote self-update, no third-party backup/cloud/commerce integrations — see
  [SECURITY.md](SECURITY.md) for exactly what was removed and what risk remains.
- Agent REST API (instances, console, files, backups, schedules): [docs/agent-api.md](docs/agent-api.md).
- Secure defaults: loopback binds, header-only admin API keys, 12+ character passwords, login/API ban.

## Install on Ubuntu 24.04

```bash
git clone https://github.com/ziririiriririrribbbbb/MCSManager.git && cd MCSManager
sudo ./deploy/ubuntu-24.04/install.sh
```

The script installs Java 25 (`openjdk-25-jre-headless` from apt) and a checksum-verified Node.js 22 under
`/opt/mcsmanager`, builds this checkout with `npm ci`, installs two hardened systemd services
(`mcsm-daemon`, `mcsm-web`) running as user `mcsm`, creates the first administrator with a random password
(`/etc/mcsmanager/initial-admin.txt`, mode 600 — change it, then delete the file) and enables `ufw` for
SSH/80/443 only. The panel listens on `127.0.0.1:23333`, the daemon on `127.0.0.1:24444`; neither is
exposed.

If Java 25 is not in your apt sources, set `MCSM_JAVA_PACKAGE=openjdk-21-jre-headless` (or install a JDK
yourself) and re-run.

## HTTPS reverse proxy (recommended)

Use [`deploy/nginx-mcsmanager.conf`](deploy/nginx-mcsmanager.conf): TLS termination (certbot), WebSocket
upgrade for the terminal, `X-Real-IP` so the login/API ban sees real client IPs (the installer already sets
`reverseProxyMode`). Optionally restrict `/api/` to your agent's IP. Caddy works too
(`reverse_proxy 127.0.0.1:23333`).

## First steps

1. Open `https://your-domain`, log in with the generated admin, change the password.
2. *Nodes → Add*: address `ws://127.0.0.1:24444`, key = `"key"` in
   `/opt/mcsmanager/daemon/data/Config/global.json` (`sudo jq -r .key …`).
3. *Personal settings → API key*: enable; use it as `x-request-api-key` (see the API doc).

```bash
curl -s -H "x-request-api-key: $KEY" https://your-domain/api/service/remote_services_list
```

## Operate

```bash
systemctl status mcsm-web mcsm-daemon
journalctl -u mcsm-web -u mcsm-daemon -f
```

Update = `git pull`, review the diff, re-run the install script (data in `/opt/mcsmanager/*/data` is kept).
Development and the original docs: [README.md](README.md), [DEVELOPMENT.md](DEVELOPMENT.md).
Licensed under Apache-2.0 like upstream; upstream copyright notices are retained.
