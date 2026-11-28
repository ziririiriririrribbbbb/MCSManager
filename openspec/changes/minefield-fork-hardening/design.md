# Design

- **Facade, not a new engine.** `panel/src/app/routers/agent_router.ts` only calls existing daemon commands (`file/edit`, `file/list`, `file/compress`, `file/delete`, `file/mkdir`) and applies the same checks as `/api/files/*` (instance ownership via `isHaveInstanceByUuid`, `canFileManager`). Path confinement stays in the daemon `FileManager`.
- **Backups** are zip archives under `<instance>/backups/` (everything in the instance root except `backups/`). No third-party or cloud storage.
- **Removal over disabling** for outbound features: dead code is deleted so it cannot be re-enabled by a config edit.
- **Compatibility:** persisted configs containing removed keys load fine (unknown keys are ignored by the storage deep-copy).
- **Fresh-install-only defaults** (loopback bind) follow the existing `dataPlane` pattern so upgrades are not broken.
