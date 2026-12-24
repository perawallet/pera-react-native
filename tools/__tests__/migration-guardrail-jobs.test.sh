#!/usr/bin/env bash
# The jobs docs/CI_AUTOMATION.md names under "Migration guardrails" must exist
# in ci-pr-checks.yml and be required by ci-passed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/ci-pr-checks.yml"
failures=0

jobs="$(sed -n '/^## Migration guardrails/,/^## Scripts/p' "$ROOT/docs/CI_AUTOMATION.md" |
    sed -nE 's/^\|.*\| `([a-z-]+)` *\|$/\1/p')"
required="$(sed -n '/^  ci-passed:/,/steps:/p' "$WORKFLOW")"

if [ -z "$jobs" ]; then
    echo "  FAIL  no job found in the Migration guardrails table"
    failures=1
fi

for job in $jobs; do
    if ! grep -qE "^  ${job}:$" "$WORKFLOW"; then
        echo "  FAIL  ${job} is documented but is not a job in ci-pr-checks.yml"
        failures=$((failures + 1))
    elif ! grep -qE "^ +- ${job}$" <<<"$required"; then
        echo "  FAIL  ${job} is not in ci-passed's needs"
        failures=$((failures + 1))
    else
        echo "  ok    ${job}"
    fi
done

if [ "$failures" -gt 0 ]; then
    echo "migration-guardrail-jobs: ${failures} failure(s)"
    exit 1
fi
echo "migration-guardrail-jobs: all checks passed"
