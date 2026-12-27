*** Settings ***
Library             String
Resource            app.resource
Resource            feature_flags.resource


*** Variables ***
${MENU_SETTINGS_BUTTON}                 tid=menu_settings_button
${SETTINGS_ITEM_SECURITY}               tid=settings_item_security
${SETTINGS_ITEM_NOTIFICATIONS}          tid=settings_item_notifications
${SETTINGS_ITEM_WALLET_CONNECT}         tid=settings_item_walletconnect_sessions
${SETTINGS_ITEM_PASSKEYS}               tid=settings_item_passkeys
${SETTINGS_ITEM_CURRENCY}               tid=settings_item_currency
${SETTINGS_ITEM_ADVANCED}               tid=settings_item_advanced_preferences
${SETTINGS_ITEM_THEME}                  tid=settings_item_theme
${SETTINGS_ITEM_LANGUAGE}               tid=settings_item_language
${LANGUAGE_SYSTEM_RADIO}                tid=settings_language_system_radio
${LANGUAGE_TURKISH_RADIO}               tid=settings_language_tr_radio
# The rows keep their testIDs in every language; the screen's title is what the switch changes.
${LANGUAGE_TITLE_TURKISH}               xpath=//*[@text='Dil' or @label='Dil']
${LANGUAGE_TITLE_ENGLISH}               xpath=//*[@text='Language' or @label='Language']
${SETTINGS_ITEM_RATE_APP}               tid=settings_item_rate_pera_wallet
${SETTINGS_ITEM_TERMS}                  tid=settings_item_terms_and_services
${SETTINGS_ITEM_PRIVACY}                tid=settings_item_privacy_policy
${SETTINGS_ITEM_DEVELOPER}              tid=settings_item_developer_settings
${SETTINGS_REMOVE_ALL_BUTTON}           tid=settings_remove_all_accounts_button
${SETTINGS_DELETE_ALL_CANCEL_BUTTON}    tid=settings_delete_all_cancel_button
# Ids set as a bare testID on a container or Pressable reach Android as resource-id only, never
# content-desc, so accessibility_id cannot see them there.
${SETTINGS_RATINGS_SHEET}               tid=settings_ratings_bottom_sheet
${SETTINGS_NOTIFICATIONS_SCREEN}        tid=settings_notifications_screen
${SETTINGS_PASSKEYS_SCREEN}             tid=settings_passkeys_screen
# A fresh device has no passkey provider (disabled) or a provider with no passkeys (empty).
${SETTINGS_PASSKEYS_FRESH_STATE}        xpath=//*[@resource-id='settings_passkeys_disabled_state' or @name='settings_passkeys_disabled_state' or @resource-id='settings_passkeys_empty_state' or @name='settings_passkeys_empty_state']

${SECURITY_PIN_TOGGLE}                  tid=settings_security_pin_toggle
${SECURITY_REKEY_TOGGLE}                tid=settings_security_rekey_toggle
${SECURITY_ASSET_FREEZE_TOGGLE}         tid=settings_security_asset_freeze_toggle
${PIN_SHEET_CLOSE_BUTTON}               tid=close-button
# The panel header has no testID; its title is the only handle.
${SECURITY_ADVANCED_PANEL_HEADER}       xpath=//*[@text='Advanced Security Settings' or @label='Advanced Security Settings']

${THEME_SYSTEM_RADIO}                   tid=settings_theme_system_radio
${THEME_LIGHT_RADIO}                    tid=settings_theme_light_radio
${THEME_DARK_RADIO}                     tid=settings_theme_dark_radio

${CURRENCY_OVERVIEW_SCREEN}             tid=settings_currency_overview_screen
${CURRENCY_MAIN_ITEM}                   tid=settings_currency_main_item
${CURRENCY_SECONDARY_TOGGLE}            tid=settings_currency_secondary_crypto_toggle
${CURRENCY_CRYPTO_ITEM}                 tid=settings_currency_crypto_item
# Either order of the portfolio's two lines carries one of these ids, and only while a crypto line is on.
${PORTFOLIO_SECONDARY_TOTAL}            xpath=//*[@resource-id='portfolio_total_value_crypto_secondary' or @name='portfolio_total_value_crypto_secondary' or @content-desc='portfolio_total_value_crypto_secondary' or @resource-id='portfolio_total_value_fiat_secondary' or @name='portfolio_total_value_fiat_secondary' or @content-desc='portfolio_total_value_fiat_secondary']
${CURRENCY_SEARCH_INPUT}                tid=settings_currency_search_input
${CURRENCY_ITEM_USD}                    tid=settings_currency_item_usd
${CURRENCY_ITEM_EUR}                    tid=settings_currency_item_eur
${CURRENCY_ITEM_ANY}                    xpath=//*[starts-with(@resource-id,'settings_currency_item_') or starts-with(@name,'settings_currency_item_') or starts-with(@content-desc,'settings_currency_item_')]

${ADVANCED_SCREEN}                      tid=settings_advanced_screen
${ADVANCED_LAUNCH_ITEM}                 tid=settings_advanced_launch_item
${ADVANCED_CONFIRMATION_ITEM}           tid=settings_advanced_confirmation_item
${ADVANCED_HAPTICS_TOGGLE}              tid=settings_advanced_haptics_toggle
${ADVANCED_ANALYTICS_TOGGLE}            tid=settings_advanced_analytics_toggle
${LAUNCH_SCREEN}                        tid=settings_launch_screen
${LAUNCH_LAST_USED_RADIO}               tid=settings_launch_last_used_radio
${LAUNCH_SPECIFIC_RADIO}                tid=settings_launch_specific_radio
${CONFIRMATION_SCREEN}                  tid=settings_confirmation_screen
${CONFIRMATION_SLIDE_RADIO}             tid=settings_confirmation_slide_radio
${CONFIRMATION_TAP_RADIO}               tid=settings_confirmation_tap_radio

${DEVELOPER_NODE_ITEM}                  tid=developer_settings_node_item
${DEVELOPER_DEBUG_TOOLS_ITEM}           tid=developer_settings_debug_tools_item
${NODE_DEVELOPER_MODE_SWITCH}           tid=node_settings_developer_mode_switch
${NODE_SETTINGS_SCREEN}                 tid=node_settings_screen
${NODE_CHAIN_NETWORKS}                  tid=node_settings_chain_networks
# Mainnet has no row: it is the live-mode default, and only the testnet-tier networks are listed.
${NODE_TESTNET_RADIO}                   tid=node_settings_algorand_testnet_radio
${NODE_BETANET_RADIO}                   tid=node_settings_algorand_betanet_radio

${NODE_CUSTOM_RADIO}                    tid=node_settings_algorand_custom_radio
${CUSTOM_NODE_ALGOD_URL}                https://testnet-api.algonode.cloud
${CUSTOM_NODE_URL_ERROR}                Enter a valid http
# The scanner, or the notice it shows instead when the camera is refused.

${WALLET_CONNECT_CONNECT_BUTTON}        tid=wallet_connect_connect_button
${WEBVIEW_CLOSE_BUTTON}                 tid=webview_close_button

${DEBUG_TOOLS_FEATURE_FLAGS_ITEM}       tid=debug_tools_feature_flags_item
# The Debug Tools row to Manage Cache has no testID.
${DEBUG_TOOLS_MANAGE_CACHE}             xpath=//*[@text='Manage Cache' or @label='Manage Cache']
${DEBUG_TOOLS_GALLERY_ITEM}             tid=debug_tools_gallery_item
${MANAGE_CACHE_SCREEN}                  tid=manage_cache_screen
${MANAGE_CACHE_REFRESH}                 tid=manage_cache_refresh_button
${MANAGE_CACHE_RESET_BANNERS}           tid=manage_cache_reset_banners_button
${MANAGE_CACHE_CLEAR_FLAGS}             tid=manage_cache_clear_flags_button
# The toasts carry no testID; matched on settings.developer.*_success_title (English). iOS keeps a
# dismissed toast in the tree off-screen with visible=false.
${CACHE_REFRESHED_TOAST}                xpath=//*[(@text='Cache refreshed' or starts-with(@label,'Cache refreshed')) and not(@visible='false')]
${BANNERS_RESET_TOAST}                  xpath=//*[(@text='Banners reset' or starts-with(@label,'Banners reset')) and not(@visible='false')]
${CLOUD_BACKUP_FLAG}                    enable_cloud_backup
${FLAG_EXPAND_CLOUD_BACKUP}             tid=feature_flag_expand_${CLOUD_BACKUP_FLAG}
${FLAG_OVERRIDE_CLOUD_BACKUP}           tid=feature_flag_override_${CLOUD_BACKUP_FLAG}


*** Keywords ***
Scroll To
    [Documentation]    Brings an element on screen in one driver call.
    [Arguments]    ${locator}
    ${id}=    Bare Test Id    ${locator}
    Scroll Into View    ${id}

Is Visible
    [Documentation]    Instant probe: one check, no retry.
    [Arguments]    ${locator}
    ${visible}=    Run Keyword And Return Status
    ...    Expect Element    ${locator}    visible    timeout=1ms    retry_interval=0s    loglevel=NONE
    RETURN    ${visible}

Open From Settings
    [Arguments]    ${item}    ${anchor}
    Scroll To    ${item}
    # The list draws under Android's navigation bar, and Scroll To stops once a row is in the tree:
    # a tap at a row's centre there presses Home instead.
    Scroll Until Tappable    ${item}
    Tap    ${item}
    Wait Until Page Contains Element    ${anchor}    timeout=15s

Flip Switch And Back
    [Documentation]    Proves the switch changes state both ways and leaves it as it was found.
    [Arguments]    ${locator}
    ${was_on}=    Switch Is On    ${locator}
    TRY
        Tap    ${locator}
        Switch Should Be    ${locator}    ${{ not $was_on }}
    FINALLY
        ${now}=    Switch Is On    ${locator}
        IF    $now != $was_on    Tap    ${locator}
        Switch Should Be    ${locator}    ${was_on}
    END

Open Security Settings
    Open From Settings    ${SETTINGS_ITEM_SECURITY}    ${SECURITY_PIN_TOGGLE}

Expand Advanced Security
    [Documentation]    The panel starts expanded whenever any advanced option is on, and a header
    ...                tap toggles it, so tap only when the toggles are hidden. Collapsed toggles
    ...                stay mounted at zero height, which is why this checks visibility.
    Wait Until Page Contains Element    ${SECURITY_ADVANCED_PANEL_HEADER}    timeout=15s
    ${open}=    Is Visible    ${SECURITY_REKEY_TOGGLE}
    IF    not ${open}    Tap    ${SECURITY_ADVANCED_PANEL_HEADER}
    Scroll To    ${SECURITY_ASSET_FREEZE_TOGGLE}

Open Theme Settings
    Open From Settings    ${SETTINGS_ITEM_THEME}    ${THEME_SYSTEM_RADIO}

Current Theme
    FOR    ${theme}    IN    system    light    dark
        ${selected}=    Switch Is On    tid=settings_theme_${theme}_radio
        IF    ${selected}    RETURN    ${theme}
    END
    Fail    No theme radio is selected.

Open Currency Overview
    Open From Settings    ${SETTINGS_ITEM_CURRENCY}    ${CURRENCY_OVERVIEW_SCREEN}

Open Currency Settings
    [Documentation]    Reaching the screen is the app's part; filling it is the backend's.
    ...                A currency list that never answers is an environment gap, so the cases that
    ...                need a currency to pick skip rather than report an app regression - the same
    ...                line the staking list already draws. The screen itself is still asserted, so
    ...                a broken navigation still fails.
    Open Currency Overview
    Tap    ${CURRENCY_MAIN_ITEM}
    Wait Until Page Contains Element    ${CURRENCY_SEARCH_INPUT}    timeout=15s
    ${loaded}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${CURRENCY_ITEM_ANY}    timeout=30s
    IF    not ${loaded}    Capture Page Screenshot
    Skip If    not ${loaded}
    ...    Currency list did not load in 30s: the Pera backend's /v1/currencies/ did not answer (network or backend), so there is nothing to pick.

Set Secondary Crypto
    [Arguments]    ${on}
    ${now}=    Switch Is On    ${CURRENCY_SECONDARY_TOGGLE}
    IF    $now != $on    Tap    ${CURRENCY_SECONDARY_TOGGLE}
    Switch Should Be    ${CURRENCY_SECONDARY_TOGGLE}    ${on}

Current Secondary Crypto
    [Documentation]    The option the open picker has selected. ALGO is the default.
    ${eth}=    Switch Is On    tid=secondary_crypto_option_eth
    RETURN    ${{ 'eth' if $eth else 'algo' }}

Open Advanced Preferences
    Open From Settings    ${SETTINGS_ITEM_ADVANCED}    ${ADVANCED_SCREEN}

Current Confirmation Action
    FOR    ${action}    IN    slide    tap
        ${selected}=    Switch Is On    tid=settings_confirmation_${action}_radio
        IF    ${selected}    RETURN    ${action}
    END
    Fail    No confirmation action radio is selected.

Choose Confirmation Action
    [Arguments]    ${action}
    Tap    tid=settings_confirmation_${action}_radio
    Switch Should Be    tid=settings_confirmation_${action}_radio    ${True}

Search Currency
    [Arguments]    ${term}
    Tap    ${CURRENCY_SEARCH_INPUT}
    Clear Text    ${CURRENCY_SEARCH_INPUT}
    Type Exactly    ${CURRENCY_SEARCH_INPUT}    ${term}
    # With the keyboard up, the first tap on a result only dismisses the keyboard.
    Dismiss Keyboard

Select Currency
    [Arguments]    ${code}
    Search Currency    ${code}
    Tap    tid=settings_currency_item_${{ $code.lower() }}
    Main Currency Should Be    ${code}

Main Currency Should Be
    [Documentation]    The screen's description names the saved preferred currency.
    [Arguments]    ${code}
    Wait Until Page Contains Element
    ...    xpath=//*[contains(@text,'asset values in ${code}') or contains(@label,'asset values in ${code}')]
    ...    timeout=10s

Open Developer Settings
    Open From Settings    ${SETTINGS_ITEM_DEVELOPER}    ${DEVELOPER_NODE_ITEM}

Should Not Be Visible
    [Arguments]    ${locator}
    ${visible}=    Is Visible    ${locator}
    Should Not Be True    ${visible}

Open Debug Tools
    [Documentation]    Settings > Developer > Debug Tools, from the Settings list. Unlocks Debug Tools
    ...                first, which a build keeps hidden until the version row is tapped ten times.
    Unlock Debug Tools
    Open From Settings    ${SETTINGS_ITEM_DEVELOPER}    ${DEVELOPER_DEBUG_TOOLS_ITEM}
    Tap    ${DEVELOPER_DEBUG_TOOLS_ITEM}
    Wait Until Page Contains Element    ${DEBUG_TOOLS_FEATURE_FLAGS_ITEM}    timeout=15s
    # A late Debug tools enabled toast sits over this top row and takes the tap.
    Wait Until Page Does Not Contain Element    ${DEBUG_TOOLS_ENABLED_TOAST}    timeout=10s

Open Feature Flags
    Open Debug Tools
    Tap    ${DEBUG_TOOLS_FEATURE_FLAGS_ITEM}
    Scroll To    ${FLAG_EXPAND_CLOUD_BACKUP}

Open Manage Cache
    Open Debug Tools
    Wait Until Settled    ${DEBUG_TOOLS_MANAGE_CACHE}
    Tap    ${DEBUG_TOOLS_MANAGE_CACHE}
    Wait Until Page Contains Element    ${MANAGE_CACHE_SCREEN}    timeout=15s

Set Cloud Backup Flag Expanded
    [Documentation]    Expanding a flag creates its override (off); collapsing removes it.
    [Arguments]    ${expanded}
    ${now}=    Run Keyword And Return Status    Page Should Contain Element    ${FLAG_OVERRIDE_CLOUD_BACKUP}
    IF    $now != $expanded    Tap    ${FLAG_EXPAND_CLOUD_BACKUP}
    IF    ${expanded}
        Wait Until Page Contains Element    ${FLAG_OVERRIDE_CLOUD_BACKUP}    timeout=10s
    ELSE
        Wait Until Page Does Not Contain Element    ${FLAG_OVERRIDE_CLOUD_BACKUP}    timeout=10s
    END
    RETURN    ${now}

Restore Cloud Backup Override
    [Arguments]    ${expanded}    ${on}
    Set Cloud Backup Flag Expanded    ${expanded}
    IF    ${expanded}
        ${now}=    Switch Is On    ${FLAG_OVERRIDE_CLOUD_BACKUP}
        IF    $now != $on    Tap    ${FLAG_OVERRIDE_CLOUD_BACKUP}
        Switch Should Be    ${FLAG_OVERRIDE_CLOUD_BACKUP}    ${on}
    END

Tap Backdrop Above
    [Documentation]    Closes a short sheet by tapping the dimmed backdrop halfway above it. Hardware
    ...                back is blocked while a sheet is open, and a swipe on the backdrop is no tap.
    [Arguments]    ${sheet}
    ${location}=    Get Element Location    ${sheet}
    ${width}=    Get Window Width
    VAR    @{point}    ${{ int($width / 2) }}    ${{ int($location['y'] / 2) }}
    # The backdrop's tap recognizer rejects the default press, which is held too long to be a tap.
    AppiumLibrary.Tap    ${point}    duration=50ms

Theme Should Be Selected
    [Documentation]    iOS has no radio trait: it reads 'radio button, checked' where a switch reads 1.
    ...                Switch Should Be matches both.
    [Arguments]    ${theme}
    Switch Should Be    settings_theme_${theme}_radio    ${True}

Open Custom Node Form
    Open Developer Settings
    Tap Until    ${DEVELOPER_NODE_ITEM}    ${NODE_DEVELOPER_MODE_SWITCH}
    ${was_on}=    Switch Is On    ${NODE_DEVELOPER_MODE_SWITCH}
    IF    not ${was_on}    Tap    ${NODE_DEVELOPER_MODE_SWITCH}
    # Scrolling before the network rows have rendered goes straight past this one.
    Wait Until Page Contains Element    ${NODE_CUSTOM_RADIO}    timeout=10s
    Scroll Until Tappable    ${NODE_CUSTOM_RADIO}
    Tap Until    ${NODE_CUSTOM_RADIO}    tid=custom_network_algod_url_input

Leave Node Settings
    [Documentation]    The mainnet fixture turns developer mode off again.
    Capture Failure Screenshot
    Load Fixture    mainnet
