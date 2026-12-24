"""Which device e2e suites a change touches, and how to run them.

Usage:
  python e2e/tools/affected_flows.py [--base origin/main] [--files -] [--format md|json|include]

Reads the changed paths (git diff against --base, or one path per line from --files) and
maps them onto the suites in e2e/tests/ three ways, from the most exact to the coarsest:

1. A testID the changed source declares that a suite locates (`tid=` and prefix locators),
   so a renamed or removed id names the suites it breaks.
2. The app module or package the path belongs to (the tables below), for behaviour changes
   that keep their ids.
3. Paths every suite depends on (navigation, bootstrap, native projects, the harness itself),
   which select every suite.

The area a path belongs to runs in full, and so do the suites of a path that reaches only a few.
Any other selected suite runs its smoke batch cases (`smoke-*`), and so does every suite of a change
that sweeps across the app. A shared path therefore means the smoke batches and not a full pass,
which the nightly does.

Paths that reach no device flow (docs, the browser app, lint tooling) select nothing. The
CI pre-merge job posts the result on the pull request; `--format include` prints only the Robot
tag expression, and nothing at all when no flow is affected.
"""

import argparse
import json
import os
import re
import subprocess
import sys

E2E_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_DIR = os.path.dirname(E2E_DIR)
MARKER = "<!-- e2e-affected-flows -->"

# Changes here can shift every screen: the whole suite runs.
EVERYTHING = (
    "apps/mobile/src/routes/",
    "apps/mobile/src/bootstrap/",
    "apps/mobile/src/providers/",
    "apps/mobile/src/layouts/",
    "apps/mobile/src/theme/",
    "apps/mobile/src/polyfills/",
    "apps/mobile/src/App",
    "apps/mobile/src/useAppBootstrap",
    "apps/mobile/src/modules/bottom-sheet/",
    "apps/mobile/src/modules/prompts/",
    "apps/mobile/src/modules/migration/",
    # Every suite starts through onboarding, the PIN unlock and a fixture deeplink.
    "apps/mobile/src/modules/onboarding/",
    "apps/mobile/src/modules/security/",
    "apps/mobile/src/modules/deeplink/hooks/",
    "apps/mobile/src/modules/deeplink/handlers/index",
    "apps/mobile/src/modules/deeplink/core",
    "apps/mobile/src/modules/deeplink/parser",
    "apps/mobile/src/modules/deeplink/navigateToScreen",
    "apps/mobile/src/modules/deeplink/handlers/useE2eFixtureDeeplink",
    "apps/mobile/src/modules/deeplink/handlers/e2eNavTracer",
    "apps/mobile/src/modules/deeplink/dev-e2e-fixture-parser",
    "apps/mobile/android/",
    "apps/mobile/ios/",
    "apps/mobile/native-modules/",
    "apps/mobile/plugins/",
    "apps/mobile/app.config",
    "apps/mobile/app.json",
    "apps/mobile/metro",
    "apps/mobile/babel.config.js",
    "apps/mobile/package.json",
    "apps/mobile/index.js",
    "apps/mobile/shim.js",
    "apps/mobile/entry.native.js",
    "extensions/platform/",
    "extensions/platform-react-native/",
    "extensions/provider/",
    "packages/accounts/",
    "packages/security/",
    "packages/config/",
    "packages/shared/",
    "packages/chain-",
    "packages/database/",
    "packages/kms/",
    "packages/migrate/",
    "packages/remote-config/",
    "packages/polling/",
    # Metro reads which chains to stub from the first; the second writes the baked config.
    "tools/dev/chain-packages.cjs",
    "tools/dev/generate-config.sh",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "turbo.json",
    ".npmrc",
    "patches/",
    "e2e/resources/app.resource",
    "e2e/resources/platforms/",
    "e2e/resources/libraries/",
    "e2e/tools/run.sh",
    "e2e/tools/browserstack.sh",
    "e2e/tools/selected_suites.py",
    "e2e/tools/verify_results.py",
    "e2e/tools/schedule.py",
    "e2e/tools/JobFilter.py",
    "e2e/requirements",
    "e2e/browserstack-",
    ".github/workflows/e2e-browserstack.yml",
    "tools/qa/",
    "ci/jobs/smoke.sh",
)

# A path that reaches at most this many suites runs them in full.
FEW = 2
# A change with more suites than this to run in full is a sweep: it runs their smoke cases instead.
SWEEP = 5

# apps/mobile/src/modules/<name>/ -> suites. A module absent here reaches suites only through
# the testIDs it declares.
MODULES = {
    "accounts": ["watched", "accounts", "persistence", "multisig", "rekey", "quantum", "assets", "transactions", "ethereum"],
    "account-recovery": ["onboarding"],
    "age-gate": ["discover", "onramp", "stake", "swap"],
    "algorand": ["accounts", "assets", "transactions", "send_receive", "rekey", "walletconnect", "settings", "watched"],
    "assets": ["watched", "assets", "deeplinks", "send_receive"],
    "backup": ["backup"],
    "banners": ["accounts", "backup"],
    "card": ["card"],
    "chain-ui": ["accounts", "assets", "send_receive", "ethereum"],
    "cloud-backup": ["cloud_backup"],
    "connections": ["settings", "walletconnect"],
    "contacts": ["contacts", "deeplinks"],
    "dapp": ["walletconnect"],
    "deeplink": ["deeplinks", "multisig", "walletconnect", "contacts", "card"],
    "discover": ["discover"],
    "ethereum": ["ethereum", "accounts", "assets", "transactions", "send_receive", "walletconnect"],
    "gift-card": ["accounts"],
    "ledger": ["onboarding", "rekey"],
    "menu": ["search", "accounts", "contacts", "deeplinks", "stake", "settings", "send_receive"],
    "messages": ["transactions"],
    "migration": ["migration"],
    "multisig": ["multisig"],
    "network": ["settings", "send_receive", "assets"],
    "onboarding": ["onboarding"],
    "onramp": ["onramp"],
    "projects": ["stake"],
    "rekey": ["rekey", "multisig"],
    "search": ["search", "assets", "deeplinks"],
    "security": ["security"],
    "settings": ["settings", "persistence", "cloud_backup", "discover", "stake", "onboarding"],
    "signing": ["send_receive", "swap", "assets", "walletconnect", "multisig", "rekey", "ethereum", "transactions", "watched"],
    "site-safety": ["walletconnect", "discover"],
    "staking": ["stake"],
    "swap": ["swap", "swap_evm"],
    "token": ["assets"],
    "transactions": ["watched", "transactions", "send_receive", "ethereum", "deeplinks"],
    "view-passphrase": ["accounts", "device", "quantum"],
    "walletconnect": ["walletconnect", "settings"],
    "webview": ["discover", "stake", "settings", "swap", "accounts"],
}

# packages/<name>/ and extensions/<name>/ -> suites, for the logic under those modules.
PACKAGES = {
    "accounts": ["accounts"],
    "age-gate": ["discover", "onramp", "stake", "swap"],
    "arc0027": ["walletconnect"],
    "asa-inbox": ["transactions"],
    "assets": ["watched", "assets", "swap", "send_receive"],
    "backup": ["backup", "cloud_backup"],
    "banners": ["accounts", "backup"],
    "blockchain": ["send_receive", "transactions", "assets", "rekey"],
    "card": ["card"],
    "chain-ethereum": ["ethereum", "swap_evm", "accounts", "assets", "transactions", "send_receive", "walletconnect"],
    "connections": ["settings", "walletconnect"],
    "contacts": ["contacts", "deeplinks"],
    "currencies": ["settings", "persistence", "swap"],
    "dapp": ["walletconnect"],
    "deeplinks": ["deeplinks", "multisig", "walletconnect"],
    "device": ["multisig", "swap", "transactions"],
    "discover": ["discover"],
    "fee-delegation": ["send_receive", "assets"],
    "hardware-wallet": ["onboarding", "rekey"],
    "ledger": ["onboarding", "rekey"],
    "ledger-react-native": ["onboarding", "rekey"],
    "ledger-react-native-usb": ["onboarding", "rekey"],
    "ledger-shared": ["onboarding", "rekey"],
    "messages": ["transactions"],
    "migrate": ["migration"],
    "multisig": ["multisig", "rekey"],
    "names": ["send_receive", "contacts", "accounts"],
    "onramp": ["onramp"],
    "passkey-autofill": ["settings"],
    "passkeys": ["settings", "cloud_backup"],
    "projects": ["stake"],
    "search": ["search", "assets", "deeplinks"],
    "security": ["security"],
    "settings": ["settings", "persistence"],
    "signing": ["send_receive", "swap", "assets", "walletconnect", "multisig", "rekey", "ethereum", "transactions", "watched"],
    "site-safety": ["walletconnect", "discover"],
    "staking": ["stake"],
    "swaps": ["swap", "swap_evm"],
    "transactions": ["watched", "transactions", "send_receive", "ethereum"],
    "walletconnect": ["walletconnect", "settings"],
}

# Nothing under these reaches a device flow. Any other path that matches no rule counts as shared.
IGNORED = (
    "docs/",
    ".claude/",
    ".github/",
    ".bitrise/",
    ".vscode/",
    "ci/",
    "tools/",
    "CODEOWNERS",
    "LICENSE.txt",
    "lanekeep.config.ts",
    ".oxlintrc",
    ".oxfmtrc",
    ".fallowrc",
    ".gitleaks.toml",
    ".gitignore",
    ".tool-versions",
    "apps/mobile/__tests__/",
    "apps/mobile/__mocks__/",
    "apps/mobile/fastlane/",
    "apps/mobile/Gemfile",
    "apps/mobile/vitest",
    "apps/mobile/entry.web.js",
    "apps/mobile/.oxlintrc.json",
    "apps/mobile/.gitignore",
    "apps/browser/",
    "apps/mobile/src/__integration__/",
    "apps/mobile/src/__tests__/",
    "apps/mobile/src/test-utils/",
    "apps/mobile/src/modules/settings/screens/developer/gallery-catalog/",
    # Loaded by the extension only: the native app imports nothing but types from these.
    "apps/mobile/src/modules/vault/",
    "extensions/ledger-web-ble/",
    "extensions/ledger-web-usb/",
    "extensions/platform-chrome/",
    "extensions/vault-chrome/",
    "packages/browser-runtime/",
    # Sample data for the developer gallery, which one multisig case opens; the nightly covers it.
    "packages/dev-fixtures/",
    "packages/devtools/",
    "conformance/",
    "lanekeep/",
    "e2e/README.md",
    "e2e/control-gaps.txt",
    "e2e/tools/affected_flows.py",
    "e2e/tools/check.sh",
    "e2e/tools/flaky.py",
    "e2e/tools/plan.sh",
    "e2e/tools/test_",
    "e2e/tools/control_map.py",
    "e2e/tools/parity.py",
    "e2e/tools/flow_diff.py",
)

TEST_ID_RE = re.compile(r"""[tT]estID(?:Prefix)?[=:]\s*[{(]?\s*[`'"]([A-Za-z0-9_\-]+)""")
# An ID chosen inside the braces: every literal there is one it can take.
TEST_ID_CHOICE_RE = re.compile(r"[tT]estID(?:Prefix)?=\{((?:[^{}]|\{[^{}]*\})*)\}")
LITERAL_RE = re.compile(r"""[`'"]([A-Za-z0-9_\-]+)""")
LOCATOR_RE = re.compile(r"tid=([A-Za-z0-9_\-]+)")
ATTR_RE = re.compile(r"@(?:resource-id|name|content-desc)='([A-Za-z0-9_\-]+)'")
PREFIX_RE = re.compile(r"starts-with\(@(?:resource-id|name|content-desc),\s*'([A-Za-z0-9_\-]+)'")
RESOURCE_RE = re.compile(r"^Resource\s+(\S+)", re.M)
TAGS_RE = re.compile(r"^Test Tags\s+(.+)$", re.M)
# The suite runs in English. One settings case switches to Turkish and reads one word; the nightly covers it.
LOCALES = "apps/mobile/src/i18n/locales/"
QUOTED_RE = re.compile(r"""'([^'\n]+)'|"([^"\n]+)\"""")
# browserstack.sh excludes these; a case tagged with one runs on a local device only.
CLOUD_EXCLUDED = {"slow", "needs-funded", "excludefromci", "device-shell", "wip"}
CASE_TAGS_RE = re.compile(r"^\s+\[Tags\]\s+(.+)$", re.M)


def _read(path):
    with open(path, encoding="utf-8", errors="ignore") as f:
        return f.read()


def _is_test_file(path):
    return "__tests__" in path or "__integration__" in path or path.endswith(
        (".spec.ts", ".spec.tsx", ".test.ts", ".test.tsx")
    )


def _placeholders(text):
    """`{{asset}}` in the app's text and `${symbol}` in a scenario stand for the same thing."""
    return re.sub(r"\{\{[^}]*\}\}|\$\{[^}]*\}", "\0", text)


def _visible_text(body):
    """The literals a scenario could compare with what the screen says: cells and quoted XPath text."""
    # ponytail: a lowercase single word reads as a keyword argument; a check on one is missed.
    # Suite settings, case names and keyword names start a line; `Fail` is the built-in that reads like app text.
    names = set(re.findall(r"^[A-Za-z].*?(?=\s{2,}|\t|$)", body, re.M)) | {"Fail"}
    cells = [c for c in re.split(r"\s{2,}|\t|\n", body) if not c.startswith(("#", "[", "id:"))]
    found = {t for pair in QUOTED_RE.findall(body) for t in pair} | {t for c in cells for t in c.split("|")}
    found = {_placeholders(t) for t in found}
    return {t for t in found - names if len(t.replace("\0", "").strip()) > 3 and re.search(r"[A-Z ]", t)}


def load_suites(e2e_dir=E2E_DIR):
    """Every suite with its tag, the resources it reads and the testIDs it locates."""
    suites = {}
    tests_dir = os.path.join(e2e_dir, "tests")
    for name in sorted(os.listdir(tests_dir)):
        if not name.endswith(".robot"):
            continue
        suite = name[:-6]
        text = _read(os.path.join(tests_dir, name))
        found_tags = TAGS_RE.search(text)
        tags = found_tags.group(1).split() if found_tags else [suite]
        case_tags = [set(t.split()) | set(tags) for t in CASE_TAGS_RE.findall(text)]
        resources = set()
        pending = [os.path.normpath(os.path.join(tests_dir, r)) for r in RESOURCE_RE.findall(text)]
        texts = [text]
        while pending:
            path = pending.pop()
            if path in resources or not os.path.exists(path):
                continue
            resources.add(path)
            body = _read(path)
            texts.append(body)
            base = os.path.dirname(path)
            pending += [os.path.normpath(os.path.join(base, r)) for r in RESOURCE_RE.findall(body)]
        ids, prefixes = set(), set()
        for body in texts:
            for found in LOCATOR_RE.findall(body) + ATTR_RE.findall(body):
                (prefixes if found.endswith(("_", "-")) else ids).add(found)
            prefixes.update(PREFIX_RE.findall(body))
        suites[suite] = {
            "tag": tags[0],
            "resources": {os.path.relpath(r, e2e_dir).replace(os.sep, "/") for r in resources},
            "ids": ids,
            "prefixes": prefixes,
            "text": _visible_text("\n".join(texts)),
            "cases": [t for t in case_tags if any(x.startswith("id:") for x in t)],
        }
    return suites


def _ids_in(source):
    return set(TEST_ID_RE.findall(source)) | {
        i for choice in TEST_ID_CHOICE_RE.findall(source) for i in LITERAL_RE.findall(choice)}


def declared_ids(path, repo_dir=REPO_DIR, base=None):
    full = os.path.join(repo_dir, path)
    if not path.endswith((".ts", ".tsx")):
        return set()
    ids = _ids_in(_read(full)) if os.path.isfile(full) else set()
    if base:
        previous = subprocess.run(
            ["git", "show", f"{base}:{path}"], cwd=repo_dir,
            capture_output=True, text=True, check=False,
        )
        if previous.returncode == 0:
            ids.update(_ids_in(previous.stdout))
    return ids


def reworded(path, repo_dir=REPO_DIR, base=None):
    """The English strings a change removes or rewords, or None when the old file cannot be read.

    Compared key by key: several keys share a wording, and rewording one leaves the others."""
    def flat(node, key=()):
        if isinstance(node, dict):
            return {k: v for name, child in node.items() for k, v in flat(child, (*key, name)).items()}
        return {key: node}

    if not base:
        return None
    previous = subprocess.run(["git", "show", f"{base}:{path}"], cwd=repo_dir, capture_output=True, text=True, check=False)
    full = os.path.join(repo_dir, path)
    if previous.returncode or not os.path.isfile(full):
        return None
    old, new = flat(json.loads(previous.stdout)), flat(json.loads(_read(full)))
    return {_placeholders(str(text)) for key, text in old.items() if new.get(key) != text}


def _matching_suites(ids, suites):
    hits = {}
    for suite, info in suites.items():
        matched = {i for i in ids if i in info["ids"] or any(i.startswith(p) for p in info["prefixes"])}
        matched |= {i for i in ids if any(p.startswith(i) for p in info["prefixes"])}
        # `account-actions-${id}` in the source is `account-actions-add-contact` in a scenario. A short prefix
        # such as `tab_` starts unrelated IDs.
        matched |= {i for i in ids if len(i) > 8 and i.endswith(("_", "-")) and any(x.startswith(i) for x in info["ids"])}
        if matched:
            hits[suite] = matched
    return hits


def classify(files, suites, repo_dir=REPO_DIR, base=None):
    """Returns (selected, reasons, shared, whole): the suites to run, why, the changed paths every
    suite depends on, and which of the selected suites run in full rather than their smoke cases."""
    selected, reasons, shared, whole = set(), {}, [], set()

    def select(hits, area=None):
        """`hits` maps the suites one path reaches to the reason; `area` is the module it belongs to."""
        for suite, why in hits.items():
            if suite not in suites:
                continue
            selected.add(suite)
            if why not in reasons.setdefault(suite, []):
                reasons[suite].append(why)
            if len(hits) <= FEW or (area and suite.startswith(area.replace("-", "_"))):
                whole.add(suite)

    for path in files:
        # Metro resolves `.web` files for the extension only.
        if _is_test_file(path) or path.endswith((".md", ".web.ts", ".web.tsx")):
            continue
        if path.startswith(LOCALES) and path.endswith(".json"):
            if not path.endswith("/en.json"):
                continue
            old = reworded(path, repo_dir, base)
            if old is None:
                shared.append(path)
                continue
            hits = {name: next((t for t in sorted(info["text"]) if any(t in o for o in old)), None)
                    for name, info in suites.items()}
            select({name: f"reads the reworded text `{text}`" for name, text in hits.items() if text})
            continue
        is_shared = any(path.startswith(p) for p in EVERYTHING)
        if is_shared:
            shared.append(path)
        elif any(path.startswith(p) for p in IGNORED):
            continue
        parts = path.split("/")
        if path.startswith("e2e/"):
            if path.startswith("e2e/tests/") and path.endswith(".robot"):
                select({os.path.basename(path)[:-6]: path})
            elif path.startswith("e2e/resources/") and not is_shared:
                select({s: path for s, info in suites.items() if path[len("e2e/"):] in info["resources"]})
            elif path == "e2e/tools/testnet_fixtures.mjs":
                # Two calls: three suites in one would count as a wide change and run smoke cases only.
                select({"backup": path, "onboarding": path})
                select({"cloud_backup": path})
            elif not is_shared:
                shared.append(path)
            continue
        id_matches = _matching_suites(declared_ids(path, repo_dir, base), suites)
        select({s: f"{path} declares {', '.join(sorted(m))}" for s, m in id_matches.items()})
        if path.startswith("apps/mobile/src/modules/") and len(parts) > 4:
            table, name, why = MODULES, parts[4], f"module {parts[4]}"
        elif path.startswith(("packages/", "extensions/")) and len(parts) > 2:
            table, name, why = PACKAGES, parts[1], f"{parts[0]}/{parts[1]}"
        else:
            # A shared component with no testID a suite knows can still sit on every screen.
            if not is_shared and not (path.startswith("apps/mobile/src/components/") and id_matches):
                shared.append(path)
            continue
        if name in table:
            select({s: why for s in table[name]}, name)
        elif not is_shared:
            shared.append(path)
    if len(whole) > SWEEP:
        whole.clear()
    # A suite whose smoke cases all need a wallet or a local device would otherwise run nothing.
    whole |= {s for s in selected if not any(
        _is_smoke(c) and not c & CLOUD_EXCLUDED for c in suites[s]["cases"])}
    if shared:
        selected = set(suites)
    selected = {s for s in selected if picked(s, whole, suites)}
    return selected, reasons, shared, whole


def _is_smoke(case):
    return any(tag.startswith("smoke-") for tag in case)


def picked(suite, whole, suites):
    """The cases of a selected suite this change runs."""
    return [c for c in suites[suite]["cases"] if suite in whole or _is_smoke(c)]


def include_expression(selected, whole, suites, shared=()):
    """A Robot tag pattern; AND binds tighter than OR."""
    full = [suites[s]["tag"] for s in sorted(selected & whole)]
    smoke = ["smoke-*"] if shared else [f"smoke-*AND{suites[s]['tag']}" for s in sorted(selected - whole)]
    return "OR".join(full + smoke)


def render_markdown(selected, reasons, shared, whole, suites, files_count):
    lines = [MARKER, "## Device e2e flows affected"]
    if not selected:
        lines.append(f"None of the {files_count} changed files reaches a device flow. No e2e run needed.")
        return "\n".join(lines) + "\n"
    cases = {s: picked(s, whole, suites) for s in selected}
    cloud = {s for s in selected if any(not c & CLOUD_EXCLUDED for c in cases[s])}
    total = sum(map(len, cases.values()))
    unattended = sum(1 for found in cases.values() for c in found if not c & CLOUD_EXCLUDED)
    if shared:
        lines.append(f"**The smoke batches** ({total} scenarios, {unattended} of them on BrowserStack): "
                     "a change under a path every screen depends on.")
        paths = sorted(set(shared))
        lines += [""] + [f"- `{p}`" for p in paths[:15]]
        if len(paths) > 15:
            lines.append(f"- and {len(paths) - 15} more")
    else:
        lines.append(f"**{len(selected)} suite{'s' if len(selected) != 1 else ''}** "
                     f"({total} scenarios, {unattended} of them on BrowserStack)")
    detailed = sorted(s for s in selected if reasons.get(s) and (s in whole or not shared))
    if detailed:
        lines += ["", "| Suite | Runs | Why |", "|---|---|---|"]
        for suite in detailed:
            lines.append(f"| `{suite}` | {'all' if suite in whole else 'smoke'} | {'<br>'.join(reasons[suite])} |")
    lines += ["", "Run them against a build of this branch:"]
    if cloud:
        lines.append("- BrowserStack: the `E2E / BrowserStack` workflow on this branch with `profile` = `affected`")
    if cloud != selected and not shared:
        lines.append("- Local device only (BrowserStack excludes them): "
                     + ", ".join(f"`{s}`" for s in sorted(selected - cloud)))
    lines.append(f"- A device: `e2e/tools/run.sh <android|ios> --include '{include_expression(selected, whole, suites, shared)}'`")
    return "\n".join(lines) + "\n"


def changed_files(base, repo_dir=REPO_DIR):
    out = subprocess.run(
        # A rename must list its old path too, so the old module and ids are still mapped.
        ["git", "diff", "--name-only", "--no-renames", "--merge-base", base, "HEAD"],
        cwd=repo_dir, capture_output=True, text=True, check=True,
    ).stdout
    return [line.strip() for line in out.splitlines() if line.strip()]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", help="base git ref; also reads removed/renamed testIDs from this ref")
    parser.add_argument("--files", help="file with one changed path per line, or - for stdin")
    parser.add_argument("--format", choices=["md", "json", "include"], default="md")
    args = parser.parse_args(argv)

    if args.files:
        source = sys.stdin if args.files == "-" else open(args.files)
        files = [line.strip() for line in source if line.strip()]
    else:
        files = changed_files(args.base or "origin/main")
    suites = load_suites()
    base = args.base or (None if args.files else "origin/main")
    if base:
        # Against the fork point: what landed on the base since then is not this change.
        fork = subprocess.run(["git", "merge-base", base, "HEAD"], cwd=REPO_DIR, capture_output=True, text=True, check=False)
        base = fork.stdout.strip() or base
    selected, reasons, shared, whole = classify(files, suites, base=base)
    include = include_expression(selected, whole, suites, shared)
    if args.format == "include":
        print(include, end="")
    elif args.format == "json":
        print(json.dumps({
            "suites": sorted(selected),
            "whole": sorted(whole),
            "include": include,
            "shared": sorted(set(shared)),
            "reasons": {s: reasons.get(s, []) for s in sorted(selected)},
        }, indent=1))
    else:
        print(render_markdown(selected, reasons, shared, whole, suites, len(files)), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
