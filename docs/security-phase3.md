# Nia Capital OS — Phase 3: Security and Owner Control

## Core Guarantee
The founder retains exclusive authority over consequential business actions. No autonomous agent, worker, or unauthenticated caller may self-approve or execute prohibited external actions.

## Default Execution State
- `execution_allowed = false`
- `execution_authorized = false`
- `execution_performed = false`
- `autonomous_execution = false`
- `external_execution_allowed = false`
- `human_approval_required = true`

## Prohibited Autonomous Actions
`submit_application`, `send_external_communication`, `sign_contract`, `make_purchase`, `transfer_funds`, `change_payment_config`, `make_legal_filing`, `publish_announcement`, `delete_protected_record`, `deploy_production`.

## Controls Implemented
- **Owner Auth (`aios/security/password-auth.js`):** `scrypt` password hashing, `timingSafeEqual` verification, server-side opaque sessions with TTL & revocation, CSRF tokens, login rate limiting, and audit events.
- **Edge Guards (`aios/security/edge-guards.js`):** `HttpOnly`/`Secure`/`SameSite` session cookies, security headers, CORS allowlists, and request-size limits.
- **Execution Governor (`aios/security/execution-governor.js`):** Canonical SHA-256 argument binding, expiration enforcement, single-use execution claims, evidence recording, and strict `READ_ONLY` blocking.
