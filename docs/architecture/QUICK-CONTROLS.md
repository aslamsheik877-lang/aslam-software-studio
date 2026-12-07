# CEO Dashboard — Quick Controls

**Status:** Approved for blueprint; not implemented.

All four controls require server-side authorization, confirmation before execution, visible status and immutable audit history.

## 1. Start Work (Company)
Purpose: allow authorised leadership to resume eligible company task processing.
- Permission: CEO; COO only if explicitly delegated.
- Confirmation: show queued work, paused categories and expected provider budget impact.
- Safety: do not bypass approvals, spending caps, QA or security gates.
- Audit: requester, timestamp, scope, previous state and result.

## 2. Enable CEO Away Mode
Purpose: reduce CEO interruptions while keeping routine permitted work moving.
- Permission: CEO enables; only CEO can disable unless a documented emergency recovery role is approved.
- Confirmation: show delegated roles, expiry/return behaviour and reserved CEO-only actions.
- Safety: no automatic approval of payments, contracts, customer commitments, production deployment, security exceptions or irreversible actions.
- Audit: activation, delegation policy, expiry, override and deactivation.

## 3. Request Overtime
Purpose: submit a request for additional work capacity.
- Permission: authorised department/project managers may request; CEO or explicitly authorised approver decides.
- Confirmation: show project, reason, people/agent capacity, duration and cost estimate.
- Safety: a request does not itself authorise spending or change employment terms.
- Audit: requester, approver, decision, approved limit and timestamps.

## 4. Pause Non-Urgent Tasks
Purpose: pause eligible low-priority tasks during incidents, capacity limits or CEO direction.
- Permission: CEO; COO within delegated scope.
- Confirmation: show affected task count, projects and exclusions.
- Safety: never silently pause security incidents, backup jobs, recovery work or tasks marked critical. Define safe handling for currently running jobs.
- Audit: scope, exclusions, actor, reason, time and resume event.

## Common control contract
1. Read current state and calculate impact.
2. Verify the caller's role and scope.
3. Present an explicit confirmation.
4. Re-check permissions and state at execution time.
5. Execute an idempotent command.
6. Persist result and audit event.
7. Display success or failure from the actual backend response.

Controls must fail closed if authorization, database state or audit recording is unavailable.
