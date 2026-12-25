#!/usr/bin/env bash
set -uo pipefail

# Pins how ci/jobs/lib/ios-keychain.sh treats the user's default keychain.
# `security cms -D` imports a profile's embedded certificates into the default
# keychain and fails outright when there is none, which is the state of a job
# user that has never logged in. So setup makes the throwaway keychain the
# default, and teardown hands the previous one back.
#
# security, plutil and mktemp are shell functions standing in for the real
# tools: the helper is sourced, so they shadow the binaries, and the suite
# runs on the Linux CI image, which has neither of the first two.

LIB="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/ci/jobs/lib/ios-keychain.sh"
WORK=$(command mktemp -d)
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

# GNU mktemp rejects the X-less `-t pera-signing` template macOS accepts.
mktemp() {
    if [ "${1:-}" = "-d" ]; then command mktemp -d "$WORK/tmp.XXXXXX"; else command mktemp "$@"; fi
}

plutil() {
    sed -n 's:.*<key>UUID</key><string>\(.*\)</string>.*:\1:p'
}

# State lives in files so the stub behaves the same inside the $(...)
# subshells the helper runs it in.
security() {
    echo "$*" >>"$STATE/calls"
    case "$1" in
    list-keychains)
        if [ "${4:-}" != "-s" ] && [ -f "$STATE/search" ]; then
            printf '    "%s"\n' "$(cat "$STATE/search")"
        fi
        ;;
    create-keychain) touch "${4:-}" ;;
    delete-keychain) rm -f "${2:-}" ;;
    default-keychain)
        if [ "${4:-}" = "-s" ]; then
            # The real tool refuses a path that isn't there, and exits non-zero.
            if [ ! -f "${5:-}" ]; then
                echo "Will not set default: file ${5:-} does not exist" >&2
                return 1
            fi
            printf '%s' "${5:-}" >"$STATE/default"
        elif [ -s "$STATE/default" ]; then
            printf '    "%s"\n' "$(cat "$STATE/default")"
        else
            echo "security: SecKeychainCopyDefault: A default keychain could not be found." >&2
            return 50
        fi
        ;;
    cms)
        if [ ! -s "$STATE/default" ]; then
            echo "security: cert import failed: A default keychain could not be found." >&2
            return 1
        fi
        if grep -q not-a-profile "$4"; then
            echo "security: problem decoding" >&2
            return 1
        fi
        local uuid=test-uuid-1234
        if grep -q firebase-app "$4"; then uuid=firebase-app-uuid; fi
        if grep -q firebase-extension "$4"; then uuid=firebase-extension-uuid; fi
        echo "<plist><dict><key>UUID</key><string>${uuid}</string></dict></plist>"
        ;;
    esac
    return 0
}

fresh_host() { # $1: the default keychain the user starts with, or empty for none
    STATE=$(command mktemp -d "$WORK/state.XXXXXX")
    HOME=$(command mktemp -d "$WORK/home.XXXXXX")
    LOGIN="$HOME/Library/Keychains/login.keychain-db"
    mkdir -p "$(dirname "$LOGIN")"
    touch "$LOGIN"
    echo "$LOGIN" >"$STATE/search"
    [ -n "$1" ] && printf '%s' "$1" >"$STATE/default"
    : >"$STATE/calls"
    # shellcheck source=/dev/null
    source "$LIB"
}

export IOS_CERTIFICATE_P12_BASE64 IOS_CERTIFICATE_PASSWORD=pw
IOS_CERTIFICATE_P12_BASE64=$(printf 'p12' | base64)
export IOS_AUTOFILL_PROVISIONING_PROFILE_BASE64=""
export IOS_WIDGET_PROVISIONING_PROFILE_BASE64=""
PROFILE=$(printf 'a signed profile' | base64)

# A job user that has never logged in has no default keychain at all.
fresh_host ""
export IOS_PROVISIONING_PROFILE_BASE64=$PROFILE
ios_keychain_setup >/dev/null 2>&1
check "setup succeeds for a user with no default keychain" 0 "$?"
check "the throwaway keychain is the default during the build" "$PERA_KEYCHAIN" "$(cat "$STATE/default" 2>/dev/null)"
installed="$HOME/Library/MobileDevice/Provisioning Profiles/test-uuid-1234.mobileprovision"
check "the profile is installed under its UUID" yes "$([ -f "$installed" ] && echo yes || echo no)"
ios_keychain_teardown
check "teardown removes the installed profile" no "$([ -f "$installed" ] && echo yes || echo no)"
check "teardown never sets an empty default" 0 "$(grep -cE '^default-keychain -d user -s ?$' "$STATE/calls")"

# A workstation or Bitrise runner has a login keychain, which must come back.
fresh_host login
printf '%s' "$LOGIN" >"$STATE/default"
export IOS_PROVISIONING_PROFILE_BASE64=$PROFILE
ios_keychain_setup >/dev/null 2>&1
check "setup succeeds for a user with a default keychain" 0 "$?"
ios_keychain_teardown
check "teardown restores the previous default" "$LOGIN" "$(cat "$STATE/default")"

# A run whose teardown never finished leaves the default and the search list
# naming a keychain that is gone. Restoring that path fails, and under the
# job's errexit a failure inside the EXIT trap ends the trap there, leaving
# this run's keychain, with the private key in it, on disk.
fresh_host ""
STALE="$HOME/Library/Keychains/pera-ci-1.keychain-db"
printf '%s' "$STALE" >"$STATE/default"
echo "$STALE" >"$STATE/search"
export IOS_PROVISIONING_PROFILE_BASE64=$PROFILE
ios_keychain_setup >/dev/null 2>&1
check "setup succeeds when the default names a missing keychain" 0 "$?"
check "a missing keychain is not captured for restore" 0 \
    "$(printf '%s\n' "$PERA_OLD_DEFAULT_KEYCHAIN" ${PERA_OLD_KEYCHAINS[@]+"${PERA_OLD_KEYCHAINS[@]}"} | grep -c pera-ci-1)"
keychain=$PERA_KEYCHAIN
installed="$HOME/Library/MobileDevice/Provisioning Profiles/test-uuid-1234.mobileprovision"
(set -e; ios_keychain_teardown) >/dev/null 2>&1
check "teardown deletes the keychain" no "$([ -f "$keychain" ] && echo yes || echo no)"
check "teardown removes the installed profile" no "$([ -f "$installed" ] && echo yes || echo no)"

# Even when a restore step fails, everything holding key material must go.
fresh_host login
printf '%s' "$LOGIN" >"$STATE/default"
export IOS_PROVISIONING_PROFILE_BASE64=$PROFILE
ios_keychain_setup >/dev/null 2>&1
keychain=$PERA_KEYCHAIN
tmpdir=$PERA_TMPDIR
rm -f "$LOGIN"
(set -e; ios_keychain_teardown) >/dev/null 2>&1
check "teardown under errexit survives a failed restore" 0 "$?"
check "the keychain is deleted after a failed restore" no "$([ -f "$keychain" ] && echo yes || echo no)"
check "the temp dir is removed after a failed restore" no "$([ -d "$tmpdir" ] && echo yes || echo no)"

# The decoder's own error is the only clue to why a profile was rejected.
fresh_host login
printf '%s' "$LOGIN" >"$STATE/default"
export IOS_PROVISIONING_PROFILE_BASE64
IOS_PROVISIONING_PROFILE_BASE64=$(printf 'not-a-profile' | base64)
err=$(ios_keychain_setup 2>&1 >/dev/null)
check "setup fails on a profile that does not decode" 1 "$?"
check "the decoder's error reaches the log" yes "$(grep -q 'problem decoding' <<<"$err" && echo yes || echo no)"
ios_keychain_teardown

# The widget profile is the third one installed; a bad one must stop setup
# before a build signs without it, and the teardown must still remove it all.
fresh_host login
printf '%s' "$LOGIN" >"$STATE/default"
IOS_PROVISIONING_PROFILE_BASE64=$PROFILE
IOS_WIDGET_PROVISIONING_PROFILE_BASE64=$(printf 'not-a-profile' | base64)
# In this shell, not $(...): teardown reads what setup recorded.
ios_keychain_setup 2>"$WORK/widget-err" >/dev/null
check "setup fails on a widget profile that does not decode" 1 "$?"
check "the widget decoder's error reaches the log" yes "$(grep -q 'problem decoding' "$WORK/widget-err" && echo yes || echo no)"
keychain=$PERA_KEYCHAIN
tmpdir=$PERA_TMPDIR
installed="$HOME/Library/MobileDevice/Provisioning Profiles/test-uuid-1234.mobileprovision"
(set -e; ios_keychain_teardown) >/dev/null 2>&1
check "teardown deletes the keychain after a bad widget profile" no "$([ -f "$keychain" ] && echo yes || echo no)"
check "teardown removes the app profile after a bad widget profile" no "$([ -f "$installed" ] && echo yes || echo no)"
check "the temp dir is removed after a bad widget profile" no "$([ -d "$tmpdir" ] && echo yes || echo no)"
IOS_WIDGET_PROVISIONING_PROFILE_BASE64=""
# Optional Firebase profiles are installed alongside App Store profiles and
# belong to the same cleanup lifecycle, never to the user's permanent setup.
fresh_host login
printf '%s' "$LOGIN" >"$STATE/default"
export IOS_PROVISIONING_PROFILE_BASE64=$PROFILE
export FIREBASE_IOS_DISTRIBUTION=true
export CI_UPLOADS_ENABLED=true
export IOS_FIREBASE_PROVISIONING_PROFILE_BASE64
IOS_FIREBASE_PROVISIONING_PROFILE_BASE64=$(printf firebase-app | base64)
export IOS_FIREBASE_AUTOFILL_PROVISIONING_PROFILE_BASE64
IOS_FIREBASE_AUTOFILL_PROVISIONING_PROFILE_BASE64=$(printf firebase-extension | base64)
ios_keychain_setup >/dev/null 2>&1
check "Firebase setup keeps all three profiles" 3 "${#PERA_INSTALLED_PROFILES[@]}"
fb_app="$HOME/Library/MobileDevice/Provisioning Profiles/firebase-app-uuid.mobileprovision"
fb_extension="$HOME/Library/MobileDevice/Provisioning Profiles/firebase-extension-uuid.mobileprovision"
check "Firebase app profile is installed" yes "$([ -f "$fb_app" ] && echo yes || echo no)"
check "Firebase extension profile is installed" yes "$([ -f "$fb_extension" ] && echo yes || echo no)"
ios_keychain_teardown
check "Firebase app profile is removed" no "$([ -f "$fb_app" ] && echo yes || echo no)"
check "Firebase extension profile is removed" no "$([ -f "$fb_extension" ] && echo yes || echo no)"

if [ "$failures" -gt 0 ]; then
    echo "ios-keychain: ${failures} failure(s)"
    exit 1
fi
echo "ios-keychain: all checks passed"
