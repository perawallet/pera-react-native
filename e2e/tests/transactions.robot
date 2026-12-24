*** Settings ***
Documentation       Transactions and notifications on Android and iOS from one suite. Cases tagged
...                 needs-funded run against the funded testnet account and skip without it.
Resource            ../resources/transactions.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Close Funded Suite
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           transactions


*** Test Cases ***
History Shows The Empty State On A New Account
    [Tags]    id:transactions.history.empty    p0    rc    smoke-core
    Open History
    Wait Until Page Contains    ${HISTORY_EMPTY_TEXT}    timeout=45s

Account Tabs Switch Between Overview And History
    [Tags]    id:transactions.tabs.switch    p1
    Open History
    Wait Until Page Contains    ${HISTORY_EMPTY_TEXT}    timeout=45s
    Tap    ${OVERVIEW_TAB}
    Wait Until Element Is Visible    ${MORE_BUTTON}    timeout=15s

History Date Filter Narrows And Resets
    [Tags]    id:transactions.history.date-filter    p1
    Open History
    Wait Until Page Contains    ${HISTORY_EMPTY_TEXT}    timeout=45s
    Filter History By Date    last_week
    Wait Until Page Contains    ${HISTORY_FILTERED_EMPTY_TEXT}    timeout=15s
    Filter History By Date    all_time
    Wait Until Page Contains    ${HISTORY_EMPTY_TEXT}    timeout=15s

NFTs Tab Shows The Empty State On A New Account
    [Tags]    id:transactions.nfts.empty    p1
    Wait Until Settled    ${NFTS_TAB}
    Tap    ${NFTS_TAB}
    Wait Until Page Contains    ${NFTS_EMPTY_TEXT}    timeout=45s

Bell Opens The Notifications Center
    [Tags]    id:transactions.notifications.open    p0    rc    smoke-core
    Open Notifications Center

Notification Center Leads To Its Settings And To Help On The Inbox
    [Tags]    id:transactions.notifications.header    p2
    Open Notifications Center
    Tap Until    tid=messages_settings_button    tid=settings_notifications_networks
    Close Sheet
    Open Inbox
    Tap Until    tid=inbox_info_button    tid=inbox_info_learn_more
    Wait Until Settled    tid=inbox_info_learn_more
    Tap Until    tid=inbox_info_learn_more    tid=webview_close_button

Inbox Shows The Empty State On A New Account
    [Documentation]    Opening Inbox must work on every build. Its empty state requires
    ...                backend device registration, so only a keyed build must wait for it.
    [Tags]    id:transactions.inbox.empty    p1    needs-backend
    Open Notifications Center
    Open Inbox
    Skip Unless Backend Keyed
    Wait Until Page Contains Element    ${INBOX_EMPTY_STATE}    timeout=30s
    Page Should Not Contain Element    ${ASA_INBOX_ITEM}

History Marks A Payment From A Look-Alike Of A Contact
    [Documentation]    The row is planted by a fixture, so its details cannot open: they read the real indexer.
    ...                The badge and its sheet are checked on Android only: on iOS the row is one accessibility
    ...                element that folds the nested badge away, so there the filter alone proves the mark.
    [Tags]    id:transactions.history.look-alike-marked    p1    smoke-money
    [Teardown]    Clear Look-Alike History
    Open Look-Alike History
    Toggle Suspicious History
    Wait Until Page Contains Element    ${SUSPICIOUS_ROW}    timeout=45s
    # An unmarked payment is listed either way; only a marked one leaves with the filter.
    Toggle Suspicious History
    Wait Until Page Does Not Contain Element    ${SUSPICIOUS_ROW}    timeout=15s
    Toggle Suspicious History
    Wait Until Page Contains Element    ${SUSPICIOUS_ROW}    timeout=15s
    IF    '${PLATFORM}' == 'android'
        Wait Until Page Contains Element    ${SUSPICIOUS_ROW_BADGE}    timeout=15s
        Tap    ${SUSPICIOUS_ROW_BADGE}
        Wait Until Page Contains    ${SUSPICIOUS_INFO_TEXT}    timeout=10s
    END

Funded History Lists Real Transactions
    [Tags]    id:transactions.history.rows    p0    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open History
    Wait Until Page Contains Element    ${TX_ROW_ANY}    timeout=45s
    @{rows}=    Get WebElements    ${TX_ROW_ANY}
    ${count}=    Get Length    ${rows}
    Should Be True    ${count} >= 2    Expected at least two history rows, got ${count}.
    Page Should Not Contain Text    ${HISTORY_EMPTY_TEXT}

Transaction Detail Shows Fee And Explorer Link
    [Tags]    id:transactions.detail.open    p0    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Newest Fee Paying Transaction
    # A fee row that renders with the wrong number passes any presence check, so read it.
    # Every Algorand transaction pays at least the 0.001 ALGO minimum.
    Displayed Number Should Be At Least    transaction_detail_fee    ${0.001}
    Scroll Until Present    ${TX_DETAIL_EXPLORER}

Funded Notifications Center Lists Rows
    [Tags]    id:transactions.notifications.rows    p0    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Notifications Center
    Tap    ${NOTIFICATIONS_TAB}
    ${notification}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${NOTIFICATION_ROW_ANY}    timeout=15s
    Tap    ${INBOX_TAB}
    ${inbox}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${ASA_INBOX_ITEM}    timeout=5s
    Skip If    not (${notification} or ${inbox})    No server-sent notifications or inbox items this run.
