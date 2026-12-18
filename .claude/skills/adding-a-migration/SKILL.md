---
description: Add or change a migration of stored data - SQL, persisted store, keystore revision or legacy import step
---

# Adding a migration

The steps live in `docs/MIGRATIONS.md`; this skill is the order to read them in.

1. Read "Invariants" and "Migration code (lint scope)" in `docs/MIGRATIONS.md`.
2. Find the mechanism in "Mechanisms", then follow its subsection under "Adding a migration": what to
   add, the kit calls, the spec and fixture, the lock entry.
3. Look up the kit calls the subsection names in "Read result", "Verified-delete gate", "Outcome
   reporter" and "Snapshot".
4. Never edit a shipped migration; a fix is a new one.
5. Verify, as "Checking an upgrade" says:

```sh
pnpm upgrade:affected --base origin/main
pnpm lint:lanekeep
pnpm check:migration-lock --base origin/main
pnpm localnet && pnpm test:upgrade && pnpm test:upgrade --faults
```
