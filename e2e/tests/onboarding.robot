*** Settings ***
Documentation       Onboarding on Android and iOS from one suite. Every case starts from a device with
...                 no wallet, removing any wallet a previous case left behind, so cases run alone.
...                 Cases that import a wallet read its recovery phrase from the environment and
...                 skip when it is unset.
Resource            ../resources/onboarding.resource

Suite Setup         Open Pera
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           onboarding


*** Variables ***
${SECOND_ACCOUNT_NAME}      E2E Second
${THIRD_ACCOUNT_NAME}       E2E Third
${WATCH_ACCOUNT_NAME}       E2E Watch


*** Test Cases ***
New Wallet Reaches Home With Its Name
    [Tags]    id:onboarding.create.named    p0    rc    release-gate    smoke-core
    Start Without Wallet
    Create Wallet Named    ${WALLET_NAME}
    Wait Clear Of Startup Prompts
    Selected Account Should Be Named    ${WALLET_NAME}

Confetti Plays After Wallet Creation
    [Tags]    id:onboarding.create.confetti    p2
    Start Without Wallet
    Tap    ${CREATE_WALLET_BUTTON}
    Accept Terms Until    ${ACCOUNT_NAME_INPUT}
    # The naming screen is still sliding in (and on iOS the keyboard lifts the button) when the input appears.
    Wait Until Settled    ${ACCOUNT_FINISH_BUTTON}
    Tap    ${ACCOUNT_FINISH_BUTTON}
    Wait Until Page Contains Element    ${CONFETTI}    timeout=15s

Existing Wallet Offers Add Account
    [Tags]    id:onboarding.existing.add-account-offered    p1
    Start With New Wallet
    Tap    ${ACCOUNT_SELECTION_BUTTON}
    Wait Until Settled    ${ACCOUNT_MENU_ADD_BUTTON}
    Page Should Contain Element    ${ACCOUNT_SWITCHER_ROW_ANY}

Import Lists Every Recovery Method
    [Tags]    id:onboarding.import.options    p0    rc    smoke-core
    Start Without Wallet
    Open Import Options From Welcome
    Page Should Contain Element    ${IMPORT_OPTION_PAIR_LEDGER}
    Reveal Other Import Options
    Scroll Until Present    ${IMPORT_OPTION_PERA_WEB}
    Scroll Until Present    ${IMPORT_OPTION_ASB}
    Scroll Until Present    ${IMPORT_OPTION_RECOVER_QR}

Phrase Screen Offers The Scanner And Its Help Article
    [Tags]    id:onboarding.import.phrase-help    p2
    [Teardown]    Return From Another App
    Start Without Wallet
    Open Import Options From Welcome
    Tap    ${IMPORT_OPTION_RECOVER_WALLET}
    Wait Until Settled    ${RECOVER_ALGO25}
    Tap    ${RECOVER_ALGO25}
    Tap Until    ${IMPORT_INFO_RECOVER_BUTTON}    ${WORD_INPUT_0}
    Dismiss Keyboard
    Tap Until    tid=import_account_support_options_button    tid=import_support_scan
    Wait Until Settled    tid=import_support_scan
    Tap Until    tid=import_support_scan    ${SCANNER_CLOSE}
    Tap Until Gone    ${SCANNER_CLOSE}    ${SCANNER_CLOSE}
    Tap Until    tid=import_account_support_options_button    tid=import_support_learn_more
    Wait Until Settled    tid=import_support_learn_more
    # The article opens in the phone's own browser.
    Tap Until Gone    tid=import_support_learn_more    tid=import_account_support_options_button

Algorand Secure Backup Option Opens Its Import Flow
    [Tags]    id:onboarding.import.asb-entry    p1
    Start Without Wallet
    Open Import Options From Welcome
    Reveal Other Import Options
    Scroll Until Tappable    ${IMPORT_OPTION_ASB}
    Tap    ${IMPORT_OPTION_ASB}
    Wait Until Page Contains Element    ${ASB_INFO_CONTINUE}    timeout=20s
    Tap    ${ASB_INFO_CONTINUE}
    Wait Until Page Contains Element    ${ASB_PICK_FILE_BUTTON}    timeout=20s

Pera Web Option Opens Its Scan Screen
    [Documentation]    Stops at the scan screen: scanning opens a camera, and the import behind it needs a
    ...                backup made in Pera Web.
    [Tags]    id:onboarding.import.pera-web-entry    p1
    Start Without Wallet
    Open Import Options From Welcome
    Reveal Other Import Options
    Scroll Until Tappable    ${IMPORT_OPTION_PERA_WEB}
    Tap    ${IMPORT_OPTION_PERA_WEB}
    Wait Until Page Contains Element    ${PERA_WEB_SCAN_BUTTON}    timeout=20s

Pera Web Link Does Not Start An Import
    [Documentation]    The import starts from a scanned QR code only, so a link carrying the same payload
    ...                leaves the app where it was. A link that was taken would show the loading screen
    ...                only until the made-up backup fails to load, so the screen is watched for, not
    ...                looked for once afterwards.
    [Tags]    id:onboarding.import.pera-web-link-ignored    p1
    Start With New Wallet
    Open Deeplink    ${PERA_WEB_LINK}
    ${started}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${PERA_WEB_LOADING}    timeout=8s
    Should Not Be True    ${started}    msg=A Pera Web link opened as a link started an import.
    Page Should Contain Element    ${ACCOUNT_SELECTION_BUTTON}

Private Key Imports As An Ethereum Account
    [Documentation]    Skips on a build that offers no private-key import (no multichain build).
    [Tags]    id:onboarding.import.private-key    p1    smoke-secrets
    [Timeout]    10 minutes
    Open Private Key Import From Welcome
    Enter Private Key    ${HARDHAT_TEST_KEY}
    Tap    ${PRIVATE_KEY_SUBMIT}
    Name Account And Finish    ${WALLET_NAME}
    Wait Clear Of Startup Prompts
    Selected Account Should Be Named    ${WALLET_NAME}
    ${address}=    Copied Ethereum Address Of Open Options
    Should Be Equal As Strings    ${address}    ${HARDHAT_TEST_ADDRESS}    ignore_case=True
    ...    msg=The imported key derived ${address} on Ethereum; the test key's address is ${HARDHAT_TEST_ADDRESS}.

Malformed Private Key Cannot Be Submitted
    [Tags]    id:onboarding.import.private-key-invalid    p2
    Open Private Key Import From Welcome
    Type Into Field    ${PRIVATE_KEY_INPUT}    not-a-private-key
    Dismiss Keyboard
    # Submit is disabled on an empty field too, so the error proves the text went in and was refused.
    Wait Until Page Contains Element    ${PRIVATE_KEY_ERROR}    timeout=10s
    Expect Element    ${PRIVATE_KEY_SUBMIT}    disabled    timeout=10s    retry_interval=0.5s

Pair Ledger Option Opens Its Intro
    [Documentation]    Stops at the intro: anything past it needs a Ledger over Bluetooth.
    [Tags]    id:onboarding.import.ledger-entry    p1
    Start Without Wallet
    Open Import Options From Welcome
    Open Ledger Pairing
    Page Should Contain Element    ${LEDGER_PAIR_INFO_BUTTON}

Algo25 Wallet Is Recovered From Its 25 Word Phrase
    [Tags]    id:onboarding.import.algo25    p0    needs-funded    excludefromci    smoke-secrets
    Skip If    not $MNEMONIC_25    MNEMONIC_25_WORD is not set.
    Import From Welcome    ${RECOVER_ALGO25}    MNEMONIC_25_WORD
    Wallet Should Hold The Account Of    MNEMONIC_25_WORD

Confetti Plays After Wallet Import
    [Tags]    id:onboarding.import.confetti    p2    needs-funded    excludefromci
    Skip If    not $MNEMONIC_25    MNEMONIC_25_WORD is not set.
    ${_}    ${saw_confetti}=    Import From Welcome    ${RECOVER_ALGO25}    MNEMONIC_25_WORD
    IF    not ${saw_confetti}
        Wait Until Page Contains Element    ${CONFETTI}    timeout=5s
    END

Universal Wallet Is Recovered From Its 24 Word Phrase
    [Tags]    id:onboarding.import.universal    p0    needs-funded    excludefromci    smoke-secrets
    Skip If    not $MNEMONIC_24    MNEMONIC_24_WORD is not set.
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_WORD
    Wallet Should Hold The Account Of    MNEMONIC_24_WORD

Universal And Algo25 Wallets Import Side By Side
    [Tags]    id:onboarding.import.universal-then-algo25    p1    needs-funded    excludefromci
    Skip If    not ($MNEMONIC_24 and $MNEMONIC_25)    MNEMONIC_24_WORD and MNEMONIC_25_WORD must both be set.
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_WORD
    Wait Clear Of Startup Prompts
    Enter Recovery Phrase From Add Account    ${RECOVER_ALGO25}    MNEMONIC_25_WORD
    Finish Import
    Page Should Contain Element    ${ACCOUNT_SELECTION_BUTTON}

Reimporting A Wallet Already In Pera Says So
    [Documentation]    Importing a held wallet again says it is already there instead of offering its addresses.
    [Tags]    id:onboarding.import.reimport-held    p1    needs-funded    excludefromci
    Skip If    not $MNEMONIC_24    MNEMONIC_24_WORD is not set.
    Import Universal Wallet Twice
    Page Should Not Contain Element    ${SELECT_ADDRESSES_ALL}

Nothing Left To Import Offers Go To Wallet Instead
    [Documentation]    With every address already held, the import button becomes Go to wallet.
    [Tags]    id:onboarding.import.reimport-go-to-wallet    p2    needs-funded    excludefromci
    Skip If    not $MNEMONIC_24    MNEMONIC_24_WORD is not set.
    Import Universal Wallet Twice
    Page Should Contain Element    ${IMPORT_GO_TO_WALLET}

Two Wallets Make The App Ask Which One To Derive From
    [Documentation]    With two HD wallets, a new account asks which wallet to derive from.
    [Tags]    id:onboarding.add-account.wallet-picker    p1    needs-funded    excludefromci
    Skip If    not $MNEMONIC_24    MNEMONIC_24_WORD is not set.
    Start With New Wallet
    Enter Recovery Phrase From Add Account    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_WORD
    Finish Import
    Wait Clear Of Startup Prompts
    Add Multichain Account
    Wait Until Page Contains Element    ${SELECT_HD_WALLET_CREATE_NEW}    timeout=60s
    Page Should Contain Element    ${SELECT_HD_WALLET_SECOND}

Import Detects Accounts Rekeyed To The Wallet
    [Tags]    id:onboarding.import.rekeyed-detected    p1    needs-funded    excludefromci
    Skip If    not $MNEMONIC_24_REKEYED    MNEMONIC_24_REKEYED_ACCOUNT is not set.
    ${saw_rekeyed}    ${_}=    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_REKEYED_ACCOUNT
    Should Be True    ${saw_rekeyed}    msg=Importing a wallet with rekeyed accounts never offered them.

Rescan After Importing Rekeyed Accounts Finds Nothing New
    [Tags]    id:onboarding.rescan.after-import    p1    needs-funded    excludefromci
    Skip If    not $MNEMONIC_24_REKEYED    MNEMONIC_24_REKEYED_ACCOUNT is not set.
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_REKEYED_ACCOUNT
    Wait Clear Of Startup Prompts
    Open Rescan For Rekeyed Accounts
    Wait Until Page Contains Element    ${RESCAN_SKIP_BUTTON}    timeout=90s
    Page Should Not Contain Element    ${RESCAN_ADD_BUTTON}

Rescan Offers Rekeyed Accounts Skipped At Import
    [Tags]    id:onboarding.rescan.after-skip    p1    needs-funded    excludefromci
    Skip If    not $MNEMONIC_24_REKEYED    MNEMONIC_24_REKEYED_ACCOUNT is not set.
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    MNEMONIC_24_REKEYED_ACCOUNT    rekeyed=skip
    Wait Clear Of Startup Prompts
    Open Rescan For Rekeyed Accounts
    Wait Until Page Contains Element    ${RESCAN_ADD_BUTTON}    timeout=90s

Key Index Limit Offers To Scan Further
    [Documentation]    Funded at key indexes 0, 5, 10 and 15 of the first account, so the walk reaches
    ...                its 20 key index limit with the gap still open.
    [Teardown]    Leave Uncommitted Import
    [Tags]    id:onboarding.import.hd-key-limit    p1    needs-funded    excludefromci
    [Timeout]    12 minutes
    Skip If    not $MNEMONIC_24_KEY_LIMIT    MNEMONIC_24_KEY_LIMIT is not set.
    Import Until Select Addresses    MNEMONIC_24_KEY_LIMIT
    Page Should Contain Element    ${SELECT_ADDRESSES_LIMIT}
    Page Should Contain Element    ${SELECT_ADDRESSES_SCAN_FURTHER}

Scanning Further Clears The Limit Notice
    [Documentation]    One more step past the limit finds nothing new, so the notice goes.
    [Teardown]    Leave Uncommitted Import
    [Tags]    id:onboarding.import.hd-scan-further    p1    needs-funded    excludefromci
    [Timeout]    15 minutes
    Skip If    not $MNEMONIC_24_KEY_LIMIT    MNEMONIC_24_KEY_LIMIT is not set.
    Import Until Select Addresses    MNEMONIC_24_KEY_LIMIT
    Wait Until Page Contains Element    ${SELECT_ADDRESSES_SCAN_FURTHER}    timeout=20s
    Tap    ${SELECT_ADDRESSES_SCAN_FURTHER}
    Wait Until Keyword Succeeds    240s    2s    Select Addresses Should Show No Limit Notice

Account Index Limit Shows The Same Notice
    [Documentation]    Funded at key 0 of accounts 0, 5 ... 45, so the walk reaches its 50 account index limit.
    [Teardown]    Leave Uncommitted Import
    [Tags]    id:onboarding.import.hd-account-limit    p2    needs-funded    excludefromci
    [Timeout]    15 minutes
    Skip If    not $MNEMONIC_24_ACCOUNT_LIMIT    MNEMONIC_24_ACCOUNT_LIMIT is not set.
    Import Until Select Addresses    MNEMONIC_24_ACCOUNT_LIMIT    timeout=420s
    Page Should Contain Element    ${SELECT_ADDRESSES_LIMIT}
    Page Should Contain Element    ${SELECT_ADDRESSES_SCAN_FURTHER}

New Account Is Added To The Existing Wallet
    [Tags]    id:onboarding.add-account.hd    p1    smoke-core
    Start With New Wallet
    Add Multichain Account
    Name Account And Finish    ${SECOND_ACCOUNT_NAME}
    Selected Account Should Be Named    ${SECOND_ACCOUNT_NAME}

Duplicate Account Name Is Refused
    [Documentation]    A new account cannot take a name another account already has.
    [Tags]    id:onboarding.add-account.name-taken    p1
    Start With New Wallet
    Add Multichain Account
    Name Account And Finish    ${SECOND_ACCOUNT_NAME}
    Add Multichain Account
    Account Name Should Be Refused    ${SECOND_ACCOUNT_NAME}
    Account Name Should Be Accepted    ${THIRD_ACCOUNT_NAME}

Duplicate Name Check Ignores Case And Padding
    [Documentation]    A taken name typed in another case with surrounding spaces is refused too.
    [Tags]    id:onboarding.add-account.name-taken-normalised    p2
    Start With New Wallet
    Add Multichain Account
    Name Account And Finish    ${SECOND_ACCOUNT_NAME}
    Add Multichain Account
    Account Name Should Be Refused    ${SPACE}e2e second${SPACE}

Clear Button Empties The Account Name And Blocks Finish
    [Documentation]    The clear icon empties the account name and disables Finish.
    [Tags]    id:onboarding.add-account.name-cleared    p2
    Start With New Wallet
    Add Multichain Account
    Type Account Name    ${SECOND_ACCOUNT_NAME}
    Tap    ${ACCOUNT_NAME_CLEAR_BUTTON}
    Wait Until Page Does Not Contain Element    ${ACCOUNT_NAME_CLEAR_BUTTON}    timeout=10s
    Expect Element    ${ACCOUNT_FINISH_BUTTON}    disabled    timeout=10s    retry_interval=0.5s

Turning A Network Off Leaves It Out Of The New Account
    [Documentation]    Skips on a build where every network of the account is required.
    [Tags]    id:onboarding.add-account.choose-networks    p1
    Start With New Wallet
    Add Multichain Account
    Wait Until Page Contains Element    ${ACCOUNT_NAME_INPUT}    timeout=30s
    ${choosable}=    Is Shown    tid=name_account_edit_networks_button
    Skip If    not ${choosable}    This build offers no choice of networks.
    Dismiss Keyboard
    Wait Until Page Contains Element    tid=name_account_network_ethereum    timeout=10s
    Tap Until    tid=name_account_edit_networks_button    tid=choose_networks_toggle_ethereum
    Wait Until Settled    tid=choose_networks_toggle_ethereum
    Tap    tid=choose_networks_toggle_ethereum
    Close Sheet
    Wait Until Page Does Not Contain Element    tid=name_account_network_ethereum    timeout=10s

Algo25 Account Is Created From Other Options
    [Tags]    id:onboarding.add-account.algo25    p1
    Start With New Wallet
    Open Add Account
    Reveal Other Add Account Options
    Scroll Until Tappable    ${ADD_ACCOUNT_ALGO25_BUTTON}
    Tap    ${ADD_ACCOUNT_ALGO25_BUTTON}
    Name Account And Finish    ${SECOND_ACCOUNT_NAME}
    Selected Account Should Be Named    ${SECOND_ACCOUNT_NAME}

Other Options Reveal Watch And Algo25
    [Tags]    id:onboarding.add-account.other-options    p1
    Start With New Wallet
    Open Add Account
    Page Should Not Contain Element    ${ADD_ACCOUNT_WATCH_BUTTON}
    Reveal Other Add Account Options
    Page Should Contain Element    ${ADD_ACCOUNT_WATCH_BUTTON}
    Scroll Until Present    ${ADD_ACCOUNT_ALGO25_BUTTON}

Closing Add Account Returns Home
    [Tags]    id:onboarding.add-account.close    p2
    Start With New Wallet
    Open Add Account
    Tap    ${ADD_ACCOUNT_CLOSE_BUTTON}
    Wait Until Page Does Not Contain Element    ${ADD_ACCOUNT_IMPORT_BUTTON}    timeout=15s
    Page Should Contain Element    ${ACCOUNT_SELECTION_BUTTON}

Watch Account Is Added From An Address
    [Tags]    id:onboarding.add-account.watch    p1
    Start With New Wallet
    Open Add Account
    Reveal Other Add Account Options
    Scroll Until Tappable    ${ADD_ACCOUNT_WATCH_BUTTON}
    # The option opens at the bottom edge, partly under the system navigation bar that takes the tap.
    Swipe By Percent    50    70    50    40
    Wait Until Settled    ${ADD_ACCOUNT_WATCH_BUTTON}
    Tap    ${ADD_ACCOUNT_WATCH_BUTTON}
    Wait Until Settled    ${WATCH_INFO_CREATE_BUTTON}
    Tap    ${WATCH_INFO_CREATE_BUTTON}
    Wait Until Page Contains Element    ${WATCH_ADDRESS_INPUT}    timeout=15s
    Type Exactly    ${WATCH_ADDRESS_INPUT}    ${WATCH_ADDRESS}
    Dismiss Keyboard
    Expect Element    ${WATCH_SUBMIT_BUTTON}    enabled    timeout=5s    retry_interval=0.5s
    Tap    ${WATCH_SUBMIT_BUTTON}
    Name Account And Finish    ${WATCH_ACCOUNT_NAME}
    Selected Account Should Be Named    ${WATCH_ACCOUNT_NAME}

Node Switches To Testnet And Back To Mainnet
    [Tags]    id:onboarding.settings.node-testnet    p1
    Start With New Wallet
    Open Node Settings From Menu
    Tap    ${NODE_DEV_MODE_SWITCH}
    Wait Until Page Contains Element    ${NODE_TESTNET_RADIO}    timeout=20s
    Tap    ${NODE_TESTNET_RADIO}
    # Mainnet is the non-developer default, so switching developer mode off restores it.
    Tap    ${NODE_DEV_MODE_SWITCH}
    Wait Until Page Does Not Contain Element    ${NODE_TESTNET_RADIO}    timeout=20s
