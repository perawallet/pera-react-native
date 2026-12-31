#!/usr/bin/env bash
set -uo pipefail

# A release or alpha tag starts a build whose scripts can read every signing
# key, so both CIs must refuse a commit that main or a support branch doesn't
# contain before any of those scripts runs. Pins the Bitrise step (as stored in
# the config, since that copy is what a pushed commit can't change), the pera-ci
# gate job, and where each one sits.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BITRISE_YML="$ROOT_DIR/.bitrise/bitrise.yml"
PIPELINES_YML="$ROOT_DIR/ci/pipelines.yml"
GATE_SCRIPT="$ROOT_DIR/ci/jobs/release-branch-gate.sh"
GATE_TITLE="Refuse a commit outside main and support branches"
GATE_JOB="release-branch-gate"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/gate.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

# --- Bitrise: where the step sits ------------------------------------------

# One line per workflow that clones: "<workflow> <title of the step after the clone>".
BITRISE_LAYOUT=$(ruby -ryaml -e '
  workflows = YAML.load_file(ARGV[0])["workflows"]
  workflows.each do |name, workflow|
    steps = workflow["steps"] || []
    clone = steps.index { |step| step.keys.first.start_with?("git-clone@") }
    next unless clone
    after = steps[clone + 1]
    title = after && (after.values.first || {})["title"]
    puts "#{name} #{title}"
  end
' "$BITRISE_YML")

check "every cloning workflow of the pipelines clones" \
    "_android-build _ios-build _web-build check-store-submission dispatch-e2e generate-changelog test" \
    "$(awk '{ print $1 }' <<<"$BITRISE_LAYOUT" | sort | xargs)"

while read -r workflow title; do
    check "$workflow runs the gate right after its clone" "$GATE_TITLE" "$title"
done <<<"$BITRISE_LAYOUT"

# Every copy of the step, written out to run below.
ruby -ryaml -e '
  workflows = YAML.load_file(ARGV[0])["workflows"]
  workflows.each do |name, workflow|
    (workflow["steps"] || []).each do |step|
      body = step.values.first || {}
      next unless body["title"] == ARGV[1]
      content = body["inputs"].find { |input| input.key?("content") }["content"]
      File.write(File.join(ARGV[2], "bitrise-gate-#{name}.sh"), content)
    end
  end
' "$BITRISE_YML" "$GATE_TITLE" "$WORK"

check "the step is the same in every workflow" 1 \
    "$(for f in "$WORK"/bitrise-gate-*.sh; do cksum <"$f"; done | sort -u | wc -l | xargs)"
BITRISE_GATE="$WORK/bitrise-gate-test.sh"

# --- pera-ci: every job that holds secrets waits for the gate --------------

PIPELINE_LAYOUT=$(ruby -ryaml -e '
  pipelines = YAML.load_file(ARGV[0], aliases: true)["pipelines"]
  %w[release nightly submit-extension].each do |pipeline|
    jobs = pipelines.fetch(pipeline).fetch("jobs")
    gate = jobs[ARGV[1]]
    puts "#{pipeline} gate #{gate ? (gate["secrets"] ? "has-secrets" : "no-secrets") : "missing"}"
    closure = lambda do |name, seen = []|
      (jobs.dig(name, "needs") || []).each do |need|
        next if seen.include?(need)
        seen << need
        closure.call(need, seen)
      end
      seen
    end
    jobs.each do |name, job|
      next if name == ARGV[1] || !job["secrets"] || job["always_run"]
      puts "#{pipeline} #{name} #{closure.call(name).include?(ARGV[1]) ? "gated" : "ungated"}"
    end
  end
' "$PIPELINES_YML" "$GATE_JOB")

for pipeline in release nightly submit-extension; do
    check "$pipeline has the gate job, holding no secrets" "$pipeline gate no-secrets" \
        "$(grep "^$pipeline gate " <<<"$PIPELINE_LAYOUT")"
done
while read -r pipeline job verdict; do
    [ "$job" = gate ] && continue
    check "$pipeline/$job waits for the gate" gated "$verdict"
done <<<"$PIPELINE_LAYOUT"
check "the pipelines have signing jobs to gate" yes \
    "$(grep -q ' android-production gated$' <<<"$PIPELINE_LAYOUT" &&
        grep -q ' web-staging gated$' <<<"$PIPELINE_LAYOUT" && echo yes || echo no)"

# --- Both gates against real repositories -----------------------------------

REMOTE="$WORK/origin.git"
git init -q --bare "$REMOTE"
SEED="$WORK/seed"
git init -q -b main "$SEED"
(
    cd "$SEED" || exit 1
    git config user.email t@t.t
    git config user.name t
    git config commit.gpgsign false
    git remote add origin "$REMOTE"
    git commit -q --allow-empty -m initial
    git commit -q --allow-empty -m reviewed
    git tag -a v7.2.0-rc.1 -m v7.2.0-rc.1
    git push -q origin main v7.2.0-rc.1

    git checkout -q -b support/v7.1.0 HEAD~1
    git commit -q --allow-empty -m "support fix"
    git tag -a v7.1.1 -m v7.1.1
    git push -q origin support/v7.1.0 v7.1.1

    # Only the tag reaches origin, which is all a release build needs.
    git checkout -q -b side main
    git commit -q --allow-empty -m "never reviewed"
    git tag -a v9.9.9-rc.1 -m v9.9.9-rc.1
    git push -q origin v9.9.9-rc.1

    git checkout -q -b feature/x main
    git commit -q --allow-empty -m "pushed, not merged"
    git tag -a v9.9.9-alpha.1 -m v9.9.9-alpha.1
    git push -q origin feature/x v9.9.9-alpha.1
)

# A checkout of $1 the way CI makes one, then each gate's exit status there.
run_gates() { # $1 tag  [$2 extra clone flags]
    local dir
    dir=$(mktemp -d "$WORK/checkout.XXXXXX")
    # shellcheck disable=SC2086
    git clone -q ${2:-} --branch "$1" "file://$REMOTE" "$dir" 2>/dev/null || return 1
    (cd "$dir" && bash "$BITRISE_GATE" >/dev/null 2>&1)
    local bitrise=$?
    (cd "$dir" && CI_SHA=$(git rev-parse HEAD) bash "$GATE_SCRIPT" >/dev/null 2>&1)
    local peraci=$?
    echo "bitrise=$bitrise pera-ci=$peraci"
}

PASS="bitrise=0 pera-ci=0"
REFUSE="bitrise=1 pera-ci=1"

check "a tag on main builds" "$PASS" "$(run_gates v7.2.0-rc.1)"
check "a tag on a support branch builds" "$PASS" "$(run_gates v7.1.1)"
check "a tag on an unmerged commit is refused" "$REFUSE" "$(run_gates v9.9.9-rc.1)"
check "a tag on a pushed, unmerged branch is refused" "$REFUSE" "$(run_gates v9.9.9-alpha.1)"
# The pera-ci job can't read origin after the clone, so it must not need it.
# Only that gate runs here: the Bitrise one fetches.
run_peraci_offline() { # $1 tag  $2 extra clone flags
    local dir
    dir=$(mktemp -d "$WORK/checkout.XXXXXX")
    # shellcheck disable=SC2086
    git clone -q ${2:-} --branch "$1" "file://$REMOTE" "$dir" 2>/dev/null || return 1
    git -C "$dir" remote set-url origin "$WORK/unreadable.git"
    (cd "$dir" && CI_SHA=$(git rev-parse HEAD) bash "$GATE_SCRIPT" >/dev/null 2>&1; echo $?)
}

check "pera-ci: unreadable origin, a tag on main builds" 0 "$(run_peraci_offline v7.2.0-rc.1)"
check "pera-ci: unreadable origin, a tag on a support branch builds" 0 "$(run_peraci_offline v7.1.1)"
check "pera-ci: unreadable origin, an unmerged tag is refused" 1 "$(run_peraci_offline v9.9.9-rc.1)"
check "pera-ci: unreadable origin, a shallow clone with main's ref builds" 0 \
    "$(run_peraci_offline v7.2.0-rc.1 '--depth 1 --no-single-branch')"
check "pera-ci: unreadable origin, a shallow clone without main's ref fails closed" 1 \
    "$(run_peraci_offline v7.2.0-rc.1 '--depth 1')"

# The verdict is origin's, not the checkout's: a commit only a local main
# holds was never pushed for review.
dir=$(mktemp -d "$WORK/checkout.XXXXXX")
git clone -q --branch v9.9.9-rc.1 "file://$REMOTE" "$dir" 2>/dev/null
(cd "$dir" && git update-ref refs/remotes/origin/main HEAD)
check "a stale local origin/main holding the commit is refused" 1 \
    "$(cd "$dir" && bash "$BITRISE_GATE" >/dev/null 2>&1; echo $?)"

git --git-dir="$REMOTE" update-ref -d refs/heads/main
check "no main on origin: refused" "$REFUSE" "$(run_gates v7.2.0-rc.1)"

if [ "$failures" -gt 0 ]; then
    echo "$failures check(s) failed"
    exit 1
fi
echo "all checks passed"
