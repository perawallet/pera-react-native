*** Settings ***
Library             Process
Resource            app.resource
Resource            accounts.resource


*** Variables ***
# run.sh passes the real path, since the snapshot holds only tests/ and resources/; this default
# covers robot started by hand from e2e/.
${TESTNET_FIXTURES_TOOL}                ${EXECDIR}/tools/testnet_fixtures.mjs
# Recovery phrases come from the environment only; cases that need one skip when it is unset.
${MNEMONIC_24}                          %{MNEMONIC_24_WORD=}
${MNEMONIC_25}                          %{MNEMONIC_25_WORD=}
${MNEMONIC_24_REKEYED}                  %{MNEMONIC_24_REKEYED_ACCOUNT=}
# Funded at key indexes 0, 5, 10 and 15 of account 0 (key limit), and at key 0 of accounts 0, 5 ... 45
# (account limit), so each walk reaches its index limit with the gap still open.
${MNEMONIC_24_KEY_LIMIT}                %{MNEMONIC_24_KEY_LIMIT=}
${MNEMONIC_24_ACCOUNT_LIMIT}            %{MNEMONIC_24_ACCOUNT_LIMIT=}
# These fixture wallets live on Algorand testnet, so their faucet funds cost nothing. Any other
# phrase (the swap suite's mainnet wallet among them) imports on the build's default network.
@{TESTNET_PHRASES}                      MNEMONIC_24_WORD    MNEMONIC_25_WORD    MNEMONIC_24_REKEYED_ACCOUNT
...                                     MNEMONIC_24_KEY_LIMIT    MNEMONIC_24_ACCOUNT_LIMIT

${WALLET_NAME}                          E2E Onboarding
# A public address with no key on the device; watching it needs no funds or secrets.
${WATCH_ADDRESS}                        UUZB34HTTJ6GM2XB44YSL333AWASFH7K3HSAK7R2AOJ4POGUXQSZIUM5XM
# Hardhat's first development account: a published key that holds no funds, and the address it derives.
${HARDHAT_TEST_KEY}                     ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
${HARDHAT_TEST_ADDRESS}                 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
# A well-formed Pera Web transfer link around a throwaway backup id and an all-zero key.
${PERA_WEB_LINK}                        perawallet://app/web-import?backupId=e2e-throwaway-backup&encryptionKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA%3D&version=1&action=import

${IMPORT_ACCOUNT_BUTTON}                tid=onboarding_import_account_button
${ACCOUNT_SELECTION_BUTTON}             tid=account_selection_button
${ACCOUNT_MENU_ADD_BUTTON}              tid=account_menu_add_account_button
${ACCOUNT_OPTION_COPY_ADDRESS}          tid=account_network_algorand_copy
# Every wallet account offers rename, whatever its chains; a multi-chain build can fold Algorand's
# network row behind "See all", so that row cannot mark the sheet as open.
${ACCOUNT_OPTION_RENAME}                tid=account_option_rename-account
${ACCOUNT_ALGORAND_EXPAND}              tid=account_network_algorand_expand
${ACCOUNT_ALGORAND_MIN_BALANCE}         tid=account_algorand_min_balance
# The switcher row and the header trigger take their testID as accessibility label, which on iOS
# hides the account name inside them; only the options sheet's title shows it on both platforms.
${ACCOUNT_SWITCHER_ROW_ANY}             xpath=//*[starts-with(@content-desc,'account_switcher_row_') or starts-with(@resource-id, 'account_switcher_row_') or starts-with(@name,'account_switcher_row_')]
${MORE_BUTTON}                          tid=more_button
${SCAN_REKEYED_OPTION}                  tid=account_option_scan-rekeyed
${RESCAN_ADD_BUTTON}                    tid=rescan-rekeyed-add
${RESCAN_SKIP_BUTTON}                   tid=rescan-rekeyed-skip

${ADD_ACCOUNT_ADD_BUTTON}               tid=add_account_add_button
${ADD_ACCOUNT_MULTICHAIN_BUTTON}        tid=add_account_options_multichain_button
${ADD_ACCOUNT_IMPORT_BUTTON}            tid=add_account_import_button
${ADD_ACCOUNT_SEE_OTHER_OPTIONS}        tid=add_account_see_other_options_button
${ADD_ACCOUNT_WATCH_BUTTON}             tid=add_account_watch_button
${ADD_ACCOUNT_ALGO25_BUTTON}            tid=add_account_create_algo25_button
# PWIcon and PWView pass testID through without an accessibility label, so Android exposes these
# only as resource-id and iOS only as name.
${ADD_ACCOUNT_CLOSE_BUTTON}             tid=add_account_close_button
${CONFETTI}                             tid=confetti_animation
# Rendered only while the field holds text, so its absence means the field is empty.
${ACCOUNT_NAME_CLEAR_BUTTON}            tid=name_account_clear_button
# PWInput keeps its error node mounted with empty text, so only the copy says a name was refused.
${ACCOUNT_NAME_TAKEN_ERROR}             xpath=//*[contains(@text,'already have an account with this name') or contains(@label,'already have an account with this name')]
${SELECT_HD_WALLET_CREATE_NEW}          tid=select_hd_wallet_create_new
${SELECT_HD_WALLET_SECOND}              tid=select_hd_wallet_item_1
${REMOVE_ALL_SUCCESS_SHEET}             tid=settings_delete_all_success_bottom_sheet

${IMPORT_OPTION_RECOVER_WALLET}         tid=import_account_options_recover_wallet_button
${IMPORT_OPTION_RECOVER_QR}             tid=import_account_options_recover_qr_button
${IMPORT_OPTION_PAIR_LEDGER}            tid=import_account_options_pair_ledger_button
${IMPORT_OPTION_SEE_OTHER_OPTIONS}      tid=import_account_options_see_other_options_button
${IMPORT_OPTION_PERA_WEB}               tid=import_account_options_pera_web_button
${IMPORT_OPTION_ASB}                    tid=import_account_options_asb_button
${IMPORT_OPTION_PRIVATE_KEY}            tid=import_account_options_private_key_button
${PRIVATE_KEY_INPUT}                    tid=import_private_key_input
${PRIVATE_KEY_SUBMIT}                   tid=import_private_key_submit_button
# PWInput mounts its error node only while the field holds text the screen refuses.
${PRIVATE_KEY_ERROR}                    tid=import_private_key_input-error
${PERA_WEB_SCAN_BUTTON}                 tid=pera_web_import_info_scan_button
${PERA_WEB_LOADING}                     tid=pera_web_import_loading_indicator
${SELECT_ADDRESSES_LIMIT}               tid=import_select_addresses_limit_reached
${SELECT_ADDRESSES_SCAN_FURTHER}        tid=import_select_addresses_scan_further_button
${RECOVER_UNIVERSAL_WALLET}             tid=import_options_hd_wallet_button
${RECOVER_ALGO25}                       tid=import_options_algo25_button
${IMPORT_INFO_RECOVER_BUTTON}           tid=import_info_recover_button
${WORD_INPUT_0}                         tid=import_account_word_input_0
${IMPORT_ACCOUNT_IMPORT_BUTTON}         tid=import_account_import_button
${SELECT_ADDRESSES_CONTINUE}            tid=import_select_addresses_continue_button
${SELECT_ADDRESSES_ALL}                 tid=import_select_addresses_select_all_checkbox
${REKEYED_CONTINUE}                     tid=import_rekeyed_addresses_continue_button
${REKEYED_SKIP}                         tid=import_rekeyed_addresses_skip_button
${IMPORT_ALL_IMPORTED_TITLE}            xpath=//*[@text='Already in your wallet' or @label='Already in your wallet']
${IMPORT_GO_TO_WALLET}                  xpath=//*[@text='Go to wallet' or @label='Go to wallet']
${REKEYED_CHECKBOX_ANY}                 xpath=//*[starts-with(@content-desc,'import_rekeyed_addresses_item_checkbox_') or starts-with(@resource-id, 'import_rekeyed_addresses_item_checkbox_') or starts-with(@name,'import_rekeyed_addresses_item_checkbox_')]
${ASB_INFO_CONTINUE}                    tid=asb_import_info_continue_button
${ASB_PICK_FILE_BUTTON}                 tid=asb_import_backup_pick_file_button
${LEDGER_PAIR_START_BUTTON}             tid=ledger_pair_primary_button
${LEDGER_PAIR_INFO_BUTTON}              tid=ledger_pair_info_button
# Where USB is possible (Android) a transport picker comes first; with a second Ledger chain, a chain picker.
${LEDGER_TRANSPORT_BLE}                 tid=ledger_transport_options_ble_button
${LEDGER_CHAIN_ALGORAND}                tid=chain_selection_algorand

${WATCH_INFO_CREATE_BUTTON}             tid=watch_info_create_button
${WATCH_ADDRESS_INPUT}                  tid=watch_account_address_input
${WATCH_SUBMIT_BUTTON}                  tid=watch_account_submit_button

${MENU_SETTINGS_BUTTON}                 tid=menu_settings_button
${SETTINGS_DEVELOPER_ITEM}              tid=settings_item_developer_settings
${REMOVE_ALL_ACCOUNTS_BUTTON}           tid=settings_remove_all_accounts_button
${REMOVE_ALL_CONFIRM_BUTTON}            tid=settings_delete_all_confirm_button
${DEVELOPER_NODE_ITEM}                  tid=developer_settings_node_item
${NODE_DEV_MODE_SWITCH}                 tid=node_settings_developer_mode_switch
${NODE_TESTNET_RADIO}                   tid=node_settings_algorand_testnet_radio


*** Keywords ***
Wallet Should Hold The Account Of
    [Documentation]    Home alone proves nothing: a phrase that opens the wrong account lands there too.
    [Arguments]    ${phrase_variable}
    ${derived}=    Run Process    node    ${TESTNET_FIXTURES_TOOL}    address-of-env    ${phrase_variable}
    Should Be Equal As Integers    ${derived.rc}    0    The phrase's address could not be derived.
    @{accounts}=    Accounts In The Wallet
    Should Contain    ${accounts}    ${derived.stdout.strip()}
    ...    msg=The phrase opened ${accounts}, not its own account ${derived.stdout.strip()}.

Start Without Wallet
    [Documentation]    Welcome screen with no wallet on the device. An existing wallet is removed
    ...                through Settings > Remove all accounts, the app's own wipe of keys, database
    ...                and stores, which behaves the same on both platforms and keeps the install.
    Restart Pera
    Wait For First Screen
    Dismiss Dev Client Intro
    Unlock With Known Pins
    ${welcome}=    Is Shown    ${CREATE_WALLET_BUTTON}
    IF    ${welcome}    RETURN
    Wait Clear Of Startup Prompts
    Remove All Accounts

Start With New Wallet
    Start Without Wallet
    Create Wallet Named    ${WALLET_NAME}
    Wait Clear Of Startup Prompts

Create Wallet Named
    [Arguments]    ${name}
    Tap    ${CREATE_WALLET_BUTTON}
    Accept Terms Until    ${ACCOUNT_NAME_INPUT}
    Clear Text    ${ACCOUNT_NAME_INPUT}
    Type Exactly    ${ACCOUNT_NAME_INPUT}    ${name}
    Dismiss Keyboard
    # The button rides above the keyboard and drops back as it closes: a tap aimed at where it was
    # lands on nothing, and the screen stays put with no error.
    Wait Until Settled    ${ACCOUNT_FINISH_BUTTON}
    Tap Until Gone    ${ACCOUNT_FINISH_BUTTON}    ${ACCOUNT_FINISH_BUTTON}
    Wait Until Page Contains Element    ${MENU_TAB}    timeout=60s

Accept Terms Until
    [Documentation]    The terms sheet shows only while the current terms are unaccepted, so wait for
    ...                whichever comes first rather than paying a timeout when it does not.
    [Arguments]    ${anchor}
    FOR    ${i}    IN RANGE    60
        ${arrived}=    Is Shown    ${anchor}
        IF    ${arrived}    RETURN
        ${terms}=    Is Shown    ${TERMS_AGREE_BUTTON}
        IF    ${terms}
            Wait Until Settled    ${TERMS_AGREE_BUTTON}
            Click Element    ${TERMS_AGREE_BUTTON}
            # Still in the tree while it slides out, so the next round would wait on a leaving button.
            Run Keyword And Ignore Error
            ...    Wait Until Page Does Not Contain Element    ${TERMS_AGREE_BUTTON}    timeout=5s
        END
        Sleep    0.5s
    END
    Fail    Neither the terms sheet nor ${anchor} appeared.

Open Import Options From Welcome
    Tap    ${IMPORT_ACCOUNT_BUTTON}
    Accept Terms Until    ${IMPORT_OPTION_RECOVER_WALLET}

Enter Recovery Phrase For
    [Documentation]    From the import options screen to a submitted phrase. Takes the NAME of the
    ...                environment variable holding the phrase and reads it with logging off, so the
    ...                phrase never appears as a resolved argument, even at TRACE.
    [Arguments]    ${phrase_type}    ${phrase_env}
    Tap    ${IMPORT_OPTION_RECOVER_WALLET}
    Wait Until Settled    ${phrase_type}
    Tap    ${phrase_type}
    Wait Until Page Contains Element    ${IMPORT_INFO_RECOVER_BUTTON}    timeout=20s
    Tap    ${IMPORT_INFO_RECOVER_BUTTON}
    Wait Until Page Contains Element    ${WORD_INPUT_0}    timeout=20s
    ${level}=    Set Log Level    NONE
    TRY
        Enter Recovery Phrase    %{${phrase_env}}
    FINALLY
        Set Log Level    ${level}
    END
    Dismiss Keyboard
    Tap    ${IMPORT_ACCOUNT_IMPORT_BUTTON}

Finish Import
    [Documentation]    Walks whichever post-import screens the phrase produces (address selection,
    ...                rekeyed accounts, naming, startup prompts) until Home. Only a single new
    ...                account is named; several, or rekeyed ones, leave the flow straight from their
    ...                screen. On iOS the tab bar of a wallet that already exists stays in the tree
    ...                under the import flow, so Home only counts once a step has been passed and no
    ...                import screen has been in the tree for several polls in a row.
    ...                Returns whether the rekeyed screen and the confetti were seen.
    [Arguments]    ${rekeyed}=import
    VAR    ${passed}    ${False}
    VAR    ${clear_polls}    ${0}
    VAR    ${selection_continued}    ${False}
    VAR    ${saw_rekeyed}    ${False}
    VAR    ${saw_confetti}    ${False}
    FOR    ${i}    IN RANGE    240
        # The PIN nudge and banners open over the import flow as soon as the first account exists.
        Dismiss Startup Prompts
        ${confetti}=    Is Shown    ${CONFETTI}
        IF    ${confetti}    VAR    ${saw_confetti}    ${True}
        ${select}=    Is Shown    ${SELECT_ADDRESSES_CONTINUE}
        IF    ${select}
            VAR    ${clear_polls}    ${0}
            # The rekeyed scan runs under an overlay on this screen once it is continued; a second
            # tap would land on the screen the user already left.
            IF    ${selection_continued}
                Sleep    0.5s
            ELSE
                Continue With Selected Addresses
                VAR    ${selection_continued}    ${True}
                VAR    ${passed}    ${True}
            END
            CONTINUE
        END
        ${rekeyed_screen}=    Is Shown    ${REKEYED_CONTINUE}
        IF    ${rekeyed_screen}
            VAR    ${saw_rekeyed}    ${True}
            Leave Rekeyed Addresses    ${rekeyed}
            VAR    ${passed}    ${True}
            VAR    ${clear_polls}    ${0}
            CONTINUE
        END
        ${naming}=    Is Shown    ${ACCOUNT_FINISH_BUTTON}
        IF    ${naming}
            # The name field opens the keyboard, which hides a sheet prompt from the tree and
            # takes a tap meant for it; with the keyboard down the prompt can be found and closed.
            Dismiss Keyboard
            Dismiss Startup Prompts
            Tap    ${ACCOUNT_FINISH_BUTTON}
            VAR    ${passed}    ${True}
            VAR    ${clear_polls}    ${0}
            Run Keyword And Ignore Error
            ...    Wait Until Page Does Not Contain Element    ${ACCOUNT_FINISH_BUTTON}    timeout=10s
            CONTINUE
        END
        ${home}=    Is Shown    ${MENU_TAB}
        IF    ${home} and ${passed}
            VAR    ${clear_polls}    ${clear_polls + 1}
        ELSE
            VAR    ${clear_polls}    ${0}
        END
        IF    ${clear_polls} >= 3    RETURN    ${saw_rekeyed}    ${saw_confetti}
        Sleep    0.5s
    END
    Fail    The import never reached Home.

Continue With Selected Addresses
    ${ready}=    Run Keyword And Return Status
    ...    Expect Element    ${SELECT_ADDRESSES_CONTINUE}    enabled    timeout=0s    loglevel=NONE
    IF    not ${ready}    Tap    ${SELECT_ADDRESSES_ALL}
    Expect Element    ${SELECT_ADDRESSES_CONTINUE}    enabled    timeout=3s    retry_interval=0.5s    loglevel=NONE
    Tap    ${SELECT_ADDRESSES_CONTINUE}
    Run Keyword And Ignore Error
    ...    Wait Until Page Does Not Contain Element    ${SELECT_ADDRESSES_CONTINUE}    timeout=10s

Leave Rekeyed Addresses
    [Arguments]    ${choice}
    # The PIN nudge can land over this screen right after it appears and swallow a tap, so every
    # step clears the prompts first and the selection is retried.
    IF    $choice == 'skip'
        Dismiss Startup Prompts
        Tap    ${REKEYED_SKIP}
    ELSE
        Wait Until Keyword Succeeds    20s    1s    Rekeyed Continue Should Be Ready
        Dismiss Startup Prompts
        Tap    ${REKEYED_CONTINUE}
    END
    Run Keyword And Ignore Error
    ...    Wait Until Page Does Not Contain Element    ${REKEYED_CONTINUE}    timeout=10s

Rekeyed Continue Should Be Ready
    Dismiss Startup Prompts
    ${ready}=    Run Keyword And Return Status
    ...    Expect Element    ${REKEYED_CONTINUE}    enabled    timeout=0s    loglevel=NONE
    IF    not ${ready}    Tap    ${REKEYED_CHECKBOX_ANY}
    Expect Element    ${REKEYED_CONTINUE}    enabled    timeout=3s    retry_interval=0.5s    loglevel=NONE

Import From Welcome
    [Documentation]    Fresh device to Home with the phrase's wallet imported.
    [Arguments]    ${phrase_type}    ${phrase_env}    ${rekeyed}=import
    Start Without Wallet
    Use Network For Phrase    ${phrase_env}
    Open Import Options From Welcome
    Enter Recovery Phrase For    ${phrase_type}    ${phrase_env}
    ${saw_rekeyed}    ${saw_confetti}=    Finish Import    ${rekeyed}
    RETURN    ${saw_rekeyed}    ${saw_confetti}

Use Network For Phrase
    [Documentation]    Import discovers accounts on the selected network, so a testnet fixture is
    ...                imported there. Remove All Accounts brings the default network back.
    [Arguments]    ${phrase_env}
    IF    $phrase_env in $TESTNET_PHRASES    Load Fixture    testnet

Open Add Account
    Tap    ${ACCOUNT_SELECTION_BUTTON}
    Wait Until Settled    ${ACCOUNT_MENU_ADD_BUTTON}
    Tap    ${ACCOUNT_MENU_ADD_BUTTON}
    Wait Until Page Contains Element    ${ADD_ACCOUNT_IMPORT_BUTTON}    timeout=20s

Add Multichain Account
    [Documentation]    With one HD wallet this opens the new account's naming screen; with several the
    ...                app first asks which wallet to derive it from.
    Open Add Account
    Tap    ${ADD_ACCOUNT_ADD_BUTTON}
    Wait Until Page Contains Element    ${ADD_ACCOUNT_MULTICHAIN_BUTTON}    timeout=20s
    Tap    ${ADD_ACCOUNT_MULTICHAIN_BUTTON}

Enter Recovery Phrase From Add Account
    [Arguments]    ${phrase_type}    ${phrase_env}
    Use Network For Phrase    ${phrase_env}
    Open Add Account
    Tap    ${ADD_ACCOUNT_IMPORT_BUTTON}
    Wait Until Page Contains Element    ${IMPORT_OPTION_RECOVER_WALLET}    timeout=20s
    Enter Recovery Phrase For    ${phrase_type}    ${phrase_env}

Import Universal Wallet Twice
    [Documentation]    Imports the Universal wallet, then its phrase again from Add Account, stopping
    ...                where the app says every address is already held.
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_WORD
    Wait Clear Of Startup Prompts
    Enter Recovery Phrase From Add Account    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_WORD
    Wait Until Page Contains Element    ${IMPORT_ALL_IMPORTED_TITLE}    timeout=90s

Open Private Key Import From Welcome
    [Documentation]    Skips on a build whose chains import no raw key: the option is offered only
    ...                where a chain has private keys (Ethereum, on a multichain build).
    Skip If Ethereum Known Absent
    Start Without Wallet
    Open Import Options From Welcome
    Reveal Other Import Options
    ${offered}=    Run Keyword And Return Status    Scroll Until Present    ${IMPORT_OPTION_PRIVATE_KEY}
    Skip If    not ${offered}
    ...    This build offers no private-key import: no chain with raw keys.
    Scroll Until Tappable    ${IMPORT_OPTION_PRIVATE_KEY}
    Tap    ${IMPORT_OPTION_PRIVATE_KEY}
    Wait Until Page Contains Element    ${PRIVATE_KEY_INPUT}    timeout=20s

Enter Private Key
    [Documentation]    The field is masked, so its text cannot confirm what landed; Submit enabling means
    ...                a valid key did, and the address the case checks afterwards catches a wrong one.
    ...                Logging is off throughout so the key never reaches the report.
    [Arguments]    ${key}
    ${level}=    Set Log Level    NONE
    TRY
        FOR    ${attempt}    IN RANGE    3
            Type Into Field    ${PRIVATE_KEY_INPUT}    ${key}    pace=${{ ['whole', 'split', 'letters'][$attempt] }}
            Dismiss Keyboard
            ${ready}=    Run Keyword And Return Status
            ...    Expect Element    ${PRIVATE_KEY_SUBMIT}    enabled    timeout=3s    retry_interval=0.5s
            IF    ${ready}    RETURN
        END
    FINALLY
        Set Log Level    ${level}
    END
    Fail    The private key never took: Submit stayed disabled.

Copied Ethereum Address Of Open Options
    [Documentation]    With the account options open. A key-only account has no Algorand row, so the
    ...                Ethereum one is the way to its address.
    Scroll Until Tappable    ${OPTION_ETHEREUM_COPY}
    Tap    ${OPTION_ETHEREUM_COPY}
    ${text}=    AppiumLibrary.Get Clipboard Text
    ${address}=    Evaluate    (__import__('re').fullmatch(r'0x[0-9a-fA-F]{40}', $text.strip()) or [None])[0]
    Should Not Be Equal    ${address}    ${None}
    ...    msg=The Ethereum copy action put no 0x address on the clipboard: "${text}".
    RETURN    ${address}

Import Until Select Addresses
    [Documentation]    Fresh device to the address selection of an imported wallet, without committing
    ...                it. A walk to an index limit probes every index on every chain, hence the wait.
    [Arguments]    ${phrase_env}    ${timeout}=240s
    Start Without Wallet
    Use Network For Phrase    ${phrase_env}
    Open Import Options From Welcome
    Enter Recovery Phrase For    ${RECOVER_UNIVERSAL_WALLET}    ${phrase_env}
    Wait Until Page Contains Element    ${SELECT_ADDRESSES_CONTINUE}    timeout=${timeout}
    ...    error=The import never reached the address selection.

Leave Uncommitted Import
    [Documentation]    Teardown for a case that imports on testnet without committing. Start Without Wallet
    ...                returns at Welcome without Remove All Accounts, the only other step that brings the
    ...                default network back, so the next case would otherwise run on testnet.
    Capture Failure Screenshot
    IF    '${TEST STATUS}' != 'SKIP'    Load Fixture    mainnet

Select Addresses Should Show No Limit Notice
    Page Should Contain Element    ${SELECT_ADDRESSES_CONTINUE}
    Page Should Not Contain Element    ${SELECT_ADDRESSES_LIMIT}

Open Ledger Pairing
    [Documentation]    From the import options: Bluetooth and Algorand through whichever pickers come up.
    Tap    ${IMPORT_OPTION_PAIR_LEDGER}
    FOR    ${i}    IN RANGE    40
        ${paired}=    Is Shown    ${LEDGER_PAIR_START_BUTTON}
        IF    ${paired}    RETURN
        FOR    ${choice}    IN    ${LEDGER_TRANSPORT_BLE}    ${LEDGER_CHAIN_ALGORAND}
            ${offered}=    Is Shown    ${choice}
            IF    ${offered}
                Wait Until Settled    ${choice}
                Tap    ${choice}
                Wait Until Page Does Not Contain Element    ${choice}    timeout=10s
            END
        END
        Sleep    0.5s
    END
    Fail    Pair Ledger never reached the pairing screen.

Reveal Other Add Account Options
    Scroll Into View    add_account_see_other_options_button
    Tap    ${ADD_ACCOUNT_SEE_OTHER_OPTIONS}
    # The toggle unmounts once the options show, so its absence proves the tap landed.
    Wait Until Page Does Not Contain Element    ${ADD_ACCOUNT_SEE_OTHER_OPTIONS}    timeout=10s

Reveal Other Import Options
    Scroll Into View    import_account_options_see_other_options_button
    Tap    ${IMPORT_OPTION_SEE_OTHER_OPTIONS}
    # The toggle unmounts once the options show, so its absence proves the tap landed.
    Wait Until Page Does Not Contain Element    ${IMPORT_OPTION_SEE_OTHER_OPTIONS}    timeout=10s

Name Account And Finish
    [Arguments]    ${name}
    Type Account Name    ${name}
    Dismiss Keyboard
    Wait Until Settled    ${ACCOUNT_FINISH_BUTTON}
    Tap Until Gone    ${ACCOUNT_FINISH_BUTTON}    ${ACCOUNT_FINISH_BUTTON}
    Wait Until Page Does Not Contain Element    ${ACCOUNT_FINISH_BUTTON}    timeout=30s
    Wait Until Page Contains Element    ${ACCOUNT_SELECTION_BUTTON}    timeout=30s

Type Account Name
    [Arguments]    ${name}
    Wait Until Page Contains Element    ${ACCOUNT_NAME_INPUT}    timeout=60s
    Clear Text    ${ACCOUNT_NAME_INPUT}
    Type Exactly    ${ACCOUNT_NAME_INPUT}    ${name}

Account Name Should Be Refused
    [Documentation]    The error alone would still let Finish create the duplicate, so both are checked.
    [Arguments]    ${name}
    Type Account Name    ${name}
    Wait Until Page Contains Element    ${ACCOUNT_NAME_TAKEN_ERROR}    timeout=15s
    Expect Element    ${ACCOUNT_FINISH_BUTTON}    disabled    timeout=10s    retry_interval=0.5s

Account Name Should Be Accepted
    [Arguments]    ${name}
    Type Account Name    ${name}
    Wait Until Page Does Not Contain Element    ${ACCOUNT_NAME_TAKEN_ERROR}    timeout=10s
    Expect Element    ${ACCOUNT_FINISH_BUTTON}    enabled    timeout=10s    retry_interval=0.5s

Selected Account Should Be Named
    [Documentation]    The account-options sheet is titled with the selected account's name.
    [Arguments]    ${name}
    Wait Until Page Contains Element    ${MORE_BUTTON}    timeout=30s
    # While a new account's overview loads, a skeleton overlay (no testID) covers the button panel and
    # takes taps without effect, so tap until the sheet opens.
    Wait Until Keyword Succeeds    30s    0.5s    Open Account Options Sheet
    Wait Until Settled    ${ACCOUNT_OPTION_RENAME}
    Wait Until Page Contains    ${name}    timeout=10s

Open Account Options Sheet
    Tap    ${MORE_BUTTON}
    Wait Until Page Contains Element    ${ACCOUNT_OPTION_RENAME}    timeout=2s

Open Rescan For Rekeyed Accounts
    Wait Until Page Contains Element    ${MORE_BUTTON}    timeout=30s
    Tap    ${MORE_BUTTON}
    Wait Until Settled    ${ACCOUNT_ALGORAND_EXPAND}
    # An account on Algorand alone opens with this row already expanded; a tap would fold it.
    # The option can sit below the fold, out of Android's tree; the row's first child cannot.
    ${expanded}=    Is Shown    ${ACCOUNT_ALGORAND_MIN_BALANCE}
    IF    not ${expanded}    Tap    ${ACCOUNT_ALGORAND_EXPAND}
    Scroll Until Tappable    ${SCAN_REKEYED_OPTION}
    Wait Until Settled    ${SCAN_REKEYED_OPTION}
    Tap    ${SCAN_REKEYED_OPTION}

Open Node Settings From Menu
    Tap    ${MENU_TAB}
    Wait Until Page Contains Element    ${MENU_SETTINGS_BUTTON}    timeout=15s
    Tap    ${MENU_SETTINGS_BUTTON}
    Scroll Until Tappable    ${SETTINGS_DEVELOPER_ITEM}
    Tap    ${SETTINGS_DEVELOPER_ITEM}
    Wait Until Page Contains Element    ${DEVELOPER_NODE_ITEM}    timeout=15s
    Tap    ${DEVELOPER_NODE_ITEM}
    Wait Until Page Contains Element    ${NODE_DEV_MODE_SWITCH}    timeout=15s

Is Shown
    [Arguments]    ${locator}
    ${shown}=    Run Keyword And Return Status    Page Should Contain Element    ${locator}
    RETURN    ${shown}

Capture Screenshot Unless Showing
    [Documentation]    A failure screenshot taken on a screen that displays a recovery phrase would
    ...                put it in the run's artifacts, so those screens are never captured.
    [Arguments]    @{secret_screens}
    FOR    ${anchor}    IN    @{secret_screens}
        ${secret}=    Is Shown    ${anchor}
        IF    ${secret}
            Log    Screenshot skipped: a recovery phrase is on screen.
            RETURN
        END
    END
    Capture Page Screenshot
