# Tasks

## 1. Audit-driven removals
- [x] 1.1 Remove telemetry, business mode/redeem, self-update, OpenFRP remnants, SSRF proxies, iframe bridge, CurseForge proxy, default market URL; verify with `cd panel && npm test`, `cd daemon && npm test`, `cd frontend && npm run type-check && npm test`.

## 2. Secure defaults
- [x] 2.1 Header-only API keys + ban integration, 256-bit keys, password policy, ban threshold, loopback defaults, test-mode opt-in; verify with `cd panel && npm test`.

## 3. Agent API
- [x] 3.1 Add `agent_router.ts` and `docs/agent-api.md`; verify with `cd panel && npm test` and the integration runner.

## 4. Dependencies
- [x] 4.1 `npm audit fix`, remove unused packages, pin exact versions; verify all suites.

## 5. Packaging and docs
- [x] 5.1 Ubuntu 24.04 install script, systemd units, README, SECURITY.md.
