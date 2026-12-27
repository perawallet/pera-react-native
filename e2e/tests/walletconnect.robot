*** Settings ***
Documentation       WalletConnect sessions and sign requests from a dApp, on Android and iOS from one
...                 suite. Each case opens its own session, so any case runs alone.
Resource            ../resources/walletconnect.resource

Suite Setup         Start Pera For WalletConnect
Suite Teardown      Close Pera
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           walletconnect    needs-harness    excludefromci


*** Test Cases ***
Approving A Session Connects The dApp
    [Tags]    id:walletconnect.session.approve    p0
    Approve WC Session

Rejecting A Session Leaves The dApp Disconnected
    [Tags]    id:walletconnect.session.reject    p1
    Open WC Approval Sheet
    Tap    ${WC_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${WC_CONNECT_BUTTON}    timeout=15s
    Harness Should Not Be Connected

Rejecting A Sign Request Closes The Sheet
    [Tags]    id:walletconnect.sign.reject    p1    env-limited
    Connect WC Session
    Send WC Request    /sign
    Wait For Sign Sheet    ${SIGNING_REJECT_BUTTON}
    Tap    ${SIGNING_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${SIGNING_REJECT_BUTTON}    timeout=25s

Approving A Sign Request Returns The Signature
    [Tags]    id:walletconnect.sign.approve    p1    env-limited    smoke-money
    Connect WC Session
    Send WC Request    /sign
    Wait For Sign Sheet    ${SIGNING_CONFIRM_SLIDE}
    Slide To Confirm    ${SIGNING_CONFIRM_SLIDE}
    Wait Until Keyword Succeeds    25s    1s    Harness Sign Should Be Approved

Disconnecting A Session Removes It From Settings
    [Tags]    id:walletconnect.sessions.disconnect    p1
    Connect WC Session
    Open WC Sessions From Settings
    ${before}=    WC Session Count
    Tap    ${WC_SESSION_ITEM}
    Wait Until Page Contains Element    ${WC_DETAILS_DELETE_BUTTON}    timeout=15s
    Tap    ${WC_DETAILS_DELETE_BUTTON}
    Wait Until Settled    ${WC_DETAILS_CANCEL_BUTTON}
    Tap    ${WC_DETAILS_CANCEL_BUTTON}
    Wait Until Page Does Not Contain Element    ${WC_DETAILS_CANCEL_BUTTON}    timeout=10s
    Page Should Contain Element    ${WC_DETAILS_DELETE_BUTTON}
    Tap    ${WC_DETAILS_DELETE_BUTTON}
    Wait Until Settled    ${WC_DETAILS_CONFIRM_BUTTON}
    Tap    ${WC_DETAILS_CONFIRM_BUTTON}
    # Details pops back to the list only once the bridge disconnect resolves.
    Wait Until Page Does Not Contain Element    ${WC_DETAILS_DELETE_BUTTON}    timeout=90s
    Wait Until Keyword Succeeds    10s    0.5s    WC Session Count Should Be    ${before - 1}

Clearing All Sessions Empties Settings And Disconnects The dApp
    [Tags]    id:walletconnect.sessions.clear-all    p1
    Connect WC Session
    Open WC Sessions From Settings
    Tap Until    tid=wallet_connect_scan_button    ${SCANNER_CLOSE}
    Tap Until Gone    ${SCANNER_CLOSE}    ${SCANNER_CLOSE}
    Tap Until    ${WC_CLEAR_ALL_BUTTON}    tid=wallet_connect_clear_all_cancel
    ${before}=    WC Session Count
    Tap Until Gone    tid=wallet_connect_clear_all_cancel    tid=wallet_connect_clear_all_cancel
    WC Session Count Should Be    ${before}
    Tap    ${WC_CLEAR_ALL_BUTTON}
    Wait Until Settled    ${WC_DELETE_ALL_CONFIRM}
    Tap    ${WC_DELETE_ALL_CONFIRM}
    WC Sessions Should Be Empty
    Wait Until Keyword Succeeds    20s    1s    Harness Should Not Be Connected

Arbitrary Data Request Opens Its Own Signing Sheet
    [Tags]    id:walletconnect.sign.arbitrary-data    p1    wip
    Connect WC Session
    Send WC Request    /sign-arbitrary
    Wait For Sign Sheet    ${ARBITRARY_CONFIRM_SLIDE}
    Page Should Contain Element    ${ARBITRARY_REJECT_BUTTON}
    Tap    ${ARBITRARY_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${ARBITRARY_CONFIRM_SLIDE}    timeout=25s

Group Sign Request Opens The Signing Review
    [Tags]    id:walletconnect.sign.group    p1    wip
    Connect WC Session
    Send WC Request    /sign-group
    Wait For Sign Sheet    ${SIGNING_REJECT_BUTTON}
    Page Should Contain Element    ${SIGNING_CONFIRM_SLIDE}
    Tap    ${SIGNING_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${SIGNING_REJECT_BUTTON}    timeout=25s

Rejecting An ARC-60 Request Closes The Sheet
    [Tags]    id:walletconnect.sign.arc60-reject    p1    wip
    Connect WC Session
    Send WC ARC-60 Request
    Wait For Sign Sheet    ${ARC60_CONFIRM_SLIDE}
    Page Should Contain Element    ${ARC60_REJECT_BUTTON}
    Tap    ${ARC60_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${ARC60_CONFIRM_SLIDE}    timeout=25s

Approving An ARC-60 Request Returns The Signature
    [Documentation]    Signs authentication data only, so nothing is broadcast.
    [Tags]    id:walletconnect.sign.arc60-approve    p1    wip
    Connect WC Session
    Send WC ARC-60 Request
    Wait For Sign Sheet    ${ARC60_CONFIRM_SLIDE}
    Slide To Confirm    ${ARC60_CONFIRM_SLIDE}
    Wait Until Keyword Succeeds    25s    1s    Harness Sign Should Be Approved

EVM Transfer Review Shows Amount Sender Asset And Fee
    [Documentation]    The approved account must hold ETH on the harness's network, or the review
    ...                has no amount to show. Rejects at the end: confirming would broadcast. Keeps `wip`
    ...                until it imports a funded EVM account, since it uses the suite's fresh wallet.
    [Tags]    id:walletconnect.evm.transfer-review    p1    needs-funded    wip
    Connect WC EVM Session
    Send WC EVM Request    /evm/send-transaction
    Wait For Sign Sheet    ${SIGNING_REJECT_BUTTON}
    Page Should Contain Element    ${REVIEW_FROM}
    Page Should Contain Element    ${ETHEREUM_REVIEW_FEE}
    Wait Until Page Contains Element    ${REVIEW_SEND_ROW}    timeout=30s
    ${sent}=    Text Under    ${REVIEW_SEND_ROW}
    Number In    ${sent}
    Tap    ${SIGNING_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${SIGNING_REJECT_BUTTON}    timeout=25s

EVM Request On Polygon Shows Its Own Network And Coin
    [Documentation]    Polygon rather than Base, whose coin is Ether too and so proves nothing about
    ...                the coin. Asks for a zero-value transfer and rejects it, so it needs no funds: the wallet
    ...                estimates gas before the review opens, and an unfunded account fails that on any amount.
    [Tags]    id:walletconnect.evm.non-ethereum-review    p1
    Connect WC EVM Session    polygon
    Send WC EVM Request    /evm/send-transaction    polygon    value=0
    Wait For Sign Sheet    ${SIGNING_REJECT_BUTTON}
    Review Should Show Network And Coin    Polygon    POL
    Tap    ${SIGNING_REJECT_BUTTON}
    Wait Until Page Does Not Contain Element    ${SIGNING_REJECT_BUTTON}    timeout=25s
