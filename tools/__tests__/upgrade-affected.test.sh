#!/usr/bin/env bash
set -uo pipefail

# Pins tools/upgrade-harness/affected.mjs, which decides whether a PR runs the
# upgrade harness. The failure it exists to catch is a false "false": migration
# code changes and the harness never runs, so most cases assert a true.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/upgrade-harness/affected.mjs"
WORK=$(mktemp -d)
REPO="$WORK/repo"
trap 'rm -rf "$WORK"' EXIT

export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

failures=0

# Shaped like the real overrides: one with options (not the scope), one setting
# the rule to "error", one registering runners. Comments and a trailing comma
# because oxlint reads its config as JSONC.
SCOPE_OXLINTRC='{
    // migration scope below
    "overrides": [
        {
            "files": ["packages/*/src/**"],
            "rules": { "pera/no-outcome-logs-in-migrations": ["error", { "scope": "store-migrate" }] }
        },
        {
            "files": ["packages/database/src/migrations/**", "extensions/provider/src/keystore/{migrations,repairs}/**", "**/*.migration.ts"],
            "excludeFiles": ["**/__tests__/**"],
            "rules": { "pera/no-outcome-logs-in-migrations": "error" }
        },
        {
            "files": ["packages/migrate/src/migrate/runMigration.ts"],
            /* a block comment holding "a // string" */
            "rules": { "pera/migration-runners-report": ["error", { "runners": ["runMigration"] }] },
        },
    ]
}'

# The script derives its root from its own location, so the copy inside the
# throwaway repo is the one that runs. $1 = the .oxlintrc.json to commit.
new_repo() {
    rm -rf "$REPO"
    mkdir -p "$REPO/tools/upgrade-harness" "$REPO/docs" "$REPO/packages/database/src/migrations"
    cp "$SCRIPT" "$REPO/tools/upgrade-harness/affected.mjs"
    printf '%s\n' "$1" > "$REPO/.oxlintrc.json"
    printf '# docs\n' > "$REPO/docs/README.md"
    printf 'CREATE TABLE a (id TEXT);\n' > "$REPO/packages/database/src/migrations/0000_initial.sql"
    git -C "$REPO" init -q
    git -C "$REPO" add -A
    git -C "$REPO" commit -q -m base
    git -C "$REPO" tag base
}

# $1 = path relative to the repo, $2 = contents
change() {
    mkdir -p "$(dirname "$REPO/$1")"
    printf '%s\n' "$2" > "$REPO/$1"
    git -C "$REPO" add -A
    git -C "$REPO" commit -q -m change
}

# $1 label  $2 expected exit  $3 text stdout must equal (empty skips)
# $4 text stderr must contain (empty skips)  $5.. arguments, default `--base base`
run_case() {
    local label="$1" want="$2" out_want="$3" err_needle="$4"
    shift 4
    local args=("$@")
    [ "${#args[@]}" -gt 0 ] || args=(--base base)
    local out err status
    out=$(node "$REPO/tools/upgrade-harness/affected.mjs" "${args[@]}" 2>"$WORK/err")
    status=$?
    err=$(cat "$WORK/err")
    if [ "$status" -ne "$want" ]; then
        echo "  FAIL  ${label}: expected exit ${want}, got ${status}"
        echo "        stdout: ${out}"
        echo "        stderr: ${err}"
        failures=$((failures + 1))
    elif [ -n "$out_want" ] && [ "$out" != "$out_want" ]; then
        echo "  FAIL  ${label}: expected stdout '${out_want}', got '${out}'"
        failures=$((failures + 1))
    elif [ -n "$err_needle" ] && [[ "$err" != *"$err_needle"* ]]; then
        echo "  FAIL  ${label}: stderr does not mention '${err_needle}'"
        echo "        ${err}"
        failures=$((failures + 1))
    else
        echo "  ok    ${label}"
    fi
}

echo "-- migration code runs the harness"
new_repo "$SCOPE_OXLINTRC"
change packages/database/src/migrations/0099_x.sql 'ALTER TABLE a ADD b TEXT;'
run_case "a new SQL migration" 0 "affected=true" "packages/database/src/migrations/0099_x.sql (migration scope)"

new_repo "$SCOPE_OXLINTRC"
change packages/notes/src/stores/notes.v2.migration.ts 'export const m = 1'
run_case "a store migration file" 0 "affected=true" "notes.v2.migration.ts (migration scope)"

new_repo "$SCOPE_OXLINTRC"
change extensions/provider/src/keystore/repairs/0003_x.ts 'export const r = 1'
run_case "a brace glob in the scope" 0 "affected=true" "repairs/0003_x.ts (migration scope)"

new_repo "$SCOPE_OXLINTRC"
change packages/migrate/src/migrate/runMigration.ts 'export const run = 1'
run_case "a registered migration runner" 0 "affected=true" "runMigration.ts (migration scope)"

new_repo "$SCOPE_OXLINTRC"
change packages/database/src/migrations/__tests__/x.spec.ts 'it("x", () => {})'
run_case "a spec the scope excludes still counts" 0 "affected=true" "(migration scope)"

new_repo "$SCOPE_OXLINTRC"
change apps/mobile/src/modules/notes/store.ts "export const useNotes = create()(guardedPersist(init, { name: 'notes' }))"
run_case "a persisted store outside every listed path" 0 "affected=true" "apps/mobile/src/modules/notes/store.ts (persisted store)"

new_repo "$SCOPE_OXLINTRC"
change release-fixtures/v9.0.0/manifest.json '{}'
run_case "a release fixture" 0 "affected=true" "release-fixtures/v9.0.0/manifest.json (harness)"

new_repo "$SCOPE_OXLINTRC"
change migrations.lock 'sqlite 0099_x abc'
run_case "the migration lock" 0 "affected=true" "migrations.lock (harness)"

new_repo "$SCOPE_OXLINTRC"
change packages/accounts/src/store/backfillAccountRecords.ts 'export const backfill = 1'
run_case "the account backfill a broken migration patches" 0 "affected=true" "backfillAccountRecords.ts (harness)"

new_repo "$SCOPE_OXLINTRC"
change apps/mobile/src/bootstrap/preReact.ts 'export const initRuntime = () => {}'
run_case "the boot path the harness runs" 0 "affected=true" "preReact.ts (harness)"

new_repo "$SCOPE_OXLINTRC"
change extensions/platform-react-native/src/services/key-value-storage.ts 'export class RNKeyValueStorageService {}'
run_case "the platform service the boot reads blobs through" 0 "affected=true" "key-value-storage.ts (harness)"

new_repo "$SCOPE_OXLINTRC"
change apps/mobile/src/test-utils/platform-driver-test.ts 'export const getPlatformServices = () => ({})'
run_case "the test platform driver the boot imports" 0 "affected=true" "platform-driver-test.ts (harness)"

new_repo "$SCOPE_OXLINTRC"
change apps/mobile/src/test-utils/mocks/expo.ts "vi.mock('expo', () => ({}))"
run_case "a native stub the boot imports" 0 "affected=true" "mocks/expo.ts (harness)"

new_repo "$SCOPE_OXLINTRC"
change 'patches/@algorandfoundation__react-native-keystore@1.0.0-canary.21.patch' 'diff --git a/x b/x'
run_case "a patch to a library the harness boots" 0 "affected=true" "canary.21.patch (harness)"

new_repo "$SCOPE_OXLINTRC"
change "packages/database/src/migrations/0099_café.sql" 'ALTER TABLE a ADD c TEXT;'
run_case "a non-ASCII path" 0 "affected=true" "0099_café.sql (migration scope)"

new_repo "$SCOPE_OXLINTRC"
change apps/mobile/src/modules/notes/store.ts "export const useNotes = create()(guardedPersist(init, { name: 'notes' }))"
git -C "$REPO" tag -f base >/dev/null
git -C "$REPO" rm -q apps/mobile/src/modules/notes/store.ts
git -C "$REPO" commit -q -m delete
run_case "a deleted persisted store" 0 "affected=true" "store.ts (persisted store)"

new_repo "$SCOPE_OXLINTRC"
git -C "$REPO" rm -q packages/database/src/migrations/0000_initial.sql
git -C "$REPO" commit -q -m delete
run_case "a deleted migration" 0 "affected=true" "0000_initial.sql (migration scope)"

new_repo "$SCOPE_OXLINTRC"
git -C "$REPO" mv packages/database/src/migrations/0000_initial.sql docs/initial.sql
git -C "$REPO" commit -q -m move
run_case "a migration moved out of scope" 0 "affected=true" "0000_initial.sql (migration scope)"

echo "-- unrelated changes skip it"
new_repo "$SCOPE_OXLINTRC"
change docs/README.md '# docs, edited'
run_case "a docs-only change" 0 "affected=false" ""

new_repo "$SCOPE_OXLINTRC"
change apps/mobile/src/modules/x/y.tsx 'export const Y = () => null'
run_case "an unrelated app file" 0 "affected=false" ""

new_repo "$SCOPE_OXLINTRC"
change packages/accounts/src/x.ts 'export const x = 1'
run_case "an override with options is not the migration scope" 0 "affected=false" ""

new_repo "$SCOPE_OXLINTRC"
run_case "no change at all" 0 "affected=false" ""

echo "-- errors never read as false"
new_repo '{ "overrides": [] }'
change docs/README.md '# docs, edited'
run_case "no migration-scope override" 2 "" "no-outcome-logs-in-migrations"

new_repo '{ "overrides": '
change docs/README.md '# docs, edited'
run_case "an unparseable .oxlintrc.json" 2 "" ".oxlintrc.json"

new_repo "$SCOPE_OXLINTRC"
run_case "a base ref that does not resolve" 2 "" "does not resolve" --base no-such-ref
run_case "no --base" 2 "" "usage" --check

if [ "$failures" -gt 0 ]; then
    echo "upgrade-affected: ${failures} failure(s)"
    exit 1
fi
echo "upgrade-affected: all checks passed"
