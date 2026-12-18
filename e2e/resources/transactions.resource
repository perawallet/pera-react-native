*** Settings ***
Documentation       Account Overview / NFTs / History tabs, the notifications center, and on the funded
...                 testnet account real history rows and transaction detail.
Resource            send_receive.resource
Resource            contacts.resource


*** Variables ***
${OVERVIEW_TAB}             tid=tab_overview
${NFTS_TAB}                 tid=tab_nfts
${HISTORY_TAB}              tid=tab_history
${HISTORY_EMPTY_TEXT}       No transactions yet
# The copy alone tells a filter with no matches from an account with no history.
${HISTORY_FILTERED_EMPTY_TEXT}    No matching transactions
${HISTORY_FILTER_BUTTON}    tid=account_history_filter_button
${NFTS_EMPTY_TEXT}          Welcome to your NFT Gallery
${NOTIFICATIONS_ICON}       tid=notifications_icon
${INBOX_TAB}                tid=tab_inbox
${INBOX_SCREEN}             tid=inbox_screen
${NOTIFICATIONS_TAB}        tid=tab_notifications
${TX_ROW_ANY}               xpath=//*[starts-with(@content-desc, 'transaction_row_') or starts-with(@resource-id, 'transaction_row_') or starts-with(@name,'transaction_row_')]
${NOTIFICATION_ROW_ANY}     xpath=//*[starts-with(@content-desc, 'notification_row_') or starts-with(@resource-id, 'notification_row_') or starts-with(@name,'notification_row_')]
${ASA_INBOX_ITEM}           tid=account_assets_inbox_item
${INBOX_EMPTY_STATE}        tid=inbox_empty_state
${BACKEND_KEYED}            %{PERA_E2E_BACKEND_KEYED=}
# Bare container testIDs: resource-id on Android, name on iOS.
${TX_DETAILS_SCREEN}        tid=transaction_details_screen
${TX_DETAIL_FEE}            tid=transaction_detail_fee
${TX_DETAIL_EXPLORER}       tid=transaction_detail_explorer
${HISTORY_SHOW_SUSPICIOUS}    tid=history_filter_show_suspicious
${SUSPICIOUS_ROW}           tid=transaction_row_${FIXTURE_LOOK_ALIKE_TX_ID}
${SUSPICIOUS_ROW_BADGE}     tid=transaction_row_suspicious_${FIXTURE_LOOK_ALIKE_TX_ID}
${SUSPICIOUS_INFO_TEXT}     Suspected address poisoning


*** Keywords ***
Open History
    Wait Until Settled    ${HISTORY_TAB}
    Tap    ${HISTORY_TAB}

Filter History By Date
    [Documentation]    ${range} is a TransactionFilter value: all_time, today, yesterday, last_week,
    ...                last_month. The sheet closes on a pick.
    [Arguments]    ${range}
    Wait Until Settled    ${HISTORY_FILTER_BUTTON}
    Tap    ${HISTORY_FILTER_BUTTON}
    Wait Until Settled    tid=history_date_filter_${range}
    Tap    tid=history_date_filter_${range}
    Wait Until Page Does Not Contain Element    tid=history_date_filter_${range}    timeout=10s

Open Notifications Center
    Wait Until Settled    ${NOTIFICATIONS_ICON}
    Tap    ${NOTIFICATIONS_ICON}
    Wait Until Page Contains Element    ${INBOX_TAB}    timeout=20s
    Page Should Contain Element    ${NOTIFICATIONS_TAB}

Open Inbox
    Wait Until Settled    ${INBOX_TAB}
    Tap    ${INBOX_TAB}
    Wait Until Element Is Visible    ${INBOX_SCREEN}    timeout=15s

Open First Transaction
    Open History
    Wait Until Page Contains Element    ${TX_ROW_ANY}    timeout=45s
    Tap    ${TX_ROW_ANY}
    Wait Until Page Contains Element    ${TX_DETAILS_SCREEN}    timeout=20s

Pull To Refresh
    Swipe By Percent    50    40    50    85    duration=500ms

Newest Transaction Id
    [Documentation]    The id of the first History row. The funded wallet always has its funding
    ...                transaction, so no row at all is a failure and cannot pass as "nothing new".
    Open History
    Wait Until Page Contains Element    ${TX_ROW_ANY}    timeout=45s
    ...    error=History lists no transaction, though the funded wallet has at least its funding one.
    ${id}=    Get Test ID    xpath=(${TX_ROW_ANY.removeprefix('xpath=')})[1]
    RETURN    ${{ $id.removeprefix('transaction_row_') }}

New Transaction Should Be Listed
    [Documentation]    Passes once the newest History row differs from the one recorded before the send.
    [Arguments]    ${previous}
    Pull To Refresh
    ${id}=    Newest Transaction Id
    Should Not Be Equal    ${id}    ${previous}    msg=No new transaction appeared in History.
    RETURN    ${id}

Open Newest Fee Paying Transaction
    [Documentation]    A receive shows no fee row: the sender paid it. The funded account also receives
    ...                top-ups and fixtures, so its newest row is not always one it sent.
    Open History
    Wait Until Page Contains Element    ${TX_ROW_ANY}    timeout=45s
    FOR    ${index}    IN RANGE    1    6
        Tap    xpath=(${TX_ROW_ANY.removeprefix('xpath=')})[${index}]
        Wait Until Page Contains Element    ${TX_DETAILS_SCREEN}    timeout=20s
        ${paid}=    Run Keyword And Return Status    Scroll Until Present    ${TX_DETAIL_FEE}
        IF    ${paid}    RETURN
        Tap Back
        Wait Until Page Contains Element    ${TX_ROW_ANY}    timeout=20s
    END
    Fail    None of the five newest transactions shows a fee: the funded account sent none of them.

Show Suspicious History
    [Documentation]    History leaves suspicious rows out until the filter sheet's switch is on; the sheet closes on the toggle.
    Wait Until Settled    ${HISTORY_FILTER_BUTTON}
    Tap    ${HISTORY_FILTER_BUTTON}
    Wait Until Settled    ${HISTORY_SHOW_SUSPICIOUS}
    Tap    ${HISTORY_SHOW_SUSPICIOUS}
    Wait Until Page Does Not Contain Element    ${HISTORY_SHOW_SUSPICIOUS}    timeout=10s

Open Look-Alike History
    [Documentation]    History of the suite wallet with a worthless payment from a look-alike of the fixture
    ...                contact. The row is hidden until the suspicious filter is on.
    Load Fixture    history-look-alike
    # On iOS the reset leaves the account drawer open over Home, like Go Home's; tapping its sliver closes it.
    Tap If Present    ${ACCOUNT_DRAWER_SLIVER}
    Open History
    Wait Until Settled    ${HISTORY_FILTER_BUTTON}

Clear Look-Alike History
    Capture Failure Screenshot
    Load Fixture    history-clear
