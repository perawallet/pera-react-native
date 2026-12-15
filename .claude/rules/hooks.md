---
paths:
    - '**/hooks/**'
    - '**/use*.ts'
    - '**/*.tsx'
---

# Hooks (CRITICAL)

## Naming & Suffixes

| Type            | Suffix         | Tech           | Example                    |
| --------------- | -------------- | -------------- | -------------------------- |
| Data fetch      | `Query`        | TanStack Query | `useAccountBalancesQuery`  |
| Data mutate     | `Mutation`     | TanStack Query | `useCreateAccountMutation` |
| Local state     | `Store`        | Zustand        | `useAccountsStore`         |
| Component logic | Component name | React          | `useAccountCard`           |

## Locations

| Scope                 | Location                                                   |
| --------------------- | ---------------------------------------------------------- |
| Domain-level (shared) | `modules/[mod]/hooks/`                                     |
| Screen-specific       | Colocated: `modules/[mod]/screens/[Screen]/use[Screen].ts` |
| Component-specific    | Colocated: `[Component]/use[Component].ts`                 |

## Rules

- **Complex logic MUST be extracted** from component body into a colocated `use[ComponentName]` hook
- React Query is **REQUIRED** for all async requests; Zustand is **REQUIRED** for all local state
- Query and mutation hooks live in their domain package's `hooks/` folder (`src/hooks/`, or the sub-domain's); app modules call them. `no-restricted-imports` in `apps/mobile/.oxlintrc.json` blocks the raw TanStack hooks under `src/modules/**` (`useQueryClient` is fine)
- Cross-domain hooks: keep in origin domain, export via barrel, import via `@modules/[domain]`
- Declare an explicit `Use[Name]QueryResult` return type; return safe defaults (`data ?? []`) rather than the raw query object
