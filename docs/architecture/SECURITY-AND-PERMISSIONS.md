# Security and Permissions

**Status:** Mandatory design requirements; implementation pending.

## Security principles
- Deny by default; grant least privilege.
- Enforce authorization in the backend, never only in the dashboard UI.
- Separate human identities, AI role identities, service accounts and workers.
- Use synthetic data for development and test environments.
- Keep secrets out of GitHub, logs, screenshots and client-side bundles.
- Do not place SASCO confidential data or real customer information in this repository.

## Proposed roles
- **CEO:** full company oversight and reserved approvals.
- **COO:** operational coordination within delegated authority.
- **Deputy COO:** delegated operational authority only.
- **Department Manager:** manage assigned department tasks and recommend decisions.
- **Project Manager:** create/assign project tasks within approved scope.
- **Employee/Agent:** access only assigned tasks and permitted tools.
- **Finance:** prepare financial records; payments and commitments require separate approval.
- **Security Reviewer:** read relevant security evidence and record findings; cannot approve own exceptions.
- **Auditor/Read-only:** inspect permitted records without mutation.

Exact permissions must be mapped to actions and tested before implementation.

## Sensitive actions requiring explicit approval
- customer quotation, contract or delivery commitment;
- purchase, subscription or API spending outside approved caps;
- production deployment or external integration;
- access to/export of sensitive data;
- destructive changes, account changes or permission escalation;
- security exceptions and release acceptance where required.

## Secrets and credentials
Use environment variables for local development and an approved secret manager for production. Never commit .env files, tokens, API keys, private keys or database passwords. Rotate credentials after suspected exposure. Redact secrets from logs.

## Application protections
- Strong authentication and session management.
- Server-side role and resource-level authorization.
- Input validation and output encoding.
- CSRF protection where cookie-based sessions require it.
- Rate limiting and abuse controls.
- Secure headers, dependency scanning and secret scanning.
- Encrypted transport and appropriately protected backups.
- Audit logs for privileged actions.
- Regular patching and vulnerability response.

## AI-specific protections
Treat customer input, uploaded files, web pages and tool output as untrusted data. Prevent prompt injection from granting new permissions. Tool calls must use explicit allowlists and validated arguments. Do not let an agent read unrelated customer projects or secrets.

## Audit event fields
Record actor, role, action, target, timestamp, request/correlation ID, outcome, approval reference and relevant before/after metadata. Avoid logging passwords, API keys or unnecessary personal data.
