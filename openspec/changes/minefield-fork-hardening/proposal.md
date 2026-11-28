# Proposal

## Why

The `mcsmanager-minefield` fork is operated by an AI agent that drives the panel through an API key. The upstream product contains outbound telemetry, remote self-update, a third-party redeem platform, admin-reachable SSRF proxies and permissive defaults that are unacceptable for a panel that grants an automated actor file-write and command access to every instance.

## What Changes

- **ADDED** `/api/agent/v1` REST facade: clean file read/write and zip-based backups on top of existing daemon commands, documented in `docs/agent-api.md`.
- **REMOVED** outbound telemetry (`statistics.mcsmanager.com`), the "business mode" redeem ping and `exchange` router, the manifest-based self-update (panel, daemon, common, UI, scripts, release workflow), the OpenFRP remnants, the `/instance/forward` and `/auth/proxy` SSRF proxies, the iframe bridge that handed API keys to embedded pages, the third-party `api.curse.tools` CurseForge proxy, and the default market URL.
- **MODIFIED** defaults: API keys header-only and admin-only by default, 256-bit key generation, failed API-key attempts feed the per-IP ban, ban threshold 5, passwords 12-128 chars, panel and daemon bind to loopback on fresh installs, unsafe integration-test mode needs a second opt-in.
- **ADDED** Ubuntu 24.04 install script, systemd units, README, SECURITY.md audit report.
- Dependencies: audit fixes applied, unused/risky packages removed, versions pinned.

## Capabilities

### New Capabilities
- `agent-api`: agent-oriented REST facade (file read/write, backups).

### Modified Capabilities
- `auto-update`: removed.
- `release-artifacts`: update-manifest requirements removed.
- `user-authentication`: header-only API keys, password policy, test-mode opt-in.

## Impact

Breaking for upstream users: `?apikey=` query auth, update endpoints, redeem endpoints and `businessMode`/`panelId`/`updateSource*` settings no longer exist. Existing user data and instances are untouched.
