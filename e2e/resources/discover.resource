*** Settings ***
Documentation       Discover sits behind the shared age gate. A multichain build (one whose CHAINS lists
...                 more than Algorand) shows the native home (search, Top dApps, News); an Algorand-only
...                 build, the default, keeps the Discover web app. Either counts as loaded, so the cases
...                 hold on both; only the screen's presence is asserted, since its content is live.
Resource            settings.resource


*** Variables ***
# Tabs other than Menu have no testID; both platforms expose the visible label.
${DISCOVER_TAB}             tid=Discover
${HOME_TAB}                 tid=Home
${MORE_BUTTON}              tid=more_button
# The declaration's buttons have no testID (ConfirmActionContent takes no confirmTestID here).
${AGE_GATE_CONFIRM}         xpath=//*[@text='I am 18 or older' or @label='I am 18 or older']
${AGE_GATE_RETRY}           tid=age-gate-retry
${WEBVIEW_OFFLINE}          tid=pw-webview-offline
${WEBVIEW_TIMEOUT}          tid=pw-webview-timeout
${WEBVIEW_UNAVAILABLE}      tid=pw-webview-unavailable
# The web marker appears only after a successful main-frame document load.
${DISCOVER_LOADED}          xpath=//*[@name='discover_home_screen' or @resource-id='discover_home_screen' or @content-desc='discover_home_screen' or @name='pw-webview-loaded' or @resource-id='pw-webview-loaded' or @content-desc='pw-webview-loaded']
${WEBVIEW_LOADED}           tid=pw-webview-loaded
${DISCOVER_HOME_SCREEN}     tid=discover_home_screen
${DISCOVER_HOME_SEARCH}     tid=discover_home_search
${DISCOVER_SEARCH_INPUT}    tid=discover_search_input
${DISCOVER_SEARCH_TYPED_URL}    tid=discover_search_typed_url
${DISCOVER_SEARCH_CANCEL}   tid=discover_search_cancel
${DISCOVER_DIRECTORY_BUTTON}    tid=discover_home_top_dapps_directory
${DISCOVER_HOME_DAPPS_EMPTY}    tid=discover_home_dapps_empty
# Either the home section is ready: the directory button, or the copy shown when the chain lists none.
${DISCOVER_DIRECTORY_OR_EMPTY}    xpath=//*[@resource-id='discover_home_top_dapps_directory' or @name='discover_home_top_dapps_directory' or @content-desc='discover_home_top_dapps_directory' or @resource-id='discover_home_dapps_empty' or @name='discover_home_dapps_empty' or @content-desc='discover_home_dapps_empty']
${DISCOVER_DAPPS_SCREEN}    tid=discover_dapps_screen
${DISCOVER_DAPPS_ERROR}     tid=discover_dapps_error
${DISCOVER_NEWS_DETAIL_SCREEN}    tid=discover_news_detail_screen
${DISCOVER_NEWS_DETAIL_TITLE}    tid=discover_news_detail_title
${DISCOVER_NEWS_DETAIL_ERROR}    tid=discover_news_detail_error
# A top dApp's row container, not its star, open touchable, badge or the preview container sharing the prefix.
${DISCOVER_HOME_DAPP_ROW}   xpath=//*[(starts-with(@resource-id,'discover_home_dapp_') or starts-with(@name,'discover_home_dapp_') or starts-with(@content-desc,'discover_home_dapp_')) and not(contains(@resource-id,'_star') or contains(@name,'_star') or contains(@content-desc,'_star') or contains(@resource-id,'_open') or contains(@name,'_open') or contains(@content-desc,'_open') or contains(@resource-id,'_details') or contains(@name,'_details') or contains(@content-desc,'_details') or contains(@resource-id,'_verified') or contains(@name,'_verified') or contains(@content-desc,'_verified') or contains(@resource-id,'_preview') or contains(@name,'_preview') or contains(@content-desc,'_preview'))]
${DISCOVER_DAPPS_ROW_OR_STATE}    xpath=//*[starts-with(@resource-id,'discover_dapps_row_') or starts-with(@name,'discover_dapps_row_') or starts-with(@content-desc,'discover_dapps_row_') or @resource-id='discover_dapps_error' or @name='discover_dapps_error' or @resource-id='discover_dapps_empty' or @name='discover_dapps_empty']
${DISCOVER_DAPPS_ROW}       xpath=//*[starts-with(@resource-id,'discover_dapps_row_') or starts-with(@name,'discover_dapps_row_') or starts-with(@content-desc,'discover_dapps_row_')]
${DISCOVER_HOME_NEWS_CARD}    xpath=//*[(starts-with(@resource-id,'discover_home_news_') or starts-with(@name,'discover_home_news_') or starts-with(@content-desc,'discover_home_news_')) and not(contains(@resource-id,'_header') or contains(@name,'_header') or contains(@content-desc,'_header'))]
${DISCOVER_HOME_NEWS_HEADER}    tid=discover_home_news_header
${DISCOVER_NEWS_SCREEN}     tid=discover_news_screen
${DISCOVER_NEWS_ERROR}      tid=discover_news_error
${DISCOVER_NEWS_CARD}       xpath=//*[starts-with(@resource-id,'discover_news_card_') or starts-with(@name,'discover_news_card_') or starts-with(@content-desc,'discover_news_card_')]
${DISCOVER_NEWS_CARD_OR_ERROR}    xpath=//*[starts-with(@resource-id,'discover_news_card_') or starts-with(@name,'discover_news_card_') or starts-with(@content-desc,'discover_news_card_') or @resource-id='discover_news_error' or @name='discover_news_error' or @content-desc='discover_news_error']
${DISCOVER_FAVORITES_SEE_ALL}    tid=discover_home_favorites_see_all
${DISCOVER_ALL_FAVORITES_SCREEN}    tid=discover_all_favorites_screen


*** Keywords ***
Open Past Age Gate
    [Documentation]    Taps ${entry} and accepts the age declaration if it shows, until ${destination}
    ...                is up. A late first-run prompt can swallow the first tap, so the entry is
    ...                tapped again while it is still on screen.
    [Arguments]    ${entry}    ${destination}    ${also_dismiss}=${NONE}
    Wait Until Page Contains Element    ${entry}    timeout=30s
    Tap    ${entry}
    FOR    ${i}    IN RANGE    60
        ${there}=    Run Keyword And Return Status    Page Should Contain Element    ${destination}
        IF    ${there}    RETURN
        Tap If Present    ${AGE_GATE_CONFIRM}
        IF    $also_dismiss    Tap If Present    ${also_dismiss}
        IF    ${i} % 10 == 9    Tap If Present    ${entry}
        Sleep    0.5s
    END
    Fail    ${destination} did not appear after opening ${entry}.

Open Discover
    Open Past Age Gate    ${DISCOVER_TAB}    ${DISCOVER_LOADED}

Require Native Discover
    [Documentation]    The native home exists only on a multichain build; an Algorand-only one keeps the
    ...                Discover web app, which the web cases cover.
    Open Discover
    ${native}=    Run Keyword And Return Status    Page Should Contain Element    ${DISCOVER_HOME_SCREEN}
    Skip If    not ${native}    An Algorand-only build keeps the Discover web app, which has no native home.

First Top Dapp Url
    [Documentation]    The url of the first Top dApps row, or a skip when the backend serves none.
    ${shown}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${DISCOVER_HOME_DAPP_ROW}    timeout=30s
    Skip If    not ${shown}    The backend served no Top dApps, so there is no row to use.
    ${row}=    Get WebElement    ${DISCOVER_HOME_DAPP_ROW}
    ${id}=    Get Test ID    ${row}
    RETURN    ${id.removeprefix('discover_home_dapp_')}

Set Dapp Favorite
    [Documentation]    Stars or unstars a Top dApps row, then waits for its tile in the Favorites section
    ...                to match.
    [Arguments]    ${url}    ${on}
    ${now}=    Run Keyword And Return Status    Page Should Contain Element    tid=discover_home_favorite_${url}
    IF    $now != $on    Tap    tid=discover_home_dapp_${url}_star
    IF    ${on}
        Wait Until Page Contains Element    tid=discover_home_favorite_${url}    timeout=15s
    ELSE
        Wait Until Page Does Not Contain Element    tid=discover_home_favorite_${url}    timeout=15s
    END

Open News List
    [Documentation]    Taps the News header on the native home. Skips when the backend served no news,
    ...                since the header is only drawn with at least one item.
    ${listed}=    Run Keyword And Return Status    Scroll Until Present    ${DISCOVER_HOME_NEWS_HEADER}
    Skip If    not ${listed}    The backend served no news, so there is no list to open.
    Tap    ${DISCOVER_HOME_NEWS_HEADER}
    Wait Until Page Contains Element    ${DISCOVER_NEWS_SCREEN}    timeout=15s

Open All Favorites
    [Documentation]    Taps See all in the Favorites section, which is drawn only once there is a favorite.
    Scroll Until Present    ${DISCOVER_FAVORITES_SEE_ALL}
    Tap    ${DISCOVER_FAVORITES_SEE_ALL}
    Wait Until Page Contains Element    ${DISCOVER_ALL_FAVORITES_SCREEN}    timeout=15s

Discover Should Be Loaded
    Wait Until Page Contains Element    ${DISCOVER_LOADED}    timeout=60s
    Page Should Not Contain Element    ${AGE_GATE_RETRY}
    Page Should Not Contain Element    ${WEBVIEW_OFFLINE}
    Page Should Not Contain Element    ${WEBVIEW_TIMEOUT}
    Page Should Not Contain Element    ${WEBVIEW_UNAVAILABLE}

Clear One-Time Flags
    [Documentation]    Developer > Debug Tools > Manage Cache: resets the age declaration and every
    ...                one-time prompt and disclaimer, so a case can see them again.
    Open Settings
    Open From Settings    ${SETTINGS_ITEM_DEVELOPER}    ${DEVELOPER_NODE_ITEM}
    # A back tap while the screen still slides in is dropped.
    Wait Until Settled    ${DEVELOPER_NODE_ITEM}
    ${unlocked}=    Run Keyword And Return Status    Page Should Contain Element    ${DEVELOPER_DEBUG_TOOLS_ITEM}
    IF    not ${unlocked}
        Tap Back
        Unlock Debug Tools
        Open From Settings    ${SETTINGS_ITEM_DEVELOPER}    ${DEVELOPER_DEBUG_TOOLS_ITEM}
    END
    # Each row exists while its screen still slides in, and a tap there is dropped.
    Wait Until Settled    ${DEVELOPER_DEBUG_TOOLS_ITEM}
    Tap    ${DEVELOPER_DEBUG_TOOLS_ITEM}
    Wait Until Settled    ${DEBUG_TOOLS_MANAGE_CACHE}
    Tap    ${DEBUG_TOOLS_MANAGE_CACHE}
    Wait Until Settled    ${MANAGE_CACHE_CLEAR_FLAGS}
    Tap    ${MANAGE_CACHE_CLEAR_FLAGS}
    Go Home
