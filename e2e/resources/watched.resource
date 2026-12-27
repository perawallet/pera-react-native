*** Settings ***
Documentation       A watched public mainnet address. Watching holds no key, so nothing here can move funds, and
...                 the address gives real NFTs, history and rekeying that an unfunded wallet never has.
Resource            accounts.resource
Resource            assets.resource
Resource            transactions.resource


*** Variables ***
# Rekeyed, holds only ALGO and has sent nothing since 2023, so its history does not move. No asset row
# means no backend: an asset without details keeps a loading animation up, which slows every lookup.
${WATCHED_ADDRESS}          WKEFO4NFNQL7PAJ4RQNPEGTHKE7GTTSY4B5WGVPF44V7NKU7NYS7D6CH3I
# Holds NFTs and has sent nothing since 2024.
${WATCHED_NFT_ADDRESS}      4ZCVMTFIPWNWDERLRCA7IXQ4XM2WMBGMV4VPLIAEL6SRWN6D6W7TBTYYLU
${COLLECTIBLE_SCREEN}       tid=collectible_detail_screen
${NFT_SEARCH_NO_MATCH}      zzzz-no-such-nft
${ANY_GROUP_ROW}            tid=group_transaction_0


*** Keywords ***
Start Watching Address
    Start Pera With Wallet
    Load Fixture    mainnet
    Go Home
    Select Watch Account    ${WATCHED_ADDRESS}

Use NFT Address
    Skip Unless Backend Keyed
    Go Home
    Select Watch Account    ${WATCHED_NFT_ADDRESS}

Open Watched NFTs
    Wait Until Settled    ${NFTS_TAB}
    Tap    ${NFTS_TAB}
    Wait Until Page Contains Element    ${ANY_COLLECTIBLE_ROW}    timeout=60s
    ...    error=The gallery of ${WATCHED_NFT_ADDRESS} lists no NFT.

Open First Collectible
    Open Watched NFTs
    Tap Until    ${ANY_COLLECTIBLE_ROW}    ${COLLECTIBLE_SCREEN}

First Collectible Id
    ${id}=    Get Test ID    ${ANY_COLLECTIBLE_ROW}
    RETURN    ${id}

Open Manage NFTs
    [Arguments]    ${option}
    Tap Until    tid=nfts_manage_button    tid=${option}
    Wait Until Settled    tid=${option}
    Tap    tid=${option}

Sort NFTs By
    [Arguments]    ${option}
    Open Manage NFTs    manage_nfts_sort
    Wait Until Settled    tid=${option}
    Tap    tid=${option}
    Tap    tid=nft_sort_done_button
    Wait Until Page Does Not Contain Element    tid=nft_sort_done_button    timeout=10s

First Collectible Should Differ From
    [Arguments]    ${id}
    ${now}=    First Collectible Id
    Should Not Be Equal    ${now}    ${id}    msg=The order did not change: ${id} is still first.

Open Watched History
    Open History
    Wait Until Page Contains Element    ${TX_ROW_ANY}    timeout=60s
    ...    error=History of ${WATCHED_ADDRESS} lists no transaction.

Open History Filter
    Wait Until Settled    ${HISTORY_FILTER_BUTTON}
    Tap Until    ${HISTORY_FILTER_BUTTON}    tid=history_date_filter_all_time
    Wait Until Settled    tid=history_date_filter_all_time

First Collectible Should Be Wider Than
    [Arguments]    ${width}
    ${size}=    Get Element Size    ${ANY_COLLECTIBLE_ROW}
    Should Be True    ${size}[width] > ${width} * 1.5    msg=The gallery still shows grid cells ${size}[width] wide.

Restore NFT Sort
    # A teardown runs after a skipped setup too, with no gallery to restore.
    IF    not $BACKEND_KEYED    RETURN
    Capture Failure Screenshot
    Go Home
    Open Watched NFTs
    Sort NFTs By    nft_sort_title_asc

Restore NFT Layout
    # A teardown runs after a skipped setup too, with no gallery to restore.
    IF    not $BACKEND_KEYED    RETURN
    Capture Failure Screenshot
    # A case that passed ended on its own tap of the grid.
    IF    $TEST_STATUS != 'FAIL'    RETURN
    Go Home
    Open Watched NFTs
    Tap    tid=nfts_layout_grid

Close Portfolio Chart
    [Documentation]    With the account switcher open. The chart's state is stored, so it can be found
    ...                either way.
    Wait Until Page Contains Element    tid=portfolio_chart_toggle    timeout=15s
    ${open}=    Run Keyword And Return Status    Page Should Contain Text    Hide Chart
    IF    ${open}    Tap    tid=portfolio_chart_toggle
    Wait Until Page Contains    Show Chart    timeout=10s

Restore Closed Chart
    Capture Failure Screenshot
    # A case that passed ended on its own closing tap.
    IF    $TEST_STATUS != 'FAIL'    RETURN
    Go Home
    Open Account Switcher
    Close Portfolio Chart

Sort Accounts By
    [Arguments]    ${option}
    Tap Until    tid=account_menu_sort_button    tid=${option}
    Tap    tid=${option}
    Tap Until Gone    tid=sort_done_button    tid=sort_done_button
