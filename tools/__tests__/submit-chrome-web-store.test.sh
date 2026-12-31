#!/usr/bin/env bash
set -uo pipefail

# Drives submit-chrome-web-store.mjs against a local stand-in for the Chrome Web
# Store API, a throwaway origin and packages signed by the real CRX signer. What
# goes live is decided here, so most cases are about what must not be submitted.
# upload-chrome-web-store.test.sh covers the sign-in and the upload themselves.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT_DIR/tools/release/submit-chrome-web-store.mjs"
BITRISE_YML="$ROOT_DIR/.bitrise/bitrise.yml"
WORK=$(mktemp -d)
STUB_PID=""
trap '[ -n "$STUB_PID" ] && { kill "$STUB_PID"; wait "$STUB_PID"; } 2>/dev/null; rm -rf "$WORK"' EXIT

failures=0
pass() { echo "  ok    $1"; }
flunk() {
    echo "  FAIL  $1"
    failures=$((failures + 1))
}
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then pass "$1"; else flunk "$1: expected '$2', got '$3'"; fi
}

# --- Packages ---------------------------------------------------------------

openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$WORK/key.pem" 2>/dev/null
KEY_B64=$(node -e '
const fs = require("fs")
const key = { client_email: "ci@peraci.iam.gserviceaccount.com", private_key: fs.readFileSync(process.argv[1], "utf8") }
process.stdout.write(Buffer.from(JSON.stringify(key)).toString("base64"))
' "$WORK/key.pem")

make_crx() { # $1 name  $2 manifest version  [$3 description]
    local dir="$WORK/$1.d"
    mkdir "$dir"
    printf '{"version":"%s","description":"%s"}' "$2" "${3:-Pera Wallet}" > "$dir/manifest.json"
    (cd "$dir" && zip -q "$WORK/$1.zip" manifest.json)
    CWS_CRX_SIGNING_KEY_BASE64="$(base64 < "$WORK/key.pem" | tr -d '\n')" \
        node "$ROOT_DIR/tools/release/sign-extension-crx.mjs" "$WORK/$1.zip" >/dev/null
}
make_crx ext 8.0.2.650
make_crx other 8.0.3.651
make_crx longer 8.0.20.650
make_crx unbuilt 8.0.2
make_crx staging 8.0.2.650 "Pera Wallet (staging build)"

# --- An origin whose stable tags predate the tool, which is on main ---------

git init -q --bare "$WORK/origin.git"
git init -q -b main "$WORK/seed"
(
    cd "$WORK/seed" || exit 1
    git config user.email t@t.t
    git config user.name t
    git config commit.gpgsign false
    git config tag.gpgsign false
    git remote add origin "$WORK/origin.git"
    git commit -q --allow-empty -m "rc.2, promoted"
    git tag -a v8.0.2 -m v8.0.2
    git tag v8.0.1
    mkdir -p tools/release
    cp "$ROOT_DIR"/tools/release/*.mjs tools/release/
    git add tools
    git commit -q -m "rc.3, not promoted"
    git push -q origin main v8.0.2 v8.0.1
    git tag -a v8.0.9 -m "never pushed"
)
checkout() { # $1 ref -> a fresh clone of it
    local dir
    dir=$(mktemp -d "$WORK/checkout.XXXXXX")
    git clone -q "file://$WORK/origin.git" "$dir"
    git -C "$dir" checkout -q --detach "$1"
    echo "$dir"
}
ON_TAG=$(checkout v8.0.2)
ON_MAIN=$(checkout origin/main)

# --- The store --------------------------------------------------------------

# $WORK/scenario.json: `before` is the status until publish is called, `after`
# the statuses that follow, one per poll, the last one repeating.
cat > "$WORK/stub.mjs" <<'STUB'
import { createServer } from 'node:http'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const [scenarioPath, logPath, portPath] = process.argv.slice(2)

createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
        const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8'))
        const send = (status, json) => {
            response.writeHead(status, { 'Content-Type': 'application/json' })
            response.end(JSON.stringify(json))
        }
        if (request.url === '/token') return send(200, { access_token: 'stub-token' })
        const action = request.url.split(':').pop()
        const body = action === 'publish' ? ` ${Buffer.concat(chunks)}` : ''
        appendFileSync(logPath, `${action}${body}\n`)
        if (action === 'upload') {
            return send(200, scenario.upload ?? { uploadState: 'SUCCEEDED', crxVersion: '8.0.2.650' })
        }
        if (action === 'publish') {
            if (scenario.publishError) return send(400, { error: { message: scenario.publishError } })
            writeFileSync(scenarioPath, JSON.stringify({ ...scenario, published: true }))
            return send(200, { state: 'PENDING_REVIEW', warningInfo: scenario.warningInfo })
        }
        if (action === 'cancelSubmission') {
            return scenario.cancelError ? send(500, { error: { message: scenario.cancelError } }) : send(200, {})
        }
        if (action === 'fetchStatus') {
            if (!scenario.published) return send(200, { lastAsyncUploadState: 'SUCCEEDED', ...scenario.before })
            const [next, ...rest] = scenario.after ?? [{}]
            if (rest.length > 0) writeFileSync(scenarioPath, JSON.stringify({ ...scenario, after: rest }))
            return next === 'error' ? send(503, { error: { message: 'try later' } }) : send(200, next)
        }
        send(404, {})
    })
}).listen(0, '127.0.0.1', function () {
    writeFileSync(portPath, String(this.address().port))
})
STUB
: > "$WORK/log"
: > "$WORK/all.out"
node "$WORK/stub.mjs" "$WORK/scenario.json" "$WORK/log" "$WORK/port" &
STUB_PID=$!
for _ in $(seq 50); do [ -s "$WORK/port" ] && break; sleep 0.1; done
BASE="http://127.0.0.1:$(cat "$WORK/port")"

export CWS_SERVICE_ACCOUNT_BASE64="$KEY_B64" CWS_PUBLISHER_ID=pub-7f3c CWS_ITEM_ID=cdpitemidfortests
export CWS_API_BASE="$BASE" CWS_TOKEN_URL="$BASE/token" CWS_POLL_INTERVAL_MS=1 CWS_POLL_ATTEMPTS=4

revision() { # $1 published|submitted  $2 state  $3 crxVersion
    printf '"%sItemRevisionStatus":{"state":"%s","distributionChannels":[{"deployPercentage":100,"crxVersion":"%s"}]}' "$1" "$2" "$3"
}
OLD_LIVE=$(revision published PUBLISHED 8.0.0.539)
IN_REVIEW="{$OLD_LIVE,$(revision submitted PENDING_REVIEW 8.0.2.650)}"

requests() { cut -d' ' -f1 "$WORK/log" | xargs; }

# $1 label  $2 scenario JSON  $3 expected exit  $4 text the output must contain
# $5 the store calls expected, in order. The rest are the script's arguments;
# DIR picks the checkout. Leaves stdout in STDOUT.
run_case() {
    local label="$1" want="$3" expect="$4" calls="$5" output status
    printf '%s' "$2" > "$WORK/scenario.json"
    : > "$WORK/log"
    shift 5
    STDOUT=$(cd "${DIR:-$ON_TAG}" && node "$SCRIPT" "$@" 2>"$WORK/stderr")
    status=$?
    output="$STDOUT $(cat "$WORK/stderr")"
    printf '%s\n' "$output" >> "$WORK/all.out"
    if [ "$status" -ne "$want" ] || [[ "$output" != *"$expect"* ]]; then
        flunk "$label: expected exit $want and \"$expect\", got $status: $output"
    elif [ "$(requests)" != "$calls" ]; then
        flunk "$label: expected the calls '$calls', got '$(requests)'"
    else
        pass "$label"
    fi
}

SUBMITTED="fetchStatus upload publish fetchStatus"

echo "asking whether a version still has to be submitted"
run_case "an older live version: submit" "{\"before\":{$OLD_LIVE}}" 0 "8.0.2 has to be submitted" fetchStatus 8.0.2
check "stdout is only the answer, for the CI variable" true "$STDOUT"
run_case "already live: nothing to do" "{\"before\":{$(revision published PUBLISHED 8.0.2.640)}}" 0 \
    "Nothing to submit: 8.0.2.640 is already live" fetchStatus 8.0.2
check "stdout is only the answer when there is nothing to do" false "$STDOUT"
run_case "already in review: nothing to do" "{\"before\":$IN_REVIEW}" 0 \
    "Nothing to submit: 8.0.2.650 is already submitted (PENDING_REVIEW)" fetchStatus 8.0.2
run_case "approved and staged: says who has to publish it" \
    "{\"before\":{$OLD_LIVE,$(revision submitted STAGED 8.0.2.650)}}" 0 "waits for Publish in the Developer Dashboard" fetchStatus 8.0.2
run_case "another version in review: refuses" \
    "{\"before\":{$OLD_LIVE,$(revision submitted PENDING_REVIEW 8.0.1.600)}}" 1 "already has 8.0.1.600 submitted (PENDING_REVIEW)" fetchStatus 8.0.2
run_case "8.0.20 in review is not 8.0.2" \
    "{\"before\":{$OLD_LIVE,$(revision submitted PENDING_REVIEW 8.0.20.700)}}" 1 "already has 8.0.20.700 submitted" fetchStatus 8.0.2
run_case "a submission in a state we don't know: refuses" \
    "{\"before\":{$OLD_LIVE,$(revision submitted SOMETHING_NEW 8.0.1.600)}}" 1 "submitted (SOMETHING_NEW)" fetchStatus 8.0.2
run_case "a cancelled submission doesn't block" \
    "{\"before\":{$OLD_LIVE,$(revision submitted CANCELLED 8.0.2.640)}}" 0 "has to be submitted" fetchStatus 8.0.2
run_case "an older rejected version doesn't block" \
    "{\"before\":{$OLD_LIVE,$(revision submitted REJECTED 8.0.1.600)}}" 0 "has to be submitted" fetchStatus 8.0.2
run_case "this version rejected: left to a person" \
    "{\"before\":{$OLD_LIVE,$(revision submitted REJECTED 8.0.2.640)}}" 1 "the store rejected 8.0.2.640" fetchStatus 8.0.2
run_case "a newer version is live: refuses" "{\"before\":{$(revision published PUBLISHED 8.0.10.700)}}" 1 \
    "already past 8.0.2, on 8.0.10.700" fetchStatus 8.0.2
run_case "the item is taken down: refuses" '{"before":{"takenDown":true}}' 1 "taken the item down" fetchStatus 8.0.2
run_case "a lightweight tag counts" "{\"before\":{$OLD_LIVE}}" 0 "8.0.1 has to be submitted" fetchStatus 8.0.1

echo "refused before the store is asked"
run_case "an rc is not a stable version" '{}' 1 "not a stable version" "" 8.0.2-rc.3
run_case "no version" '{}' 1 "not a stable version" ""
run_case "a version with no tag on origin" '{}' 1 "origin has no tag v8.0.9" "" 8.0.9 "$WORK/ext.crx"
DIR="$ON_MAIN" run_case "a checkout of another commit than the tag's" '{}' 1 "but v8.0.2 is" "" 8.0.2 "$WORK/ext.crx"
run_case "a package of another version" '{}' 1 "version 8.0.3.651, not a build of 8.0.2" "" 8.0.2 "$WORK/other.crx"
run_case "a package whose version only starts the same" '{}' 1 "not a build of 8.0.2" "" 8.0.2 "$WORK/longer.crx"
run_case "a package without a build number" '{}' 1 "not a build of 8.0.2" "" 8.0.2 "$WORK/unbuilt.crx"
run_case "a staging package" '{}' 1 "not a production build" "" 8.0.2 "$WORK/staging.crx"
run_case "a file that is no package" '{}' 1 "cannot read manifest.json" "" 8.0.2 "$WORK/key.pem"
CWS_ITEM_ID="" run_case "no item id" '{}' 1 "CWS_ITEM_ID is not set" "" 8.0.2

echo "submitting"
run_case "uploads the package, submits it and confirms the version in review" \
    "{\"before\":{$OLD_LIVE},\"after\":[$IN_REVIEW]}" 0 "Submitted 8.0.2.650 for review (PENDING_REVIEW)" "$SUBMITTED" 8.0.2 "$WORK/ext.crx"
check "it asks to go live on approval" 'publish {"publishType":"DEFAULT_PUBLISH"}' "$(grep '^publish' "$WORK/log")"
run_case "takes a plain zip too" \
    "{\"before\":{$OLD_LIVE},\"after\":[$IN_REVIEW]}" 0 "Submitted 8.0.2.650" "$SUBMITTED" 8.0.2 "$WORK/ext.zip"
run_case "submitted by hand during the build: uploads nothing" \
    "{\"before\":$IN_REVIEW}" 0 "Nothing to submit: 8.0.2.650 is already submitted" fetchStatus 8.0.2 "$WORK/ext.crx"
run_case "waits while the status still shows the earlier, cancelled submission" \
    "{\"before\":{$OLD_LIVE},\"after\":[{},{$(revision submitted CANCELLED 8.0.1.600)},$IN_REVIEW]}" 0 \
    "Submitted 8.0.2.650" "$SUBMITTED fetchStatus fetchStatus" 8.0.2 "$WORK/ext.crx"
run_case "shows the store's warnings" \
    "{\"before\":{$OLD_LIVE},\"after\":[$IN_REVIEW],\"warningInfo\":{\"warnings\":[{\"reason\":\"SLOW\",\"description\":\"publishers/pub-7f3c/items/cdpitemidfortests needs a longer review\"}]}}" 0 \
    "Store warning SLOW: <item> needs a longer review" "$SUBMITTED" 8.0.2 "$WORK/ext.crx"
run_case "the store recorded another version: submits nothing" \
    "{\"before\":{$OLD_LIVE},\"upload\":{\"uploadState\":\"SUCCEEDED\",\"crxVersion\":\"8.0.3.651\"}}" 1 \
    "the store recorded 8.0.3.651; nothing was submitted" "fetchStatus upload" 8.0.2 "$WORK/ext.crx"
run_case "a refused upload: submits nothing" \
    "{\"before\":{$OLD_LIVE},\"upload\":{\"uploadState\":\"FAILED\"}}" 1 "upload ended in state FAILED" "fetchStatus upload" 8.0.2 "$WORK/ext.crx"
run_case "an async upload, which names no version, is confirmed after submitting" \
    "{\"before\":{$OLD_LIVE},\"upload\":{\"uploadState\":\"IN_PROGRESS\"},\"after\":[$IN_REVIEW]}" 0 \
    "Submitted 8.0.2.650" "fetchStatus upload fetchStatus publish fetchStatus" 8.0.2 "$WORK/ext.crx"
run_case "a refused submission fails" \
    "{\"before\":{$OLD_LIVE},\"publishError\":\"visibility changed\"}" 1 "publish failed (400): visibility changed" \
    "fetchStatus upload publish" 8.0.2 "$WORK/ext.crx"

echo "another version went into review"
WRONG="{$OLD_LIVE,$(revision submitted PENDING_REVIEW 8.0.3.651)}"
run_case "cancels it" "{\"before\":{$OLD_LIVE},\"after\":[$WRONG]}" 1 \
    "took 8.0.3.651 into review instead of 8.0.2.650, so the submission was cancelled" \
    "$SUBMITTED cancelSubmission" 8.0.2 "$WORK/ext.crx"
run_case "says to cancel by hand when cancelling fails" \
    "{\"before\":{$OLD_LIVE},\"after\":[$WRONG],\"cancelError\":\"limit reached\"}" 1 \
    "cancel it in the Developer Dashboard now (cancelling the submission failed (500): limit reached)" \
    "$SUBMITTED cancelSubmission" 8.0.2 "$WORK/ext.crx"

echo "a submission the store never confirms"
run_case "is a failure, not a success" "{\"before\":{$OLD_LIVE},\"after\":[{}]}" 1 \
    "does not show it in review" "$SUBMITTED fetchStatus fetchStatus fetchStatus" 8.0.2 "$WORK/ext.crx"
run_case "says the submission went out when only the check failed" \
    "{\"before\":{$OLD_LIVE},\"after\":[\"error\"]}" 1 "submitted 8.0.2.650, but could not check it" "$SUBMITTED" 8.0.2 "$WORK/ext.crx"

echo "DRY_RUN"
export DRY_RUN=1
run_case "sends nothing with a package" '{}' 0 "DRY_RUN: would upload 8.0.2.650" "" 8.0.2 "$WORK/ext.crx"
run_case "sends nothing without one, and lets the build run" '{}' 0 "the store was not asked" "" 8.0.2
check "the answer is still only on stdout" true "$STDOUT"
run_case "still refuses another version's package" '{}' 1 "not a build of 8.0.2" "" 8.0.2 "$WORK/other.crx"
unset DRY_RUN

# The publisher and item ids and the account email are CI secrets.
LEAK="publishers/|items/|ci@peraci|pub-7f3c|cdpitemidfortests"
check "no output carried a secret value" "" "$(grep -E "$LEAK" "$WORK/all.out" | head -1)"

# --- Bitrise ----------------------------------------------------------------

echo "the Bitrise pipeline"
bitrise() { ruby -ryaml -e "c = YAML.load_file(ARGV[0]); $1" "$BITRISE_YML"; }
check "only a person starts it" "none" "$(bitrise 'puts c["pipelines"]["submit-extension"]["triggers"] || "none"')"
check "the build waits for the store's answer" \
    'check-store-submission {{enveq "SUBMIT_EXTENSION" "true"}}' \
    "$(bitrise 'w = c["pipelines"]["submit-extension"]["workflows"]["web-production"]; puts [w["depends_on"], w["run_if"]["expression"]].join(" ")')"
check "the submit step runs only in that pipeline, after the package is signed" \
    'true {{enveq "SUBMIT_EXTENSION" "true"}}' \
    "$(bitrise '
        steps = c["workflows"]["_web-build"]["steps"].map { |step| step.values.first || {} }
        at = ->(title) { steps.index { |step| step["title"] == title } }
        submit = at.call("Submit to Chrome Web Store review")
        puts "#{at.call("Sign extension CRX") < submit} #{steps[submit]["run_if"]}"')"

step_script() { # $1 workflow  $2 title
    ruby -ryaml -e '
      step = YAML.load_file(ARGV[0])["workflows"][ARGV[1]]["steps"].map { |s| s.values.first || {} }.find { |s| s["title"] == ARGV[2] }
      print step["inputs"].find { |input| input.key?("content") }["content"]' "$BITRISE_YML" "$1" "$2"
}
step_script check-store-submission "Ask the Chrome Web Store" > "$WORK/ask.sh"
step_script _web-build "Submit to Chrome Web Store review" > "$WORK/submit.sh"
mkdir "$WORK/bin"
printf '#!/usr/bin/env bash\necho "$*" >> "%s"\n' "$WORK/envman.log" > "$WORK/bin/envman"
chmod +x "$WORK/bin/envman"
run_step() { # $1 script  $2 tag  $3 scenario; the tag's checkout has no tool of its own
    printf '%s' "$3" > "$WORK/scenario.json"
    : > "$WORK/log"
    : > "$WORK/envman.log"
    (cd "$ON_TAG" && PATH="$WORK/bin:$PATH" BITRISE_GIT_TAG="$2" BITRISE_EXTENSION_CRX_PATH="$WORK/ext.crx" \
        bash "$1" >/dev/null 2>&1)
    echo "exit $? calls=$(requests) $(cat "$WORK/envman.log")"
}
check "the tag's checkout lacks the tool" no "$([ -e "$ON_TAG/tools" ] && echo yes || echo no)"
check "the first step hands the answer to the pipeline" \
    "exit 0 calls=fetchStatus add --key SUBMIT_EXTENSION --value true" \
    "$(run_step "$WORK/ask.sh" v8.0.2 "{\"before\":{$OLD_LIVE}}")"
check "the first step stops the build when there is nothing to submit" \
    "exit 0 calls=fetchStatus add --key SUBMIT_EXTENSION --value false" \
    "$(run_step "$WORK/ask.sh" v8.0.2 "{\"before\":$IN_REVIEW}")"
check "the first step fails on an rc tag" "exit 1 calls= " "$(run_step "$WORK/ask.sh" v8.0.2-rc.3 '{}')"
check "the first step fails off a tag" "exit 1 calls= " "$(run_step "$WORK/ask.sh" "" '{}')"
# In a variable: bash 3.2 brace-expands this JSON inside a nested "$(...)".
to_submit="{\"before\":{$OLD_LIVE},\"after\":[$IN_REVIEW]}"
check "the submit step uploads and submits" "exit 0 calls=$SUBMITTED " \
    "$(run_step "$WORK/submit.sh" v8.0.2 "$to_submit")"

# --- pera-ci ----------------------------------------------------------------

echo "the pera-ci pipeline"
peraci() { ruby -ryaml -e "c = YAML.load_file(ARGV[0], aliases: true)['pipelines']; $1" "$ROOT_DIR/ci/pipelines.yml"; }
check "no tag starts it" "" "$(peraci '
    pattern = Regexp.new(c["submit-extension"]["on_tag"])
    puts %w[v8.0.2 v8.0.2-rc.1 v8.0.2-alpha.1].grep(pattern)')"
check "it builds what a release builds" true "$(peraci '
    submit = c["submit-extension"]["jobs"]["submit-extension"]
    web = c["release"]["jobs"]["web-production"]
    puts %w[env secrets].all? { |key| submit[key] == web[key] }')"

# The tag's checkout as the daemon makes it: origin can't be read, and the build
# is a stand-in that leaves a package.
JOB="$ROOT_DIR/ci/jobs/submit-extension.sh"
ON_DAEMON=$(checkout v8.0.2)
git -C "$ON_DAEMON" remote set-url origin "$WORK/private-mirror.git"
mkdir -p "$ON_DAEMON/ci/jobs/lib"
echo 'use_pinned_node() { :; }' > "$ON_DAEMON/ci/jobs/lib/toolchain.sh"
printf 'echo built >> "%s"\nPACKAGE="%s"\n' "$WORK/build.log" "$WORK/ext.crx" > "$ON_DAEMON/ci/jobs/web.sh"
run_job() { # $1 tag  $2 uploads enabled  $3 scenario
    printf '%s' "$3" > "$WORK/scenario.json"
    : > "$WORK/log"
    : > "$WORK/build.log"
    (cd "$ON_DAEMON" && CI_TAG="$1" CI_UPLOADS_ENABLED="$2" PUBLIC_REPO_URL="file://$WORK/origin.git" \
        bash "$JOB" >/dev/null 2>"$WORK/stderr")
    echo "exit $? calls=$(requests) $(cat "$WORK/build.log")"
}
check "it builds and submits a version that has to go" "exit 0 calls=fetchStatus $SUBMITTED built" \
    "$(run_job v8.0.2 true "$to_submit")"
check "it builds nothing when there is nothing to submit" "exit 0 calls=fetchStatus " \
    "$(run_job v8.0.2 true "{\"before\":$IN_REVIEW}")"
check "it fails, asking nothing, while uploads are off" "exit 1 calls= " "$(run_job v8.0.2 false "$to_submit")"
check "it fails on an rc tag" "exit 1 calls= " "$(run_job v8.0.2-rc.3 true "$to_submit")"

if [ "$failures" -gt 0 ]; then
    echo "${failures} case(s) failed"
    exit 1
fi
echo "all cases passed"
