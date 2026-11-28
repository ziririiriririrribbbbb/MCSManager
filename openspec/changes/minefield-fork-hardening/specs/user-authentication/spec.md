# Spec Delta

## ADDED Requirements

### Requirement: Header-only API keys
API keys SHALL be accepted only in the `x-request-api-key` header, never in the query string. Malformed or unknown keys SHALL count as failed attempts toward the per-IP ban, and a banned IP SHALL receive the rate-limit error.

#### Scenario: Query-string key
- **WHEN** a request carries `?apikey=<valid key>` and no header
- **THEN** it is treated as unauthenticated

#### Scenario: Brute force
- **WHEN** an IP sends more than 5 invalid API keys inside the failure window
- **THEN** further requests from that IP are rejected until the ban expires

### Requirement: Strong credentials by default
Passwords SHALL be 12-128 characters with upper-case, lower-case and a digit. Generated API keys SHALL be 256-bit random values; enabling a key again rotates it. `enableApiKey` SHALL default to `ONLY_ADMIN`.

### Requirement: Integration test mode two-factor opt-in
The unsafe integration-test bypass SHALL require both the CLI flag and `MCSM_ALLOW_UNSAFE_TEST_MODE=1` in the process environment.
