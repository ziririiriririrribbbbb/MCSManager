# Spec Delta

## Purpose

Agent-oriented REST facade for file read/write and instance backups.

## ADDED Requirements

### Requirement: Authenticated file read and write
The panel SHALL expose `GET /api/agent/v1/files/read` and `PUT /api/agent/v1/files/write`, requiring a valid user session or `x-request-api-key`, ownership of the target instance, and file management being enabled for non-administrators.

#### Scenario: Read a file
- **WHEN** an authorized caller requests `files/read` with `daemonId`, `uuid` and `target`
- **THEN** the response contains the file text

#### Scenario: Caller does not own the instance
- **WHEN** a non-administrator targets an instance not assigned to them
- **THEN** the panel responds 403 and performs no daemon call

#### Scenario: Oversized write
- **WHEN** `content` exceeds 5 MiB
- **THEN** the panel rejects the request

### Requirement: Zip backups
The panel SHALL create, list and delete zip backups stored in the instance's `backups/` directory, validating backup names against `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`.

#### Scenario: Create a backup
- **WHEN** an authorized caller POSTs `/api/agent/v1/backups`
- **THEN** a zip of the instance root excluding `backups/` is written to `backups/<name>.zip`

#### Scenario: Path traversal in name
- **WHEN** the name contains `/` or `..`
- **THEN** the request is rejected
