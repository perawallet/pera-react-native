#!/usr/bin/env bash
set -uo pipefail

# The E2E app carries a deeplink that rewrites wallet state on command, so what keeps it off every
# store and public install page is the shape of .bitrise/bitrise.yml. These pin that shape, plus
# the wiring that turns the uploaded builds into a device run.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export BITRISE_YML="${BITRISE_YML:-$ROOT_DIR/.bitrise/bitrise.yml}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

q() { # ruby expression over `y` (the parsed file); prints its value
    ruby -ryaml -e 'y = YAML.load_file(ENV["BITRISE_YML"])
def env_of(w) = (w["envs"] || []).reduce({}) { |m, h| m.merge(h) }
puts(eval(ARGV[0]))' "$1"
}

check "only the two E2E workflows set E2E_FIXTURES" "android-e2e ios-e2e" \
    "$(q 'y["workflows"].select { |_, w| env_of(w).key?("E2E_FIXTURES") }.keys.sort.join(" ")')"
check "only the two E2E workflows set E2E_BUILD" "android-e2e ios-e2e" \
    "$(q 'y["workflows"].select { |_, w| env_of(w).key?("E2E_BUILD") }.keys.sort.join(" ")')"
check "no app-level env sets either" "" \
    "$(q 'y["app"]["envs"].flat_map(&:keys).grep(/E2E_(FIXTURES|BUILD)/).join(" ")')"

for wf in android-e2e ios-e2e; do
    check "$wf builds the staging app" "staging" "$(q "env_of(y['workflows']['$wf'])['ENVIRONMENT']")"
    check "$wf sets the fixtures flag to exactly 1" "1" "$(q "env_of(y['workflows']['$wf'])['E2E_FIXTURES']")"
    check "$wf is marked as an E2E build" "true" "$(q "env_of(y['workflows']['$wf'])['E2E_BUILD']")"
    check "$wf does not reuse a build cache" "false" "$(q "env_of(y['workflows']['$wf'])['USE_CACHE']")"
    check "$wf runs no smoke gate" "" "$(q "(y['workflows']['$wf']['after_run'].grep(/smoke/) + [env_of(y['workflows']['$wf'])['RUN_SMOKE']]).compact.join(' ')")"
    check "$wf checks credentials up front" "true" "$(q "env_of(y['workflows']['$wf'])['RUN_E2E_UPLOAD']")"
    check "$wf is in the nightly pipeline" "yes" \
        "$(q "y['pipelines']['nightly-builds']['workflows'].key?('$wf') ? 'yes' : 'no'")"
    check "$wf is not in the release pipeline" "no" \
        "$(q "y['pipelines']['release-builds']['workflows'].key?('$wf') ? 'yes' : 'no'")"
done

check "android-e2e uploads after the build and before it publishes its row" \
    "_android-build _e2e-android _publish-result" "$(q 'y["workflows"]["android-e2e"]["after_run"].join(" ")')"
check "ios-e2e uploads after the build and before it publishes its row" \
    "_ios-build _e2e-ios _publish-result" "$(q 'y["workflows"]["ios-e2e"]["after_run"].join(" ")')"

# The shared build workflows' only exits for a build: a store/Firebase upload, or a public page.
for wf in _android-build _ios-build; do
    check "$wf skips its public install page for an E2E build" "yes" "$(q "
        steps = y['workflows']['$wf']['steps'].map { |s| s['deploy-to-bitrise-io@2'] }.compact
        pub = steps.select { |s| s['inputs'].any? { |h| h['is_enable_public_page'] == 'true' } }
        pub.size == 1 && pub[0]['run_if'] == '{{not (enveq \"E2E_BUILD\" \"true\")}}' ? 'yes' : 'no'")"
    check "$wf has one private deploy step that runs only for an E2E build" "yes" "$(q "
        steps = y['workflows']['$wf']['steps'].map { |s| s['deploy-to-bitrise-io@2'] }.compact
        priv = steps.select { |s| s['inputs'].any? { |h| h['is_enable_public_page'] == 'false' } }
        priv.size == 1 && priv[0]['run_if'] == '{{enveq \"E2E_BUILD\" \"true\"}}' ? 'yes' : 'no'")"
done

script_of() { # $1 workflow  $2 step title
    q "y['workflows']['$1']['steps'].find { |s| s['script@1'] && s['script@1']['title'] == '$2' }['script@1']['inputs'][0]['content']"
}
android_deploy="$(script_of _android-build 'Build & Deploy Android')"
check "the Android deploy step builds only for an E2E build, before any Firebase or Play lane" "yes" \
    "$(awk '/E2E_BUILD/ && !seen { seen = 1; e2e = NR } /fastlane android/ && !f { f = NR } END { print (e2e && f && e2e < f) ? "yes" : "no" }' <<<"$android_deploy")"
check "the Android E2E branch runs gradle and no fastlane" "0" \
    "$(awk '/E2E_BUILD/ { on = 1 } /elif/ { on = 0 } on && /fastlane/' <<<"$android_deploy" | wc -l | tr -d ' ')"
check "the iOS deploy step passes skip_upload for an E2E build" "yes" \
    "$(script_of _ios-build 'Build & Deploy iOS' | grep -q 'E2E_BUILD.*skip_upload:true' && echo yes || echo no)"

check "dispatch-e2e waits for both builds and always runs" "android-e2e ios-e2e workflow" \
    "$(q 'w = y["pipelines"]["nightly-builds"]["workflows"]["dispatch-e2e"]; (w["depends_on"] + [w["should_always_run"]]).join(" ")')"
check "the nightly card waits for the E2E builds and the dispatch" "yes" \
    "$(q 'd = y["pipelines"]["nightly-builds"]["workflows"]["notify-nightly"]["depends_on"]; (%w[android-e2e ios-e2e dispatch-e2e] - d).empty? ? "yes" : "no"')"
check "the release card does not" "no" \
    "$(q 'd = y["pipelines"]["release-builds"]["workflows"]["notify-release"]["depends_on"]; d.any? { |n| n =~ /e2e/ } ? "yes" : "no"')"

# The card script has to stay valid bash, and an E2E build that never ran has to read as a failure.
q 'y["workflows"]["_notify-card"]["steps"][0]["script@1"]["inputs"][0]["content"]' >"$TMP/card.sh"
bash -n "$TMP/card.sh" 2>/dev/null
check "the notify card script is valid bash" 0 "$?"
for status in ANDROID_E2E_STATUS IOS_E2E_STATUS E2E_DISPATCH_STATUS; do
    check "the staging card's checks include $status" 1 "$(grep -c "CHECKS=(.*\${$status:-}" "$TMP/card.sh" | tr -d ' ')"
done

if [ "$failures" -gt 0 ]; then
    echo "bitrise-e2e: ${failures} failure(s)"
    exit 1
fi
echo "bitrise-e2e: all checks passed"
