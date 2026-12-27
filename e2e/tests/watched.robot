*** Settings ***
Documentation       NFTs, history and account info of a watched mainnet address, on Android and iOS from one suite.
Resource            ../resources/watched.resource

Suite Setup         Start Watching Address
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           watched


*** Test Cases ***
History Custom Range Applies And Goes Back
    [Tags]    id:watched.history.custom-range    p1
    Open Watched History
    Open History Filter
    Scroll Until Tappable    tid=history_date_filter_custom_range
    Tap Until    tid=history_date_filter_custom_range    tid=history_custom_range_apply
    Tap Until    tid=history_custom_range_back    tid=history_date_filter_all_time
    Scroll Until Tappable    tid=history_date_filter_custom_range
    Tap Until    tid=history_date_filter_custom_range    tid=history_custom_range_apply
    Tap    tid=history_custom_range_apply
    Wait Until Page Does Not Contain Element    tid=history_custom_range_apply    timeout=10s
    Wait Until Page Contains    ${HISTORY_FILTERED_EMPTY_TEXT}    timeout=60s

Account Info Shows And Copies The Rekeyed Address
    [Tags]    id:watched.info.rekeyed-to    p1
    Open Account Options
    Wait Until Page Contains Element    tid=account_info_rekeyed_to_copy    timeout=20s
    Tap    tid=account_info_rekeyed_to_copy
    Clipboard Should Hold    [A-Z2-7]{58}
    Tap Until    ${ACCOUNT_TYPE_INFO_BUTTON}    ${ACCOUNT_TYPE_INFO_LEARN_MORE}

Watched Account Copies Its Address And Shows Its QR
    [Tags]    id:watched.address.copy-and-qr    p1
    Wait Until Settled    tid=copy_address_button
    Tap    tid=copy_address_button
    Wait Until Page Contains    ${COPIED_TOAST_TEXT}    timeout=5s
    Tap    tid=show_qr_button
    Choose Algorand If Asked    receive    ${RECEIVE_QR_CODE}
    Wait Until Page Contains Element    ${RECEIVE_QR_CODE}    timeout=15s

Account List Sort Reverses The Order
    [Tags]    id:watched.switcher.sort    p1
    Open Account Switcher
    Sort Accounts By    sort_option_alphabeticalAsc
    @{ascending}=    Switcher Addresses
    Sort Accounts By    sort_option_alphabeticalDesc
    @{descending}=    Switcher Addresses
    Should Not Be Equal    ${ascending}    ${descending}
    Should Be Equal    ${{ sorted($ascending) }}    ${{ sorted($descending) }}

Portfolio Chart Opens And Closes
    [Documentation]    A closed chart stays in the element tree, so its toggle's label tells the two apart.
    [Tags]    id:watched.portfolio.chart    p1
    [Teardown]    Restore Closed Chart
    Open Account Switcher
    Close Portfolio Chart
    Tap    tid=portfolio_chart_toggle
    Wait Until Page Contains    Hide Chart    timeout=10s
    Tap    tid=chart_period_one-week
    Tap    tid=portfolio_chart_toggle
    Wait Until Page Contains    Show Chart    timeout=10s

A Payment Opens Its Detail And Its Note
    [Tags]    id:watched.history.detail    p1    smoke-core
    Open Watched History
    Tap Until    ${TX_ROW_ANY}    ${TX_DETAILS_SCREEN}
    Scroll Until Tappable    tid=transaction_detail_note_open
    Tap Until    tid=transaction_detail_note_open    tid=view_text_copy_button
    Tap    tid=view_text_copy_button
    ${note}=    AppiumLibrary.Get Clipboard Text
    Should Not Be Empty    ${note}    msg=The copy action put no note on the clipboard.
    ${base64}=    Evaluate    __import__('base64').b64encode($note.encode()).decode()
    Tap    tid=view_text_format_hex
    Wait Until Page Contains    ${{ $note.encode().hex() }}    timeout=10s
    Tap    tid=view_text_format_base64
    Wait Until Page Contains    ${base64}    timeout=10s
    Tap    tid=view_text_format_text
    Wait Until Page Does Not Contain    ${base64}    timeout=10s

ALGO Detail Shows Its Address And Filters Its History
    [Tags]    id:watched.asset.detail    p1    smoke-core
    Open ALGO Detail
    Tap Until    tid=asset_detail_receive_button    ${RECEIVE_QR_CODE}
    Go Home
    Open ALGO Detail
    Scroll Until Present    ${TX_ROW_ANY}
    Scroll Until Tappable    tid=asset_history_filter_button
    Tap Until    tid=asset_history_filter_button    tid=history_date_filter_today
    Tap Until Gone    tid=history_date_filter_today    tid=history_date_filter_today
    Wait Until Page Does Not Contain Element    ${TX_ROW_ANY}    timeout=30s

NFT Gallery Searches And Switches Layout
    [Tags]    id:watched.nfts.search-and-layout    p1    needs-backend
    [Setup]    Use NFT Address
    [Teardown]    Restore NFT Layout
    Open Watched NFTs
    Type Exactly    tid=nfts_search_input    ${NFT_SEARCH_NO_MATCH}
    Wait Until Page Does Not Contain Element    ${ANY_COLLECTIBLE_ROW}    timeout=15s
    Tap    tid=nfts_search_input_clear
    Wait Until Page Contains Element    ${ANY_COLLECTIBLE_ROW}    timeout=15s
    Dismiss Keyboard
    ${grid}=    Get Element Size    ${ANY_COLLECTIBLE_ROW}
    Tap    tid=nfts_layout_list
    Wait Until Keyword Succeeds    15s    1s    First Collectible Should Be Wider Than    ${grid}[width]
    Tap    tid=nfts_layout_grid

NFT Sort Reverses The Gallery
    [Tags]    id:watched.nfts.sort    p1    needs-backend
    [Setup]    Use NFT Address
    [Teardown]    Restore NFT Sort
    Open Watched NFTs
    Sort NFTs By    nft_sort_title_asc
    ${first}=    First Collectible Id
    Sort NFTs By    nft_sort_title_desc
    Wait Until Keyword Succeeds    15s    1s    First Collectible Should Differ From    ${first}

NFT Detail Copies Its Id And Opens Full Screen
    [Tags]    id:watched.nfts.detail    p1    needs-backend
    [Setup]    Use NFT Address
    Open First Collectible
    Tap Until    tid=media_carousel_full_screen_button    tid=full_screen_media_close
    Tap Until Gone    tid=full_screen_media_close    tid=full_screen_media_close
    Scroll Until Tappable    tid=collectible_asset_id
    Tap    tid=collectible_asset_id
    Scroll Until Tappable    tid=collectible_explorer
    Page Should Contain Element    tid=collectible_creator
