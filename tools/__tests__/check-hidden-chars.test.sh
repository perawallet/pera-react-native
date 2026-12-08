#!/usr/bin/env bash
set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/check-hidden-chars.mjs"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cd "$WORK" || exit 1
git init -q
git config user.email t@example.com
git config user.name t
git config commit.gpgsign false

failures=0

# $1 label  $2 expected exit  $3.. args to the script
check() {
    local label="$1" want="$2"
    shift 2
    local output status
    output=$(node "$SCRIPT" "$@" 2>&1)
    status=$?
    if [ "$status" -eq "$want" ]; then
        echo "  ok    ${label}"
    else
        echo "  FAIL  ${label}: expected exit ${want}, got ${status}"
        echo "        ${output}"
        failures=$((failures + 1))
    fi
}

commit() { git add -A && git commit -qm "$1"; }

printf 'const a = "plain"\n' > a.ts
printf '# Caf\xc3\xa9 \xe2\x80\x94 docs\n' > README.md
mkdir -p apps/mobile/src/i18n/locales
printf '{"hi": "Merhaba d\xc3\xbcnya"}\n' > apps/mobile/src/i18n/locales/tr.json
commit base

echo "== hidden characters, whole tree"
check "a clean tree passes" 0

printf 'const s = "x\xe2\x80\xaey"\n' > bidi.ts
git add bidi.ts
check "a right-to-left override in code fails" 1
git rm -qf bidi.ts

printf 'see\xe2\x80\x8bthis\n' > notes.md
git add notes.md
check "a zero-width space in Markdown fails" 1
git rm -qf notes.md

printf 'const s = "pay\\u00ADme"\n' > escaped.ts
git add escaped.ts
check "the same character written as an escape passes" 0
git rm -qf escaped.ts

printf '\x89PNG\x00\xe2\x80\x8b\n' > image.png
git add image.png
check "a binary file is not scanned" 0
git rm -qf image.png

printf 'const s = "\x00\xe2\x80\xae"\n' > nul.ts
git add nul.ts
check "a NUL does not opt a source file out of the scan" 1
git rm -qf nul.ts

printf 'const s = "a\xf3\xa0\x81\x81b"\n' > tag.ts
git add tag.ts
check "a Unicode tag character fails" 1
git rm -qf tag.ts

printf 'const \xe3\x85\xa4 = 1\n' > filler.ts
git add filler.ts
check "a Hangul filler used as an identifier fails" 1
git rm -qf filler.ts

echo "== non-ASCII added since a revision"
printf 'const \xd0\xb0dmin = 1\n' >> a.ts
check "a Cyrillic letter added to code fails" 1 --ascii-since HEAD
check "without the flag it is not checked" 0
git checkout -q a.ts

printf '++ "x\xe2\x80\x94y"\n' > plus.sh
git add plus.sh
check "an added line starting with ++ is still checked" 1 --ascii-since HEAD
git rm -qf plus.sh

printf 'export const x = 1\n' > "$(printf 'caf\xc3\xa9.ts')"
git add -A
check "a non-ASCII file name fails" 1 --ascii-since HEAD
git rm -qf "$(printf 'caf\xc3\xa9.ts')"

printf 'pod "x"\n' > Podfile
git add Podfile && git commit -qm podfile
printf 'pod "\xd0\xb0"\n' > Podfile
check "a file type with no extension is still checked" 1 --ascii-since HEAD
git checkout -q Podfile

printf -- '-- old\n' > spoof.sql
git add spoof.sql && git commit -qm spoof
printf '++ fake.md\nconst \xd0\xb0 = 1\n' > spoof.sql
check "a removed '-- x' and added '++ y' cannot fake a file header" 1 --ascii-since HEAD
git checkout -q spoof.sql

git mv Podfile "$(printf 'Podf\xc4\xb1le')"
check "a rename alone to a non-ASCII name fails" 1 --ascii-since HEAD
git mv "$(printf 'Podf\xc4\xb1le')" Podfile

mkdir -p lib/i18n/locales
printf 'const \xd0\xb0dmin = 1\n' > lib/i18n/locales/evil.ts
git add lib
check "a locales folder elsewhere is not exempt" 1 --ascii-since HEAD
git rm -rqf lib

printf 'More \xe2\x80\x94 text\n' >> README.md
printf '{"hi": "\xc3\x87al\xc4\xb1\xc5\x9f"}\n' > apps/mobile/src/i18n/locales/tr.json
check "Markdown and translations are exempt" 0 --ascii-since HEAD
commit exempt

printf 'const b = 2\n' >> a.ts
check "untouched non-ASCII elsewhere is not reported" 0 --ascii-since HEAD~1
check "a missing revision is a usage error" 2 --ascii-since

if [ "$failures" -gt 0 ]; then
    echo "${failures} case(s) failed"
    exit 1
fi
echo "all cases passed"
