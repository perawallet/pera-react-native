import os

from affected_flows import (
    CLOUD_EXCLUDED, EVERYTHING, _ids_in, _matching_suites, _placeholders, _visible_text, classify, include_expression, load_suites, picked,
    render_markdown)

SUITES = load_suites()
SMOKE_SUITES = {s for s in SUITES if picked(s, set(), SUITES)}


def test_every_suite_is_indexed_with_its_tag_and_scenarios():
    assert "accounts" in SUITES and SUITES["accounts"]["tag"] == "accounts"
    assert SUITES["cloud_backup"]["tag"] == "cloud-backup"
    assert SUITES["accounts"]["cases"]
    assert "resources/app.resource" in SUITES["accounts"]["resources"]
    assert "account_selection_button" in SUITES["accounts"]["ids"]
    assert "account_switcher_row_" in SUITES["accounts"]["prefixes"]


def test_a_declared_test_id_selects_the_suites_that_locate_it(tmp_path):
    src = tmp_path / "apps/mobile/src/modules/search/components/Row.tsx"
    src.parent.mkdir(parents=True)
    src.write_text("<PWView testID='contacts_search_input' /><Row testID={`account_switcher_row_${a}`} />")
    selected, reasons, everything, _ = classify(
        ["apps/mobile/src/modules/search/components/Row.tsx"], SUITES, repo_dir=str(tmp_path)
    )
    assert {"contacts", "accounts"} <= selected
    assert not everything
    assert any("contacts_search_input" in r for r in reasons["contacts"])


def test_a_module_path_selects_its_suites_without_a_test_id():
    selected, reasons, everything, _ = classify(
        ["apps/mobile/src/modules/swap/hooks/useQuote.ts"], SUITES, repo_dir="/nonexistent"
    )
    assert selected == {"swap", "swap_evm"} and reasons["swap"] == ["module swap"] and not everything


def test_a_suite_file_and_a_resource_select_their_suites():
    selected, _, _, _ = classify(["e2e/tests/stake.robot", "e2e/resources/send_receive.resource"], SUITES)
    assert selected == {"stake", "send_receive", "assets", "transactions", "ethereum", "swap_evm", "watched"}


def test_the_testnet_wallet_tool_runs_every_suite_that_uses_it_in_full():
    selected, _, shared, whole = classify(["e2e/tools/testnet_fixtures.mjs"], SUITES)
    assert selected == whole == {"backup", "cloud_backup", "onboarding"} and not shared


def test_the_gift_card_module_selects_the_menu_cases():
    selected, reasons, everything, _ = classify(
        ["apps/mobile/src/modules/gift-card/screens/BidaliIntroScreen/BidaliIntroScreen.tsx"],
        SUITES,
        repo_dir="/nonexistent",
    )
    assert selected == {"accounts"} and reasons["accounts"] == ["module gift-card"] and not everything


def test_the_webview_module_selects_the_menu_help_case():
    selected, _, everything, _ = classify(
        ["apps/mobile/src/modules/webview/components/PWWebView/WebViewTitleBar.tsx"],
        SUITES,
        repo_dir="/nonexistent",
    )
    assert "accounts" in selected and not everything


def test_a_shared_path_runs_the_smoke_batches_and_its_own_area_in_full():
    selected, _, shared, whole = classify(["apps/mobile/src/routes/index.tsx"], SUITES)
    assert selected == SMOKE_SUITES and shared == ["apps/mobile/src/routes/index.tsx"] and not whole
    assert include_expression(selected, whole, SUITES, shared) == "smoke-*"

    path = "packages/accounts/src/store/index.ts"
    selected, _, shared, whole = classify([path], SUITES, repo_dir="/nonexistent")
    assert whole == {"accounts"} and selected == SMOKE_SUITES
    assert include_expression(selected, whole, SUITES, shared) == "accountsORsmoke-*"


def test_a_wide_path_runs_its_own_suite_in_full_and_the_smoke_cases_of_the_others():
    selected, _, shared, whole = classify(
        ["apps/mobile/src/modules/transactions/hooks/useHistory.ts"], SUITES, repo_dir="/nonexistent")
    assert not shared and whole == {"transactions"} and "send_receive" in selected
    assert "smoke-*ANDsend-receive" in include_expression(selected, whole, SUITES)
    assert len(picked("send_receive", whole, SUITES)) < len(picked("send_receive", selected, SUITES))


def test_a_suite_without_runnable_smoke_cases_runs_in_full():
    selected, _, _, whole = classify(
        ["packages/signing/src/pipeline.ts"], SUITES, repo_dir="/nonexistent")
    for suite in selected - whole:
        assert any(not case & CLOUD_EXCLUDED for case in picked(suite, whole, SUITES)), suite


def test_a_sweeping_change_runs_smoke_cases_and_the_suites_without_any():
    modules = ["contacts", "swap", "card", "staking", "discover", "multisig", "backup"]
    selected, _, _, whole = classify(
        [f"apps/mobile/src/modules/{m}/hooks/useIt.ts" for m in modules], SUITES, repo_dir="/nonexistent")
    assert "swap" in selected - whole and "multisig" in selected - whole
    assert {"contacts", "card", "stake"} <= whole
    # A shared path in the same change must not take them away again.
    selected, _, shared, whole = classify(
        [f"apps/mobile/src/modules/{m}/hooks/useIt.ts" for m in modules] + ["package.json"], SUITES, repo_dir="/nonexistent")
    assert shared and {"contacts", "card", "stake"} <= whole & selected


def test_english_text_selects_only_the_suites_that_read_it(tmp_path):
    import subprocess

    def git(*args):
        subprocess.run(['git', '-c', 'user.name=E2E', '-c', 'user.email=e2e@example.invalid',
                        '-c', 'commit.gpgsign=false', *args], cwd=tmp_path, check=True, capture_output=True)

    path = 'apps/mobile/src/i18n/locales/en.json'
    source = tmp_path / path
    source.parent.mkdir(parents=True)
    source.write_text('{"a": {"toast": "Copied to clipboard", "other": "Unread by any scenario"}}')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'base')
    suites = {**SUITES, "contacts": {**SUITES["contacts"], "text": {"Copied to"}},
              "swap": {**SUITES["swap"], "text": {"Swapped"}}}
    suites = {name: {**info, "text": info["text"] if name in ("contacts", "swap") else set()}
              for name, info in suites.items()}

    def affected(text, base='HEAD'):
        source.write_text(text)
        selected, _, shared, _ = classify([path], suites, repo_dir=str(tmp_path), base=base)
        return selected, shared

    assert affected('{"a": {"toast": "Copied", "other": "Unread by any scenario"}}') == ({"contacts"}, [])
    assert affected('{"a": {"toast": "Copied to clipboard", "other": "Reworded"}, "new": "Added"}') == (set(), [])
    source.write_text('{"a": {"title": "Copied to clipboard", "same": "Copied to clipboard"}}')
    git('commit', '-qam', 'two keys share a wording')
    assert affected('{"a": {"title": "Done", "same": "Copied to clipboard"}}') == ({"contacts"}, [])
    # Without the old file nothing can be ruled out.
    assert affected('{"a": {"toast": "Copied"}}', base=None)[1] == [path]


def test_scenario_text_is_read_however_robot_has_to_write_it():
    text = _visible_text("""
    Wait Until Page Contains Element    xpath=//*[@text="Couldn't load countries"]
    Should Match Regexp    ${status}    Completed|Pending
    Page Should Contain Text    Send ${symbol} on ${network}
    # A comment about Nothing
""")
    assert {"Couldn't load countries", "Completed", "Pending"} <= text
    assert _placeholders("Send {{asset}} on {{network}}") in text
    assert not any("Nothing" in t or not t.strip("\0 ") for t in text)


def test_a_keyword_name_is_not_screen_text():
    assert not {"Fail", "Open Settings", "Resource", "Slide To Confirm"} & set().union(*(s["text"] for s in SUITES.values()))


def test_an_id_built_from_a_template_selects_the_suite_that_taps_one_of_them(tmp_path):
    source = tmp_path / "apps/mobile/src/modules/search/Row.tsx"
    source.parent.mkdir(parents=True)
    source.write_text("<Row testID={`account-actions-${id}`} />")
    selected, _, _, _ = classify(["apps/mobile/src/modules/search/Row.tsx"], SUITES, repo_dir=str(tmp_path))
    assert "deeplinks" in _matching_suites({"account-actions-"}, SUITES) and "deeplinks" in selected
    assert not _matching_suites({"acc_"}, {"x": {"ids": {"acc_one"}, "prefixes": set()}})


def test_ids_chosen_in_an_expression_or_passed_on_are_seen():
    ids = _ids_in("""<Row testID={isNative ? 'asset-native' : `asset-${id}`} />
        <Sheet confirmTestID='send_discard_confirm' label='not_an_id' />""")
    assert {"asset-native", "asset-", "send_discard_confirm"} <= ids and "not_an_id" not in ids


def test_translations_and_extension_only_code_select_nothing():
    files = ["apps/mobile/src/i18n/locales/tr.json", "apps/mobile/src/routes/useTabResume.web.ts",
             "extensions/platform-chrome/src/index.ts", "packages/swaps/README.md"]
    selected, _, shared, _ = classify(files, SUITES, repo_dir="/nonexistent")
    assert not selected and not shared


def test_a_new_chain_package_runs_the_smoke_batches():
    path = "packages/chain-demo/src/index.ts"
    selected, _, shared, _ = classify([path], SUITES, repo_dir="/nonexistent")
    assert selected == SMOKE_SUITES and shared == [path]
    assert [p for p in EVERYTHING if p.startswith("packages/chain-")] == ["packages/chain-"]


def test_a_shared_path_still_runs_in_full_a_mapped_suite_without_runnable_smoke_cases():
    _, _, shared, whole = classify(["packages/chain-ethereum/src/index.ts"], SUITES, repo_dir="/nonexistent")
    assert shared and {"swap_evm", "walletconnect"} <= whole


def test_docs_tests_and_the_browser_app_select_nothing():
    files = [
        "docs/TESTING.md",
        "apps/browser/src/x.ts",
        "apps/mobile/src/modules/swap/__tests__/useQuote.spec.ts",
        "apps/mobile/src/__integration__/swap.spec.tsx",
    ]
    selected, _, everything, _ = classify(files, SUITES, repo_dir="/nonexistent")
    assert not selected and not everything


def test_repository_tooling_selects_nothing():
    files = ['.github/workflows/release-rc.yml', 'tools/release/tag.sh', 'CLAUDE.md',
             'apps/mobile/vitest.config.ts', 'apps/mobile/fastlane/Fastfile', '.oxlintrc.json']
    selected, _, everything, _ = classify(files, SUITES, repo_dir='/nonexistent')
    assert not selected and not everything


def test_the_search_package_selects_the_add_asset_flow():
    selected, _, everything, _ = classify(['packages/search/src/index.ts'], SUITES, repo_dir='/nonexistent')
    assert 'assets' in selected and not everything


def test_a_suite_browserstack_excludes_is_offered_as_local_only():
    text = render_markdown({"walletconnect"}, {"walletconnect": ["module dapp"]}, [], {"walletconnect"}, SUITES, 1)
    assert "`profile`" not in text
    assert "Local device only" in text and "`walletconnect`" in text


def test_include_expression_uses_robot_tags():
    assert include_expression({"cloud_backup", "accounts"}, {"cloud_backup"}, SUITES) == (
        "cloud-backupORsmoke-*ANDaccounts")


def test_markdown_names_the_suites_and_how_to_run_them():
    text = render_markdown({"swap"}, {"swap": ["module swap"]}, [], {"swap"}, SUITES, 1)
    assert "| `swap` | all | module swap |" in text and "`profile` = `affected`" in text and "--include 'swap'" in text
    assert render_markdown(set(), {}, [], set(), SUITES, 2).count("No e2e run needed") == 1
    assert "smoke batches" in render_markdown(SMOKE_SUITES, {}, ["package.json"], set(), SUITES, 1)


def test_unmapped_runtime_paths_count_as_shared():
    for path in [
        'apps/mobile/src/hooks/useNewBehavior.ts',
        'apps/mobile/src/modules/new-module/hooks/useBehavior.ts',
        'packages/new-package/src/index.ts',
        'e2e/tools/selected_suites.py',
        'apps/mobile/shim.js',
        'apps/mobile/react-native.config.js',
        'apps/mobile/assets/fonts/DMSans-Regular.ttf',
        'apps/mobile/config/google-services.json',
        'apps/mobile/tsconfig.json',
        'turbo.json',
        'apps/mobile/src/modules/deeplink/hooks/useDeepLink.ts',
        'packages/accounts/src/store.ts',
    ]:
        selected, _, everything, _ = classify([path], SUITES, repo_dir='/nonexistent')
        assert SMOKE_SUITES <= selected, path
        assert everything == [path]


def test_deleted_and_renamed_ids_are_read_from_the_base_revision(tmp_path):
    import subprocess

    def git(*args):
        return subprocess.run(['git', *args], cwd=tmp_path, check=True, capture_output=True, text=True)

    git('init', '-q')
    path = 'apps/mobile/src/modules/search/Row.tsx'
    source = tmp_path / path
    source.parent.mkdir(parents=True)
    source.write_text("<Input testID='contacts_search_input' />")
    git('add', '.')
    git('-c', 'user.name=E2E', '-c', 'user.email=e2e@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base')
    for content in ("<Input testID='renamed_input' />", None):
        if content is None:
            source.unlink()
        else:
            source.write_text(content)
        selected, _, _, _ = classify([path], SUITES, repo_dir=str(tmp_path), base='HEAD')
        assert 'contacts' in selected


def test_a_renamed_file_lists_its_old_path_too(tmp_path):
    import subprocess
    from affected_flows import changed_files

    def git(*args):
        subprocess.run(['git', '-c', 'user.name=E2E', '-c', 'user.email=e2e@example.invalid',
                        '-c', 'commit.gpgsign=false', *args], cwd=tmp_path, check=True, capture_output=True)

    git('init', '-q')
    old = tmp_path / 'apps/mobile/src/modules/contacts/Row.tsx'
    old.parent.mkdir(parents=True)
    old.write_text("<Input testID='contacts_search_input' />\n" * 20)
    git('add', '.')
    git('commit', '-qm', 'base')
    git('tag', 'base')
    git('mv', 'apps/mobile/src/modules/contacts', 'apps/mobile/src/modules/swap')
    git('commit', '-qm', 'move')
    assert set(changed_files('base', repo_dir=str(tmp_path))) == {
        'apps/mobile/src/modules/contacts/Row.tsx', 'apps/mobile/src/modules/swap/Row.tsx'}
