*** Settings ***
Documentation       Ethereum seed import and a Sepolia send. Build and secret requirements: README, "Ethereum".
Library             OperatingSystem
Resource            onboarding.resource
Resource            security.resource
Resource            transactions.resource


*** Variables ***
# Display-only: this phrase holds no funds on any chain. ETHEREUM_VECTOR_ADDRESS is what
# `cast wallet address --mnemonic <phrase> --mnemonic-index 0` prints (m/44'/60'/0'/0/0), so the
# expectation comes from a tool other than the app's own derivation.
${ETHEREUM_VECTOR_MNEMONIC}        neither scout spread wide web reject pulse tent retire repair river visual alien same phrase artwork scout element parade fossil fly staff around click
${ETHEREUM_VECTOR_ADDRESS}         0x03Af7750c3F180Ba5c220da098147902cbF215a6
${ETHEREUM_FUNDED_MNEMONIC}        %{E2E_ETHEREUM_FUNDED_MNEMONIC=}
${ETHER_SEND_AMOUNT}               0.0001

# Hardhat's first development account: a published key that holds no funds on any chain. Typed with
# logging off and never returned from a keyword, so it stays out of the report anyway.
${HARDHAT_DEV_KEY}                 ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
${KEY_ACCOUNT_NAME}                E2E Key Account
${KEY_IMPORT_OPTION}               tid=import_account_options_private_key_button
${KEY_IMPORT_FIELD}                tid=import_private_key_input
${KEY_IMPORT_SUBMIT}               tid=import_private_key_submit_button

${SEPOLIA_RADIO}                   tid=node_settings_ethereum_sepolia_radio
${SEND_CHAIN_ETHEREUM}             tid=send_chain_row_ethereum
${SEND_ETHER_ROW}                  tid=asset-list-item-native
${SEND_SUCCESS}                    tid=send_success
${SEND_AWAITING_TITLE}             Transaction Submitted
${ETHEREUM_TX_ROW_PREFIX}          transaction_row_0x
${HISTORY_FILTER_ETHEREUM}         tid=history_network_filter_ethereum


*** Keywords ***
Import Ethereum Test Vector
    Skip If Ethereum Known Absent
    Set Environment Variable    E2E_ETHEREUM_VECTOR_MNEMONIC    ${ETHEREUM_VECTOR_MNEMONIC}
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    E2E_ETHEREUM_VECTOR_MNEMONIC

Import Funded Ethereum Wallet
    Skip If    not $ETHEREUM_FUNDED_MNEMONIC
    ...    Set E2E_ETHEREUM_FUNDED_MNEMONIC to run the Sepolia send.
    Skip If Ethereum Known Absent
    Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    E2E_ETHEREUM_FUNDED_MNEMONIC

Ethereum Address Of Selected Account
    [Documentation]    The 0x address the account-options sheet shows for Ethereum, enabling the
    ...                chain first (which derives the key in the native keystore) when it is not yet.
    ...                Skips on a build that is not multichain.
    Ensure Account On Ethereum
    # The row prints the address shortened (0x03Af...15a6); its copy action hands over all of it.
    Scroll Until Tappable    ${OPTION_ETHEREUM_COPY}
    Tap    ${OPTION_ETHEREUM_COPY}
    ${text}=    AppiumLibrary.Get Clipboard Text
    ${address}=    Evaluate    (__import__('re').fullmatch(r'0x[0-9a-fA-F]{40}', $text.strip()) or [None])[0]
    Should Not Be Equal    ${address}    ${None}
    ...    msg=The Ethereum copy action put no 0x address on the clipboard: "${text}".
    RETURN    ${address}

Open Ether Amount Entry
    # Home is still laying out after Go Home, and a tap at a moving button misses it.
    Wait Until Settled    ${SEND_BUTTON}
    Tap    ${SEND_BUTTON}
    # With more than one chain enabled, Send asks which chain first.
    Wait Until Keyword Succeeds    30s    1s    Send Should Offer Ether Or Chains
    ${chooser}=    Is Shown    ${SEND_CHAIN_ETHEREUM}
    IF    ${chooser}    Tap    ${SEND_CHAIN_ETHEREUM}
    Wait Until Page Contains Element    ${SEND_ETHER_ROW}    timeout=30s
    Wait Until Settled    ${SEND_ETHER_ROW}
    Tap    ${SEND_ETHER_ROW}
    Acknowledge Send Info

Newest Ethereum Transaction Id
    [Documentation]    The hash of the first EVM row in History: EVM hashes start with 0x and Algorand
    ...                ids never do. The funded wallet holds Sepolia ETH alone, so its EVM rows are
    ...                Ethereum ones, and its funding transaction means no row is History still loading.
    # Android lists only on-screen rows, and the funded wallet's Algorand activity can push every
    # Ethereum row below the fold, so History is narrowed to Ethereum first.
    ${chips}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${HISTORY_FILTER_ETHEREUM}    timeout=15s
    IF    ${chips}    Tap    ${HISTORY_FILTER_ETHEREUM}
    ${rows}=    Rows With Prefix    ${ETHEREUM_TX_ROW_PREFIX}
    Wait Until Page Contains Element    ${rows}    timeout=45s
    ...    error=History lists no Ethereum transaction, though the funded wallet has at least its funding one.
    ${id}=    Get Test ID    ${rows}
    RETURN    ${{ $id.removeprefix('transaction_row_') }}

Send Should Offer Ether Or Chains
    ${chains}=    Is Shown    ${SEND_CHAIN_ETHEREUM}
    ${assets}=    Is Shown    ${SEND_ETHER_ROW}
    Should Be True    ${chains} or ${assets}    Send shows neither the chain list nor the asset list.

New Ethereum Transaction Should Be Listed
    [Documentation]    The send shows in History before the backend indexes it, under whichever notice
    ...                its state has reached by then (Pending, or Confirming once mined); the pending
    ...                state itself is asserted on the success screen.
    [Arguments]    ${previous}
    Pull To Refresh
    ${hash}=    Newest Ethereum Transaction Id
    Should Not Be Equal    ${hash}    ${previous}    msg=No new Ethereum transaction appeared in History.
    RETURN    ${hash}

Ethereum Transaction Outcome
    [Documentation]    Empty once the row has no notice, which is confirmed, or the notice once it reads
    ...                Failed, so a failed send ends a retry loop at once. Fails while Pending or Confirming.
    [Arguments]    ${hash}
    Pull To Refresh
    Page Should Contain Element    tid=transaction_row_${hash}
    ${notice}=    Set Variable    tid=transaction_row_notice_${hash}
    ${noticed}=    Is Shown    ${notice}
    IF    not ${noticed}    RETURN    ${EMPTY}
    ${text}=    Text Under    ${notice}
    Should Contain    ${text}    Failed    msg=Transaction ${hash} is not final yet: "${text}".
    RETURN    ${text}

Leave Sepolia
    Capture Failure Screenshot
    # A build without Ethereum never switched to Sepolia, so there is nothing to leave.
    IF    $ETHEREUM_FUNDED_MNEMONIC and $ETHEREUM_OFFERED is not False
        Set Testnet    ${False}    ${SEPOLIA_RADIO}
    END

Import Private Key Account From Welcome
    [Documentation]    A fresh device to Home holding one account imported from the published test key.
    ...                Skips on a build that offers no private-key import: only a chain with raw keys
    ...                (Ethereum, on a multichain build) lists the option.
    Skip If Ethereum Known Absent
    Start Without Wallet
    Open Import Options From Welcome
    Reveal Other Import Options
    ${offered}=    Run Keyword And Return Status    Scroll Until Present    ${KEY_IMPORT_OPTION}
    Skip If    not ${offered}    This build offers no private-key import: no chain with raw keys.
    Scroll Until Tappable    ${KEY_IMPORT_OPTION}
    Tap    ${KEY_IMPORT_OPTION}
    Wait Until Page Contains Element    ${KEY_IMPORT_FIELD}    timeout=20s
    Type Hardhat Dev Key
    Tap    ${KEY_IMPORT_SUBMIT}
    Name Account And Finish    ${KEY_ACCOUNT_NAME}
    Wait Clear Of Startup Prompts

Type Hardhat Dev Key
    [Documentation]    The field is masked, so its text proves nothing; Submit enabling means a valid key went in.
    ${level}=    Set Log Level    NONE
    TRY
        FOR    ${attempt}    IN RANGE    3
            Type Into Field    ${KEY_IMPORT_FIELD}    ${HARDHAT_DEV_KEY}    pace=${{ ['whole', 'split', 'letters'][$attempt] }}
            Dismiss Keyboard
            ${ready}=    Run Keyword And Return Status
            ...    Expect Element    ${KEY_IMPORT_SUBMIT}    enabled    timeout=3s    retry_interval=0.5s
            IF    ${ready}    RETURN
        END
    FINALLY
        Set Log Level    ${level}
    END
    Fail    The private key never took: Submit stayed disabled.

Start With Key Account Behind A Pin
    Import Private Key Account From Welcome
    Open Security Settings
    Require Regular Pin
    Go Home

Open Private Key Reveal
    [Documentation]    Taps the account option; with a PIN set the app asks for it before anything shows.
    Open Account Option    ${OPTION_VIEW_PRIVATE_KEY}
    Wait Until Page Contains Element    tid=numpad_key_0    timeout=20s
    ...    error=View private key opened no PIN pad although a PIN is set.

Revealed Key Should Be The Test Key
    [Documentation]    Reads the sheet and compares in place, at log level NONE, so neither the key shown
    ...                nor the expected one reaches the report.
    Wait Until Page Contains Element    ${REVEAL_KEY_VALUE}    timeout=20s
    ...    error=The right PIN opened no private key sheet.
    ${level}=    Set Log Level    NONE
    TRY
        ${shown}=    AppiumLibrary.Get Text    ${REVEAL_KEY_VALUE}
        ${same}=    Evaluate    ''.join($shown.split()).lower().removeprefix('0x') == $HARDHAT_DEV_KEY.lower()
    FINALLY
        Set Log Level    ${level}
    END
    Should Be True    ${same}    msg=The sheet shows a key other than the one that was imported.

Leave Key Account Case
    [Documentation]    A PIN left on would lock every later case on its cold start and block the wipe.
    Capture Failure Screenshot
    IF    '${TEST STATUS}' != 'SKIP'    Run Keyword And Warn On Failure    Turn Pin Off
