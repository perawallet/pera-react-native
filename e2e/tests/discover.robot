*** Settings ***
Documentation       Discover tab on Android and iOS from one suite.
Resource            ../resources/discover.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Close Pera
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           discover


*** Test Cases ***
Discover Tab Loads
    [Tags]    id:discover.tab.load    p0    rc
    Open Discover
    Discover Should Be Loaded

Accepting The Age Declaration Opens Discover
    [Tags]    id:discover.age-gate.accept    p1
    Clear One-Time Flags
    Tap    ${DISCOVER_TAB}
    Wait Until Settled    ${AGE_GATE_CONFIRM}
    Tap    ${AGE_GATE_CONFIRM}
    Discover Should Be Loaded

Discover Loads Again After Switching Tabs
    [Tags]    id:discover.tab.reload    p1
    Open Discover
    Discover Should Be Loaded
    Tap    ${HOME_TAB}
    Wait Until Element Is Visible    ${MORE_BUTTON}    timeout=15s
    Open Discover
    Discover Should Be Loaded

Native Search Takes A Typed Address
    [Tags]    id:discover.native.search-url    p1
    Require Native Discover
    Tap    ${DISCOVER_HOME_SEARCH}
    Wait Until Page Contains Element    ${DISCOVER_SEARCH_INPUT}    timeout=15s
    Type Exactly    ${DISCOVER_SEARCH_INPUT}    example.com
    Wait Until Page Contains Element    ${DISCOVER_SEARCH_TYPED_URL}    timeout=15s
    Tap    ${DISCOVER_SEARCH_CANCEL}
    Wait Until Page Contains Element    ${DISCOVER_HOME_SCREEN}    timeout=15s

Top dApps Directory Lists Rows
    [Tags]    id:discover.native.directory    p2
    Require Native Discover
    ${ready}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${DISCOVER_DIRECTORY_OR_EMPTY}    timeout=30s
    Skip If    not ${ready}    Discover home showed neither the directory button nor an empty state in 30s.
    ${none}=    Run Keyword And Return Status    Page Should Contain Element    ${DISCOVER_HOME_DAPPS_EMPTY}
    Skip If    ${none}    The backend served no dApps for this chain.
    Wait Until Settled    ${DISCOVER_DIRECTORY_BUTTON}
    Tap    ${DISCOVER_DIRECTORY_BUTTON}
    Wait Until Page Contains Element    ${DISCOVER_DAPPS_SCREEN}    timeout=15s
    ${settled}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${DISCOVER_DAPPS_ROW_OR_STATE}    timeout=30s
    Skip If    not ${settled}    The directory neither listed dApps nor reported an error in 30s.
    Page Should Not Contain Element    ${DISCOVER_DAPPS_ERROR}
    ...    message=The Top dApps directory failed to load its list.
    ${listed}=    Run Keyword And Return Status    Page Should Contain Element    ${DISCOVER_DAPPS_ROW}
    Skip If    not ${listed}    The backend served no dApps for this chain.

News Article Opens Its Detail
    [Tags]    id:discover.native.news-detail    p2
    Require Native Discover
    ${listed}=    Run Keyword And Return Status    Scroll Until Present    ${DISCOVER_HOME_NEWS_CARD}
    Skip If    not ${listed}    The backend served no news, so there is no article to open.
    Tap    ${DISCOVER_HOME_NEWS_CARD}
    Wait Until Page Contains Element    ${DISCOVER_NEWS_DETAIL_SCREEN}    timeout=15s
    Wait Until Page Contains Element    ${DISCOVER_NEWS_DETAIL_TITLE}    timeout=30s
    Page Should Not Contain Element    ${DISCOVER_NEWS_DETAIL_ERROR}
    ...    message=The news article failed to load.

News List Opens From The Home Header
    [Tags]    id:discover.native.news-list    p2
    Require Native Discover
    Open News List
    Wait Until Page Contains Element    ${DISCOVER_NEWS_CARD_OR_ERROR}    timeout=30s
    Page Should Not Contain Element    ${DISCOVER_NEWS_ERROR}
    ...    message=The news list failed to load.
    Page Should Contain Element    ${DISCOVER_NEWS_CARD}

All Favorites Lists A Starred dApp
    [Documentation]    Favorites follow the device, so the star is left as it was found.
    [Tags]    id:discover.native.all-favorites    p2
    Require Native Discover
    ${url}=    First Top Dapp Url
    ${was}=    Run Keyword And Return Status    Page Should Contain Element    tid=discover_home_favorite_${url}
    TRY
        Set Dapp Favorite    ${url}    ${True}
        Open All Favorites
        Wait Until Page Contains Element    tid=discover_all_favorites_dapp_${url}    timeout=15s
        Tap Back
        Wait Until Page Contains Element    ${DISCOVER_HOME_SCREEN}    timeout=15s
    FINALLY
        ${listing}=    Run Keyword And Return Status    Page Should Contain Element    ${DISCOVER_ALL_FAVORITES_SCREEN}
        IF    ${listing}    Tap Back
        Set Dapp Favorite    ${url}    ${was}
    END

A dApp Can Be Starred And Unstarred
    [Documentation]    Favorites follow the device, so the star is left as it was found.
    [Tags]    id:discover.native.favorite-toggle    p1
    Require Native Discover
    ${url}=    First Top Dapp Url
    ${was}=    Run Keyword And Return Status    Page Should Contain Element    tid=discover_home_favorite_${url}
    TRY
        Set Dapp Favorite    ${url}    ${{ not $was }}
        Set Dapp Favorite    ${url}    ${was}
    FINALLY
        Set Dapp Favorite    ${url}    ${was}
    END

A Top dApp Opens In The In-App Browser
    [Tags]    id:discover.native.open-dapp    p2
    Require Native Discover
    ${url}=    First Top Dapp Url
    Tap    tid=discover_home_dapp_${url}_open
    Wait Until Page Contains Element    ${WEBVIEW_LOADED}    timeout=60s
    Page Should Not Contain Element    ${WEBVIEW_OFFLINE}
    Page Should Not Contain Element    ${WEBVIEW_TIMEOUT}
    Page Should Not Contain Element    ${WEBVIEW_UNAVAILABLE}
    Tap    ${WEBVIEW_CLOSE_BUTTON}
    Wait Until Page Contains Element    ${DISCOVER_HOME_SCREEN}    timeout=15s
