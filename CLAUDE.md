# Pera Wallet

React Native monorepo for Pera Wallet, a non-custodial Algorand crypto wallet. **Always use `pnpm`** for all commands.

```sh
pnpm build                          # Run to confirm no type/compile issues
pnpm pre-push --no-fail-on-error    # Run before completing any task
pnpm test:unit                      # Fast tests; use while iterating, not `pnpm test`
pnpm test                           # Full suite (unit + mobile integration); run once at the end of a task
pnpm --filter mobile test:unit <path> -t <filterpattern> # Run specific mobile tests; always pass a path too, or vitest collects (transforms + spins up jsdom for) all ~250 spec files before the name filter applies
```

While iterating: run only the individual test file(s) you're touching, and move on. Don't re-run `pnpm test`/`pnpm test:unit` for the whole repo after every change; save the full-repo run for the end of the task.

## Architecture

The platform layer (`extensions/*`: storage, keystore, Ledger and device adapters) is reached from `packages/*` via `getProvider()`.

Component, styling and folder conventions for the app live in `apps/mobile/CLAUDE.md`.

A change to stored data (SQL, a persisted store, the keystore, a Pera 6 import step) follows "Adding a migration" in `docs/MIGRATIONS.md`.

New lint rules: per-file syntax over linted source goes in oxlint (built-in, or the `pera` plugin in `packages/devtools/oxlint/`); anything needing tests/tooling coverage, other files' content or cross-file facts goes in lanekeep (`lanekeep/README.md`).

## Hooks (CRITICAL)

Naming, locations and the React Query / Zustand rules live in `.claude/rules/hooks.md`, which loads when you work with a hook or a component. Read it before writing a new hook in a folder you haven't opened yet.

## Numbers & Precision (CRITICAL)

All monetary/financial values (amounts, balances, prices, fees) use `Decimal` from `decimal.js` as the internal representation. **Never** use JS `number` for financial amounts; it loses precision beyond 2^53.

Always use the **named import** (`{ Decimal }`), never the default import. Always construct with `new Decimal(...)`, never bare `Decimal(...)` without `new`.

### Boundary Rules

| Boundary                   | From                   | To                        | How                                                                                                                            |
| -------------------------- | ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| API response → app         | `string` (JSON)        | `Decimal`                 | Wrap in `new Decimal(...)` in transformer functions                                                                            |
| AlgoKit/blockchain → app   | `bigint`               | `Decimal`                 | Use `microAlgosToAlgos()` or `baseUnitsToDisplayUnits()`                                                                       |
| Chain contract → app       | `Decimal` (base units) | `Decimal` (display units) | `baseUnitsToDisplayUnits()` / `toDecimalUnits()` at the UI or persistence edge; chain-contract types never carry display units |
| App → display              | `Decimal`              | formatted `string`        | Use `formatNumber`/`formatCurrency` from `@perawallet/wallet-core-shared`                                                      |
| App → transaction building | `Decimal`              | `bigint`                  | Use `toBigInt()` or `algosToMicroAlgosBigInt()` from `@perawallet/wallet-core-shared`                                          |
| App → database             | `Decimal`              | `TEXT`                    | Automatic via `decimalColumn`, no manual conversion needed                                                                     |

### Conversion Utilities

Canonical conversion helpers live in `@perawallet/wallet-core-shared` (`baseUnitsToDisplayUnits`, `displayUnitsToBaseUnits`, `toBigInt`, `microAlgosToAlgos`, `algosToMicroAlgosBigInt`), with asset-aware wrappers `toWholeUnits`/`toDecimalUnits` in `@perawallet/wallet-core-assets`.

### Rules

- Domain model fields for amounts/balances/prices **MUST** be typed as `Decimal`, not `string` or `number`
- `bigint` is only used at the blockchain boundary (AlgoKit types, transaction building, balance validation)
- Always document units in JSDoc: specify whether a field is in base units or display units
- Global Decimal config (precision 80, ROUND_HALF_UP) is initialized via `initDecimalConfig()` from `@perawallet/wallet-core-shared`

## TypeScript

- `type` for props, unions, simple shapes; `interface` for data models that may be extended
- Boolean props: prefix with `is`, `has`, `can`, `should` (`isLoading`, `hasError`)
- Event handler props: `on` prefix (`onPress`); internal handlers: `handle` prefix (`handlePress`)
- Named exports only, no default exports

## Comments (CRITICAL)

**The code says what. Comments say why, and only when the why isn't obvious.** Default to no comment. Most code needs none.

Write a comment only when one of these is true:

- **Non-obvious rationale**: why this approach over the obvious one, a constraint from an external system, a deliberate ordering
- **A trap**: a workaround, a footgun, something that looks wrong but is right, something that will break if changed
- **Units, ranges, encodings** that the type can't express (base units vs display units, microAlgos, seconds vs ms)

Delete or don't write:

- Restatements of the code (`// Set the loading state`, `// Map over accounts`)
- JSDoc that repeats the signature (`@param address The address`, `@returns The result`)
- Banner/section dividers (`// ===== Types =====`), narration of a file's structure
- "This hook does X" on a hook already named `useX`
- Change log or process narration (`// Added for PERA-1234`, `// Previously this used…`); that's what git is for
- Commented-out code

Sizing: one line is the norm. Three is a lot. Past that, either the code needs restructuring or the explanation belongs in `docs/`.

```typescript
// Bad — restates the code, pads with structure
/**
 * Resolves the account balance.
 * This function takes an account and returns its balance.
 * @param account The account to resolve the balance for
 * @returns The balance as a Decimal
 */

// Good — the why the reader can't derive
// Indexer returns base units as strings; wrap before any arithmetic to avoid 2^53 loss.
```

Keep JSDoc on exported package APIs where it earns its place (units, constraints, gotchas), and drop the ceremony that doesn't.

## Documentation (CRITICAL)

Same rule as comments, one level up: **record the decision and the reason, never the journey.** The full rules live in `.claude/rules/documentation.md`, which loads when you work with a Markdown file.

## Import Order

```typescript
// 1. React
import React, { useState, useCallback } from 'react'
// 2. Third-party
import { useQuery } from '@tanstack/react-query'
// 3. @perawallet packages
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
// 4. Path aliases (@components, @modules, @hooks, etc.)
import { PWButton } from '@components/core'
// 5. Relative imports
import { useStyles } from './styles'
```

## Testing

Unit tests are required for hooks, utils, stores, transformers and core/shared components. Module-level components and screens are covered by integration tests instead, so test their `use[Name]` hook. Conventions and what to avoid live in `.claude/rules/testing.md`, which loads when you work with a spec file.

## Translations

A value that carries an i18n key as data is typed `I18nKey` and minted with `i18nKey('whole.key')` from `@perawallet/wallet-core-chain-contract`; `pera/i18n-key-exists` checks the literal, and casting to `I18nKey` is banned.

## Work Completion

Before reporting any task complete:

1. `pnpm pre-push --no-fail-on-error` must pass (includes `lint:docs`)
2. `pnpm test` must pass (the full suite; this is the one point in a task where the full run belongs, and everything before it uses `pnpm test:unit` or a single-file run)
3. Tests written for any new code
4. For major changes: `pnpm build` must pass

# Compact instructions

When compacting, keep the ticket id, the path of the plan being executed, the files changed so far and any test or lint failure still open.
