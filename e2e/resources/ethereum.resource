*** Settings ***
Documentation       Ethereum seed import, a Sepolia send and the EVM send review. Build and secret requirements:
...                 README, "Ethereum".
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
${ALGORAND_VECTOR_ADDRESS}         GUJ7EG2REIVWF43FQTOC2DTBJF5ATDJXWE64HKBTXMPXMBIF5BTCFFXFBM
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

# A public 0x address to watch: it needs history on Sepolia, Base Sepolia, Arbitrum Sepolia and Polygon Amoy
# (README, "Ethereum"). Read-only, so the case never holds a key for it.
${EVM_HISTORY_ADDRESS}             %{E2E_EVM_HISTORY_ADDRESS=}
${BASE_SEPOLIA_RADIO}              tid=node_settings_base_sepolia_radio
${ARBITRUM_SEPOLIA_RADIO}          tid=node_settings_arbitrum_sepolia_radio
${POLYGON_AMOY_RADIO}              tid=node_settings_polygon_amoy_radio
${EVM_TX_ROW_ANY}                  xpath=//*[starts-with(@content-desc, 'transaction_row_0x') or starts-with(@resource-id, 'transaction_row_0x') or starts-with(@name,'transaction_row_0x')]
${HISTORY_NETWORK_FAILED}          tid=history_network_failed
${TX_DETAIL_STATUS}                tid=transaction_detail_status

# Speed up and cancel: a pending row opens a sheet, and the pick goes to a signing review of its own.
${FEE_PRESET_TOGGLE}               tid=fee_preset_toggle
${FEE_PRESET_SLOW}                 tid=fee_preset_slow
${REPLACE_SPEED_UP}                tid=replace_transaction_speed_up
${REPLACE_CANCEL}                  tid=replace_transaction_cancel
${REPLACE_NOTICE}                  tid=signing_replaces_notice
${REPLACE_CONFIRM_SLIDE}           tid=signing-confirm-slide

# The review is reached by an EIP-681 link, because Send hides assets the account holds none of. The
# recipient holds no key on the device; lowercase, so the link's checksum validation cannot object.
${REVIEW_RECIPIENT}                tid=send_confirm_recipient
${REVIEW_RECIPIENT_FULL}           tid=send_confirm_recipient_full_address
${EVM_REVIEW_RECIPIENT}            ${{ $ETHEREUM_VECTOR_ADDRESS.lower() }}
${REVIEW_NETWORK}                  tid=send_confirm_network
${REVIEW_TOTAL}                    tid=send_confirm_total
${REVIEW_FEE_ROW}                  tid=transaction_fee_row
${REVIEW_FEE_AMOUNT}               tid=fee_preset_selected_amount
# The fee shows three significant digits and Total all of them, so the two never match to the digit.
${EVM_FEE_TOLERANCE}               0.02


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

Start With Fresh EVM Wallet
    Skip If Ethereum Known Absent
    Start With New Wallet

Open EVM Send Review
    [Documentation]    A zero-value payment link to ${eip155_id} opens Send on the amount step with the
    ...                chain's coin and the recipient already chosen, enabling the chain on the account
    ...                first. A zero amount needs no balance, so an unfunded wallet gets as far as the
    ...                review. Stops there: nothing here touches the confirm slider.
    [Arguments]    ${eip155_id}    ${network}
    Open Deeplink    ethereum:${EVM_REVIEW_RECIPIENT}@${eip155_id}?value=0
    # Deriving the chain's key can ask for the PIN.
    Unlock With Known Pins
    ${opened}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${SEND_NEXT_BUTTON}    timeout=60s
    Should Be True    ${opened}
    ...    The ${network} link did not open Send. The build's CHAINS may lack ${network}, or the app is on a testnet, where a mainnet link is refused.
    Acknowledge Send Info
    # The link's base-unit amount reaches the field once the asset has loaded.
    Wait Until Keyword Succeeds    30s    1s    Expect Element    ${SEND_NEXT_BUTTON}    enabled    timeout=0s
    Tap    ${SEND_NEXT_BUTTON}
    Wait Until Page Contains Element    ${REVIEW_NETWORK}    timeout=60s

Review Fee Text
    ${preset}=    Is Shown    ${REVIEW_FEE_AMOUNT}
    ${text}=    IF    ${preset}    Get Text    ${REVIEW_FEE_AMOUNT}
    ...    ELSE    Text Under    ${REVIEW_FEE_ROW}
    RETURN    ${text}

Fee And Total Should Agree
    [Documentation]    Reads both in one go: the fee quote refreshes while the review is open, and the two
    ...                are only comparable when taken from the same quote, so a refresh between the reads
    ...                fails this and the caller retries.
    [Arguments]    ${symbol}    ${forbidden_symbol}
    ${fee_text}=    Review Fee Text
    ${total_text}=    Text Under    ${REVIEW_TOTAL}
    ${fee}=    Number In    ${fee_text}
    ${total}=    Number In    ${total_text}
    Should Contain    ${fee_text}    ${symbol}    msg=The fee "${fee_text}" is not in ${symbol}.
    Should Contain    ${total_text}    ${symbol}    msg=Total "${total_text}" is not in ${symbol}.
    IF    $forbidden_symbol
        Should Not Contain    ${fee_text}    ${forbidden_symbol}
        Should Not Contain    ${total_text}    ${forbidden_symbol}
    END
    Should Be True    ${fee} > 0    msg=The review shows no fee: "${fee_text}".
    Should Be True    abs(${total} - ${fee}) <= ${EVM_FEE_TOLERANCE} * ${fee}
    ...    msg=Total "${total_text}" does not include the fee "${fee_text}".

EVM Send Review Should Show
    [Documentation]    Reads the review off the screen. The amount is zero, so Total is the fee alone, and a
    ...                review that leaves the fee out of Total shows zero.
    [Arguments]    ${network}    ${symbol}    ${forbidden_symbol}=${EMPTY}
    ${chip}=    Text Under    ${REVIEW_NETWORK}
    Should Be Equal As Strings    ${chip}    ${network}
    ...    msg=The review names the network "${chip}", not ${network}.
    Page Should Contain Text    Send ${symbol} on ${network}
    ${amount_text}=    Get Text    ${SEND_CONFIRM_AMOUNT}
    ${amount}=    Number In    ${amount_text}
    Should Be Equal As Numbers    ${amount}    0    msg=The review shows "${amount_text}" for a zero-value send.
    Wait Until Keyword Succeeds    60s    3s    Fee And Total Should Agree    ${symbol}    ${forbidden_symbol}
    Scroll Until Tappable    ${REVIEW_RECIPIENT}
    Tap    ${REVIEW_RECIPIENT}
    Wait Until Page Contains Element    ${REVIEW_RECIPIENT_FULL}    timeout=10s
    ${recipient}=    Get Text    ${REVIEW_RECIPIENT_FULL}
    Should Be Equal As Strings    ${recipient}    ${EVM_REVIEW_RECIPIENT}    ignore_case=True
    ...    msg=The review sends to ${recipient}, not to the link's ${EVM_REVIEW_RECIPIENT}.

Start Watching EVM History Address
    [Documentation]    A fresh wallet watching ${EVM_HISTORY_ADDRESS} with ${radio}'s testnet on. Watching
    ...                holds no key, so nothing here can move funds. The wallet's own account goes through
    ...                the Ethereum check first, which skips on a build without Ethereum and otherwise
    ...                makes Developer Mode list every EVM testnet radio the build ships.
    [Arguments]    ${radio}
    Skip If    not $EVM_HISTORY_ADDRESS
    ...    Set E2E_EVM_HISTORY_ADDRESS to run the EVM history cases.
    Skip If Ethereum Known Absent
    Start With New Wallet
    Ensure Account On Ethereum
    Go Home
    Set Testnet    ${True}    ${radio}
    Select Watch Account    ${EVM_HISTORY_ADDRESS}

EVM History Should List Rows
    [Documentation]    History narrowed to ${chain_id} lists at least one EVM row, with no "No transactions"
    ...                text and no failed-network notice: the two ways an imported account's history broke.
    ...                The watched address holds on several networks, so the chip must be there to tap.
    [Arguments]    ${chain_id}
    Open History
    ${chip}=    Set Variable    tid=history_network_filter_${chain_id}
    Wait Until Page Contains Element    ${chip}    timeout=30s
    ...    error=History offers no ${chain_id} network chip, so the watched address does not hold there.
    Tap    ${chip}
    Wait Until Page Contains Element    ${EVM_TX_ROW_ANY}    timeout=60s
    ...    error=History lists no ${chain_id} transaction for ${EVM_HISTORY_ADDRESS}.
    Page Should Not Contain Text    ${HISTORY_EMPTY_TEXT}
    Page Should Not Contain Element    ${HISTORY_NETWORK_FAILED}
    ...    History reports that ${chain_id} failed to load.

EVM Transaction Identity Should Show
    [Documentation]    Status, network and hash of the open detail, read before any scrolling: Android drops
    ...                off-screen nodes from the tree. Never a value: the address's history changes.
    [Arguments]    ${hash}    ${network}
    ${status}=    Text Under    ${TX_DETAIL_STATUS}
    Should Match Regexp    ${status}    Completed|Pending|Failed
    ...    msg=The detail shows the status "${status}".
    ${shown}=    Text Under    tid=transaction_detail_network
    Should Contain    ${shown}    ${network}    msg=The detail names the network "${shown}", not ${network}.
    # The detail shortens the hash to its first and last five characters (0x + three, then five).
    ${id}=    Text Under    tid=transaction_detail_id
    Should Contain    ${id}    ${hash}[:5]    ignore_case=${True}
    ...    msg=The detail shows the hash "${id}" for the row ${hash}.
    Should Contain    ${id}    ${hash}[-5:]    ignore_case=${True}
    ...    msg=The detail shows the hash "${id}" for the row ${hash}.

EVM Transaction Fee Should Show
    [Documentation]    ${symbol} is the chain's coin, and ${forbidden_symbol} one it must not show.
    [Arguments]    ${symbol}    ${forbidden_symbol}=${EMPTY}
    ${fee_text}=    Displayed Value    transaction_detail_fee
    ${fee}=    Number In    ${fee_text}
    Should Be True    ${fee} > 0    msg=The detail shows no fee: "${fee_text}".
    Should Contain    ${fee_text}    ${symbol}    msg=The fee "${fee_text}" is not in ${symbol}.
    IF    $forbidden_symbol
        Should Not Contain    ${fee_text}    ${forbidden_symbol}
    END
    Scroll Until Present    ${TX_DETAIL_EXPLORER}

Check Newest EVM Fee Paying Transaction
    [Documentation]    Opens the newest five rows in turn and checks each one's status, network and hash,
    ...                until one shows a fee (a receive has none), then checks that fee and the explorer link.
    [Arguments]    ${network}    ${symbol}    ${forbidden_symbol}=${EMPTY}
    ${rows}=    Rows With Prefix    ${ETHEREUM_TX_ROW_PREFIX}
    FOR    ${index}    IN RANGE    5
        @{found}=    Get WebElements    ${rows}
        ${listed}=    Get Length    ${found}
        IF    ${index} >= ${listed}    BREAK
        ${id}=    Get Test ID    ${found}[${index}]
        ${hash}=    Set Variable    ${{ $id.removeprefix('transaction_row_') }}
        Click Element    ${found}[${index}]
        Wait Until Page Contains Element    ${TX_DETAILS_SCREEN}    timeout=20s
        EVM Transaction Identity Should Show    ${hash}    ${network}
        ${paid}=    Run Keyword And Return Status    Scroll Until Present    ${TX_DETAIL_FEE}
        IF    ${paid}
            EVM Transaction Fee Should Show    ${symbol}    ${forbidden_symbol}
            RETURN
        END
        Tap Back
        Wait Until Page Contains Element    ${EVM_TX_ROW_ANY}    timeout=20s
    END
    Fail    None of the newest transactions shows a fee: the watched address sent none of them.

Open EVM History And Check Detail
    [Documentation]    The body every EVM history case shares, after the wallet is watching.
    [Arguments]    ${chain_id}    ${network}    ${symbol}    ${forbidden_symbol}=${EMPTY}
    EVM History Should List Rows    ${chain_id}
    Check Newest EVM Fee Paying Transaction    ${network}    ${symbol}    ${forbidden_symbol}

Leave EVM Testnet
    Capture Failure Screenshot
    # Developer Mode persists across wallets; a build without Ethereum never switched it on.
    IF    $EVM_HISTORY_ADDRESS and $ETHEREUM_OFFERED is not False
        Set Testnet    ${False}    ${SEPOLIA_RADIO}
    END

Send Ether To Self With Slow Fee
    [Documentation]    Slow is the longest pending window the send review offers; there is no custom fee. Ends on
    ...                the success screen's Done, with the send submitted and probably still unconfirmed.
    [Arguments]    ${address}
    Open Ether Amount Entry
    Enter Amount    ${ETHER_SEND_AMOUNT}
    Open Destination
    Choose Own Address As Recipient    ${address}
    Confirmation Should Show Amount    ${ETHER_SEND_AMOUNT}
    Wait Until Page Contains Element    ${FEE_PRESET_TOGGLE}    timeout=60s
    Tap    ${FEE_PRESET_TOGGLE}
    Wait Until Page Contains Element    ${FEE_PRESET_SLOW}    timeout=10s
    Tap    ${FEE_PRESET_SLOW}
    Slide To Confirm    ${SEND_CONFIRM_SLIDE}
    Wait Until Page Contains Element    ${SEND_SUCCESS}    timeout=60s
    Tap    ${SEND_SUCCESS_DONE}

Pending Ethereum Transaction After
    [Documentation]    The hash of the send made since ${previous}, once History lists it as pending. Skips when
    ...                the send has already confirmed: a testnet block takes 12 seconds, and a row that is no
    ...                longer pending cannot be replaced, which says nothing about speed up or cancel.
    [Arguments]    ${previous}
    ${hash}=    Wait Until Keyword Succeeds    60s    3s    New Ethereum Transaction Should Be Listed    ${previous}
    ${pending}=    Is Shown    tid=transaction_row_pending_${hash}
    Skip If    not ${pending}
    ...    The send confirmed before it could be replaced, so there was nothing to speed up or cancel.
    RETURN    ${hash}

Replace Pending Ethereum Transaction
    [Documentation]    ${kind} is speed-up or cancel. Opens the pending row's sheet, picks the action and slides
    ...                the replacement's review to confirm. The replacement is a second testnet transaction.
    ...                Skips when the send confirmed before the replacement could be signed or submitted.
    [Arguments]    ${hash}    ${kind}
    IF    $kind not in ('speed-up', 'cancel')    Fail    Unknown replacement kind "${kind}".
    ${button}=    Set Variable If    '${kind}' == 'cancel'    ${REPLACE_CANCEL}    ${REPLACE_SPEED_UP}
    ${opened}=    Run Keyword And Return Status    Open Replacement Review    ${hash}    ${button}
    IF    not ${opened}
        Back To History And Skip If Not Pending    ${hash}
        ${opened}=    Run Keyword And Return Status    Open Replacement Review    ${hash}    ${button}
    END
    IF    not ${opened}
        Back To History And Skip If Not Pending    ${hash}
        Fail    The replacement review did not open for ${hash}, though the row is still pending.
    END
    Slide To Confirm    ${REPLACE_CONFIRM_SLIDE}
    # The review closes on success, and is swapped for an error view on failure.
    Wait Until Page Does Not Contain Element    ${REPLACE_CONFIRM_SLIDE}    timeout=60s
    ${lost}=    Run Keyword And Return Status    Page Should Contain Text    nothing was replaced
    Skip If    ${lost}    The send confirmed first, so nothing was replaced.

Open Replacement Review
    [Arguments]    ${hash}    ${button}
    Tap    tid=transaction_row_${hash}
    Wait Until Page Contains Element    ${REPLACE_SPEED_UP}    timeout=20s
    Page Should Contain Element    ${REPLACE_CANCEL}
    Tap    ${button}
    Wait Until Page Contains Element    ${REPLACE_NOTICE}    timeout=60s

Back To History And Skip If Not Pending
    [Documentation]    The row opens the replace sheet only once the replaceability query has resolved, and opens
    ...                the detail screen before that or if replaceability regressed. So leave whichever screen
    ...                the tap led to, refresh History and only then read the badge: on the detail screen it is
    ...                never there, which would skip a real failure.
    [Arguments]    ${hash}
    ${detail}=    Is Shown    tid=transaction_detail_id
    IF    ${detail}    Tap Back
    Open History
    Pull To Refresh
    Skip If Ethereum Row Not Pending    ${hash}

Skip If Ethereum Row Not Pending
    [Arguments]    ${hash}
    ${pending}=    Is Shown    tid=transaction_row_pending_${hash}
    Skip If    not ${pending}    The send confirmed before it could be replaced.

Replaced Ethereum Transaction Should Settle
    [Documentation]    Pulls to refresh until the original row says it was replaced. A row that confirmed with no
    ...                such notice means the replacement never landed, which is a failure: a send that won the
    ...                race makes the signing step report "nothing was replaced", which skips earlier.
    [Arguments]    ${hash}
    Wait Until Keyword Succeeds    4 min    15s    Ethereum Row Should Be Replaced    ${hash}

Ethereum Row Should Be Replaced
    [Arguments]    ${hash}
    Pull To Refresh
    ${notice}=    Set Variable    tid=transaction_row_notice_${hash}
    ${noticed}=    Is Shown    ${notice}
    Should Be True    ${noticed}    Transaction ${hash} shows no notice yet.
    ${text}=    Text Under    ${notice}
    Should Contain    ${text}    Replaced    msg=Transaction ${hash} reads "${text}", not Replaced.

Import Wallet And Replace Sepolia Send
    [Documentation]    The whole flow for one ${kind} (speed-up or cancel): fund-checked import, a Slow self-send,
    ...                the replacement from History, and the original leaving Pending.
    [Arguments]    ${kind}
    Import Funded Ethereum Wallet
    ${address}=    Ethereum Address Of Selected Account
    Set Testnet    ${True}    ${SEPOLIA_RADIO}
    Open History
    ${previous}=    Newest Ethereum Transaction Id
    Go Home
    Send Ether To Self With Slow Fee    ${address}
    Go Home
    Open History
    ${hash}=    Pending Ethereum Transaction After    ${previous}
    Replace Pending Ethereum Transaction    ${hash}    ${kind}
    Go Home
    Open History
    Replaced Ethereum Transaction Should Settle    ${hash}
