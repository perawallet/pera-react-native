#!/usr/bin/env bash
set -uo pipefail

# Pins check-migration-lock.mjs, the half of the migration lock that stops the
# lock itself being rewritten. The failure it exists to catch is a FALSE PASS,
# so every case drives it against a throwaway repo whose lock was edited.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-migration-lock.mjs"
WORK=$(mktemp -d)
REPO="$WORK/repo"
trap 'rm -rf "$WORK"' EXIT

export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

HASH_A=$(printf 'a%.0s' $(seq 64))
HASH_B=$(printf 'b%.0s' $(seq 64))
HASH_C=$(printf 'c%.0s' $(seq 64))
LINE_1="sqlite 0000_initial ${HASH_A}"
LINE_2="keystore keystore-repairs/1 ${HASH_B}"
LINE_3="sqlite 0001_second ${HASH_C}"

failures=0

# The script derives its root from its own location, so the copy inside the
# throwaway repo is the one that runs. $1 = the lock lines on the base commit,
# one per line; empty means the base has no lock.
new_repo() {
    rm -rf "$REPO"
    mkdir -p "$REPO/tools"
    cp "$SCRIPT" "$REPO/tools/check-migration-lock.mjs"
    git -C "$REPO" init -q
    if [ -n "$1" ]; then
        printf '# header\n%s\n' "$1" > "$REPO/migrations.lock"
    fi
    git -C "$REPO" add -A
    git -C "$REPO" commit -q -m base
    git -C "$REPO" tag base
}

# $1 label  $2 expected exit  $3 optional text the output must contain
# $4.. the script's arguments, default `--base base`
run_case() {
    local label="$1" want="$2" needle="${3:-}"
    shift 3
    local args=("$@")
    [ "${#args[@]}" -gt 0 ] || args=(--base base)
    local output status
    output=$(node "$REPO/tools/check-migration-lock.mjs" "${args[@]}" 2>&1)
    status=$?
    if [ "$status" -ne "$want" ]; then
        echo "  FAIL  ${label}: expected exit ${want}, got ${status}"
        echo "        ${output}"
        failures=$((failures + 1))
    elif [ -n "$needle" ] && [[ "$output" != *"$needle"* ]]; then
        echo "  FAIL  ${label}: output does not mention '${needle}'"
        echo "        ${output}"
        failures=$((failures + 1))
    else
        echo "  ok    ${label}"
    fi
}

echo "── append-only edits pass"
new_repo ""
printf '# header\n%s\n' "$LINE_1" > "$REPO/migrations.lock"
run_case "a base without a lock, head adds one" 0 ""

new_repo "$(printf '%s\n%s' "$LINE_1" "$LINE_2")"
printf '%s\n' "$LINE_3" >> "$REPO/migrations.lock"
run_case "head appends a line" 0 ""

new_repo "$(printf '%s\n%s' "$LINE_1" "$LINE_2")"
printf '# header\n%s\n%s\n%s\n' "$LINE_3" "$LINE_2" "$LINE_1" > "$REPO/migrations.lock"
run_case "head has the base lines in another order plus more" 0 ""

echo "── changes that must fail"
new_repo "$(printf '%s\n%s' "$LINE_1" "$LINE_2")"
printf '# header\nsqlite 0000_initial %s\n%s\n' "$HASH_C" "$LINE_2" > "$REPO/migrations.lock"
run_case "a hash changed" 1 "sqlite 0000_initial"

new_repo "$(printf '%s\n%s' "$LINE_1" "$LINE_2")"
printf '# header\n%s\n' "$LINE_1" > "$REPO/migrations.lock"
run_case "a line removed" 1 "keystore keystore-repairs/1"

new_repo "$(printf '%s\n%s' "$LINE_1" "$LINE_2")"
rm "$REPO/migrations.lock"
run_case "the lock deleted" 1 "append-only"

echo "── bad usage"
new_repo "$LINE_1"
run_case "a base ref that does not resolve" 2 "" --base no-such-ref
run_case "no --base" 2 "" --check

if [ "$failures" -gt 0 ]; then
    echo "check-migration-lock: ${failures} failure(s)"
    exit 1
fi
echo "check-migration-lock: all checks passed"
