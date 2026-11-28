# Security — mcsmanager-minefield

This fork of [MCSManager](https://github.com/MCSManager/MCSManager) is meant to be driven by an automated
agent through an API key. That makes the panel a high-value target (file write + console access to every
instance), so the code was audited and everything that talks to the outside world without an operator's
explicit action was removed.

**Reporting a vulnerability in this fork:** open a *private security advisory* on this repository
(GitHub → Security → Report a vulnerability). Do not post details in public issues.

## 1. Scope and method

Reviewed: `panel/src`, `daemon/src`, `common/src`, `frontend/src`, `frontend/index.html`, build/release
scripts, GitHub workflows, `docker`/`prod-scripts`, package manifests. Method: repository-wide search for
network primitives (`axios`, `fetch`, `http(s).request`, `io()`, WebSocket), process execution
(`child_process`, `eval`, `new Function`), hard-coded hosts/secrets, and manual review of every hit, plus
`npm audit` per package. This is a code review, **not** a penetration test and not a guarantee.

## 2. What was removed, and why

| Removed | Where | Why |
| --- | --- | --- |
| **Telemetry beacon** to `statistics.mcsmanager.com` (version + start time, on boot and every 24 h) | `panel/src/app/service/user_statistics.ts` | Unsolicited outbound call; leaks install/uptime/version. |
| **"Business mode" / redeem platform** ping (hourly POST of `panelId` + `registerCode`), the `/api/exchange/*` router, `exchange_service`, `businessMode`/`businessId`/`panelId`/`registerCode` settings, renewal dialog | `panel/src/app/version.ts`, `routers/instance_exchange_router.ts`, `service/exchange_service.ts`, frontend | Third-party commerce integration; periodic identifier exfiltration channel; SSO-token exchange with an external host. |
| **Remote self-update** (manifest fetch from GitHub/`mcsmanager.com`, download + overlay of code on disk, panel→daemon forwarding), `common/src/upgrade.ts`, update UI, update scripts, `updateSourceUrl*` settings | panel, daemon, common, frontend, `scripts/`, `docs/auto-update.md` | Downloads and installs executable code at an admin click; classic supply-chain / compromised-source RCE path. Updates are now done by rebuilding from source you reviewed. |
| **Release / Docker publish workflows** | `.github/workflows/release.yml`, `docker.yml` | Publish artifacts and the update manifest with upstream secrets; irrelevant and risky in a fork. |
| **Admin SSRF proxies** `ALL /api/instance/forward` and `ALL /api/auth/proxy` (fetch arbitrary URL with arbitrary method/body from the panel host) | `instance_admin_router.ts`, `login_router.ts` | Let any admin key reach internal services/metadata endpoints through the panel. Nothing in the UI used them. |
| **Iframe bridge** (`IframeBox`, `IframeModal`) | `frontend/src/components` | Auto-minted an API key and posted it (and node/daemon info) with `postMessage(…, "*")` to an embedded page (default `http://localhost:5174`). Dead code, but a key-exfiltration primitive. |
| **OpenFRP remnants** (class downloading a binary from `mcsmanager.oss-cn-guangzhou.aliyuncs.com`, stored tunnel tokens, `FRPC_PATH`) | `daemon/src/entity/commands/task/openfrp.ts`, config | Remote binary download + third-party tunnel credentials. |
| **CurseForge proxy** `api.curse.tools` | `mod_manager_service.ts` | Unofficial third-party proxy in the middle of mod downloads. Search/versions for CurseForge now return empty; Modrinth, SpigotMC (Spiget) remain. |
| **Default market URL** `script.mcsmanager.com/market.json` and the migration that re-wrote it | `setting.ts`, `version_adapter.ts` | The quick-install catalog defines download URLs and start commands installed on your host. Default is now empty (disabled). |
| **`?apikey=` query authentication** | `permission.ts`, `passport_service.ts` | Keys in URLs leak into reverse-proxy/access logs, browser history and `Referer`. Header only now. |
| Unused / risky npm packages: `crypto` (deprecated npm shim shadowing the Node built-in name), `open`, `os-utils` (panel/daemon), `i18n`, `node-schedule` (panel), `@types/vue-i18n` | `package.json` | Smaller attack surface; nothing used them. |

No hidden back door, hard-coded credential, or obfuscated code was found. Hard-coded values that remain
are non-secret (public URLs, default ports). Items reviewed and judged intentional:

- `--unsafe-integration-test-mode=<key>` is a documented permission bypass for the integration test
  runner. Hardened: it now also requires `MCSM_ALLOW_UNSAFE_TEST_MODE=1` in the environment, so the flag
  alone does nothing. **Never set that variable on a real deployment.**
- `daemon` `child_process` use is process/PTY/zip management of instances; it was not exhaustively
  fuzzed (see risk 1: an admin can already run arbitrary commands by design).

## 3. Hardened defaults

- API keys: header-only; `enableApiKey` defaults to `ONLY_ADMIN`; generated keys are 256-bit random;
  re-enabling rotates the key (old one dies immediately); invalid keys feed the per-IP failure counter.
- Login/API brute force: ban after **5** failures in 10 min (was 10), ban lasts 10 min.
- Passwords: **12–128** chars with upper, lower and digit (was 9–36), enforced on install, user create,
  and password change (backend and UI).
- Panel (`httpIp`) and daemon (`ip`) bind to **127.0.0.1** on fresh installs; data plane is `proxy` so the
  browser never needs the daemon port. Only 80/443 (and SSH) are opened by the installer's `ufw` rules.
- `crossDomain` (CORS `*`) off, `allowUsePreset` off, market URL empty.
- systemd units run as an unprivileged user with `NoNewPrivileges`, `ProtectSystem=strict`, empty
  capability set and a restricted address-family list.
- Dependencies pinned to exact versions (`.npmrc` `save-exact`), lockfiles kept in sync; install with `npm ci`.

## 4. Dependency audit (npm audit, after `npm audit fix`)

All **production** advisories in `common` are fixed. Remaining (not auto-fixable without breaking majors):

| Package | Where | Advisory | Assessment |
| --- | --- | --- | --- |
| `zod` < 4.6.6 (via `koa-body`) | panel, daemon | memory exhaustion validating huge collections | Not used on request validation paths by this code; DoS only. Track `koa-body` 8. |
| `uuid` < 11.1.1 (via `koa-session`, `dockerode`) | panel, daemon | missing bounds check for v3/v5/v6 **when a buffer is passed** | Code only calls `v4()` without a buffer: not reachable. |
| `i18next` < 26.3.4 | panel, daemon | `deepExtend` prototype/builtin corruption (DoS) | Inputs are the bundled language files, not user data. Major upgrade deferred. |
| `@intlify/*` (vue-i18n 9) , `echarts` | frontend | message-compiler / chart advisories | Messages come from bundled JSON; no user-controlled i18n sources or chart options. |
| `vitest`/`esbuild`/`tinypool`/`minimatch`/`glob` | dev only | dev-server & test tooling | Not shipped in production bundles. |

Re-run `npm audit --omit=dev` in each package before every deployment.

## 5. Remaining risks (read these)

1. **An administrator API key is root-equivalent on the host's instances**: admins can set an instance's
   start command and create files, i.e. run arbitrary commands as the `mcsm` user (or inside Docker). Keep
   the key in a secret manager, restrict the API path by IP at the reverse proxy, rotate it regularly.
2. **Native helper binaries are downloaded unpinned** (`MCSManager/PTY` "latest", `Zip-Tools` "latest") and
   executed by the daemon. The installer records SHA-256 hashes (`daemon/lib/SHA256SUMS`) but cannot prove
   provenance. Verify them out-of-band and pass `MCSM_LIB_SHA256_FILE` to pin them.
3. **Remaining outbound requests (all operator- or user-initiated, none periodic):** Modrinth API, Mojang
   launcher metadata, Spiget/SpigotMC (mod manager); Docker Hub token/registry check (image tag lookup);
   Azul `api.azul.com` (Java runtime manager); Steam CDN (Windows SteamCMD only); the SSO provider you
   configure; URLs a user submits to *download from URL* (SSRF-guarded: private/loopback targets refused);
   a market URL if you set one. Block egress at the firewall if you do not need them.
4. **Legacy MD5 password hashes** from very old MCSManager versions are still accepted at login (fresh
   installs use bcrypt only). Reset those users' passwords after migrating.
5. **API keys are stored in plain text** in `panel/data/User/*.json` (upstream design) (the daemon key is in
   `daemon/data/Config/global.json`; the installer writes the panel config with mode 0600 and the units set
   a restrictive `UMask`). Protect the data directories and back them up encrypted. Panel sessions use a
   per-process random cookie key, so a panel restart logs everyone out.
6. **First-run installer endpoint** (`/api/auth/install`) lets the first caller create the admin while no
   user exists. The installer script creates the admin immediately on loopback; if you install by hand, do
   it before exposing the panel.
7. Frontend renders admin-supplied markdown (`loginInfo`, descriptions) via `sanitize-html`; a malicious
   *administrator* is out of scope.
8. The OpenSpec spec `auto-update`/`release-artifacts` still exist in `openspec/specs/` until the change
   `minefield-fork-hardening` is archived.
9. Integration tests and a few daemon tests need network/loopback access to run; they were not all
   executed in the audit environment (see the pull request for the exact test status).
