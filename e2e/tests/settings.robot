*** Settings ***
Documentation       Settings and on-device feature-flag overrides on Android and iOS from one suite.
...                 Every case starts on a fresh Settings list and puts back any preference it changes.
Resource            ../resources/settings.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Close Pera
Test Setup          Open Settings
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           settings


*** Test Cases ***
Settings Lists Its Sections
    [Tags]    id:settings.list.sections    p0    rc    smoke-core
    Page Should Contain Element    ${SETTINGS_ITEM_SECURITY}
    Page Should Contain Element    ${SETTINGS_ITEM_NOTIFICATIONS}
    Page Should Contain Element    ${SETTINGS_ITEM_THEME}

Closing PIN Setup Leaves PIN Unchanged
    [Tags]    id:settings.security.pin-setup-dismiss    p1
    Open Security Settings
    ${was_on}=    Switch Is On    ${SECURITY_PIN_TOGGLE}
    Tap    ${SECURITY_PIN_TOGGLE}
    # The PIN sheet disables pan-to-close; its close button is the only way out.
    Wait Until Settled    ${PIN_SHEET_CLOSE_BUTTON}
    Tap    ${PIN_SHEET_CLOSE_BUTTON}
    Wait Until Page Does Not Contain Element    ${PIN_SHEET_CLOSE_BUTTON}    timeout=10s
    Switch Should Be    ${SECURITY_PIN_TOGGLE}    ${was_on}

Rekey Support Toggles On And Off
    [Tags]    id:settings.security.rekey-toggle    p1
    Open Security Settings
    Expand Advanced Security
    Flip Switch And Back    ${SECURITY_REKEY_TOGGLE}

Asset Freeze Support Toggles On And Off
    [Tags]    id:settings.security.asset-freeze-toggle    p1
    Open Security Settings
    Expand Advanced Security
    Flip Switch And Back    ${SECURITY_ASSET_FREEZE_TOGGLE}

Theme Can Be Switched
    [Tags]    id:settings.theme.switch    p1
    Open Theme Settings
    ${original}=    Current Theme
    TRY
        FOR    ${theme}    IN    light    dark    system
            Tap    tid=settings_theme_${theme}_radio
            Theme Should Be Selected    ${theme}
        END
    FINALLY
        Tap    tid=settings_theme_${original}_radio
        Theme Should Be Selected    ${original}
    END

Language Can Be Switched And Back
    [Documentation]    Switches to Turkish and back to following the device, which the suite runs in
    ...                English. A device set to another language skips rather than leave it changed.
    [Tags]    id:settings.language.switch    p1
    ${language_offered}=    Run Keyword And Return Status    Scroll To    ${SETTINGS_ITEM_LANGUAGE}
    IF    not ${language_offered}
        Turn On Feature Flag    enable_language_selection
        Set Feature Flag Text    active_locales    tr
        Open Settings
        ${language_offered}=    Run Keyword And Return Status    Scroll To    ${SETTINGS_ITEM_LANGUAGE}
    END
    Should Be True    ${language_offered}
    ...    The Language row is missing with enable_language_selection overridden on.
    Open From Settings    ${SETTINGS_ITEM_LANGUAGE}    ${LANGUAGE_SYSTEM_RADIO}
    ${follows_device}=    Switch Is On    ${LANGUAGE_SYSTEM_RADIO}
    Skip If    not ${follows_device}    The app is set to a chosen language, which this case would have to undo.
    # Remote config decides which languages are offered.
    ${offered}=    Run Keyword And Return Status    Scroll Until Present    ${LANGUAGE_TURKISH_RADIO}
    Skip If    not ${offered}    Turkish is not among the languages remote config offers on this build.
    TRY
        Tap    ${LANGUAGE_TURKISH_RADIO}
        Switch Should Be    ${LANGUAGE_TURKISH_RADIO}    ${True}
        Wait Until Page Contains Element    ${LANGUAGE_TITLE_TURKISH}    timeout=10s
    FINALLY
        Tap    ${LANGUAGE_SYSTEM_RADIO}
        Switch Should Be    ${LANGUAGE_SYSTEM_RADIO}    ${True}
    END
    Wait Until Page Contains Element    ${LANGUAGE_TITLE_ENGLISH}    timeout=10s

Notifications Settings Open
    [Tags]    id:settings.notifications.open    p1
    Open From Settings    ${SETTINGS_ITEM_NOTIFICATIONS}    ${SETTINGS_NOTIFICATIONS_SCREEN}

Passkeys Settings Show The Fresh Device State
    [Tags]    id:settings.passkeys.state    p1
    Open From Settings    ${SETTINGS_ITEM_PASSKEYS}    ${SETTINGS_PASSKEYS_SCREEN}
    Wait Until Page Contains Element    ${SETTINGS_PASSKEYS_FRESH_STATE}    timeout=15s

WalletConnect Settings Show The Empty State
    [Tags]    id:settings.walletconnect.empty    p2
    Open From Settings    ${SETTINGS_ITEM_WALLET_CONNECT}    ${WALLET_CONNECT_CONNECT_BUTTON}

Developer Mode Lists The Test Networks
    [Tags]    id:settings.developer.node-networks    p1
    Open Developer Settings
    Tap    ${DEVELOPER_NODE_ITEM}
    Wait Until Page Contains Element    ${NODE_SETTINGS_SCREEN}    timeout=15s
    Wait Until Page Contains Element    ${NODE_DEVELOPER_MODE_SWITCH}    timeout=15s
    ${was_on}=    Switch Is On    ${NODE_DEVELOPER_MODE_SWITCH}
    TRY
        IF    not ${was_on}    Tap    ${NODE_DEVELOPER_MODE_SWITCH}
        Wait Until Page Contains Element    ${NODE_TESTNET_RADIO}    timeout=15s
        Page Should Contain Element    ${NODE_BETANET_RADIO}
    FINALLY
        IF    not ${was_on}
            ${now}=    Switch Is On    ${NODE_DEVELOPER_MODE_SWITCH}
            IF    ${now}    Tap    ${NODE_DEVELOPER_MODE_SWITCH}
            Wait Until Page Does Not Contain Element    ${NODE_CHAIN_NETWORKS}    timeout=10s
        END
    END

Custom Node Reads Its Genesis And Refuses A Blank Form
    [Documentation]    The form is filled and then dropped without a valid save, so the wallet never leaves
    ...                its own node.
    [Tags]    id:settings.developer.custom-node    p2
    [Teardown]    Leave Node Settings
    Open Custom Node Form
    Tap    tid=custom_network_reset_button
    Scroll Until Tappable    tid=custom_network_save_button
    Tap    tid=custom_network_save_button
    Wait Until Page Contains    ${CUSTOM_NODE_URL_ERROR}    timeout=10s
    Type Exactly    tid=custom_network_algod_url_input    ${CUSTOM_NODE_ALGOD_URL}
    Type Exactly    tid=custom_network_algod_token_input    e2e-token
    Dismiss Keyboard
    Tap    tid=custom_network_fetch_button
    Scroll Until Present    tid=custom_network_genesis_id_input
    Wait Until Keyword Succeeds    30s    1s    Element Text Should Be    tid=custom_network_genesis_id_input
    ...    testnet-v1.0
    Type Exactly    tid=custom_network_indexer_url_input    not-a-url
    Type Exactly    tid=custom_network_indexer_token_input    e2e-token
    Type Exactly    tid=custom_network_genesis_hash_input    e2e-hash
    Dismiss Keyboard
    Tap    tid=custom_network_save_button
    Wait Until Page Contains    ${CUSTOM_NODE_URL_ERROR}    timeout=10s

Launch Account Choice Is Kept
    [Tags]    id:settings.launch.choice    p2
    Open Advanced Preferences
    Tap Until    ${ADVANCED_LAUNCH_ITEM}    ${LAUNCH_SCREEN}
    TRY
        # Last used is the default, so only the other choice shows that a choice is stored.
        Tap    ${LAUNCH_SPECIFIC_RADIO}
        Switch Should Be    ${LAUNCH_SPECIFIC_RADIO}    ${True}
        Tap Back
        Tap Until    ${ADVANCED_LAUNCH_ITEM}    ${LAUNCH_SCREEN}
        Switch Should Be    ${LAUNCH_SPECIFIC_RADIO}    ${True}
    FINALLY
        # Reopened from Settings: the case may have stopped on any screen.
        Open Settings
        Open Advanced Preferences
        Tap Until    ${ADVANCED_LAUNCH_ITEM}    ${LAUNCH_SCREEN}
        Tap    ${LAUNCH_LAST_USED_RADIO}
        Switch Should Be    ${LAUNCH_LAST_USED_RADIO}    ${True}
    END

Connect From WalletConnect Settings Opens The Scanner
    [Tags]    id:settings.walletconnect.scan    p2
    Open From Settings    ${SETTINGS_ITEM_WALLET_CONNECT}    ${WALLET_CONNECT_CONNECT_BUTTON}
    Tap Until    ${WALLET_CONNECT_CONNECT_BUTTON}    ${SCANNER_CLOSE}
    Tap Until Gone    ${SCANNER_CLOSE}    ${SCANNER_CLOSE}

Manage Cache Resets Banners And Refreshes The Cache
    [Documentation]    Both buttons answer with a success toast. Clearing the one-time flags is left out:
    ...                the Discover and staking cases already use it, and it changes what the next case sees.
    [Tags]    id:settings.developer.manage-cache    p2
    Open Manage Cache
    Tap    ${MANAGE_CACHE_RESET_BANNERS}
    Wait Until Page Contains Element    ${BANNERS_RESET_TOAST}    timeout=10s
    Wait Until Page Does Not Contain Element    ${BANNERS_RESET_TOAST}    timeout=10s
    Tap    ${MANAGE_CACHE_REFRESH}
    Wait Until Page Contains Element    ${CACHE_REFRESHED_TOAST}    timeout=30s

Currency Search Keeps Only Matches
    [Tags]    id:settings.currency.search    p2    integration-covered
    Open Currency Settings
    # Searched for, as the unfiltered list can hold it below the fold.
    Search Currency    USD
    Wait Until Page Contains Element    ${CURRENCY_ITEM_USD}    timeout=15s
    Search Currency    EUR
    Wait Until Page Contains Element    ${CURRENCY_ITEM_EUR}    timeout=10s
    Wait Until Page Does Not Contain Element    ${CURRENCY_ITEM_USD}    timeout=10s

Selected Currency Is Saved
    [Tags]    id:settings.currency.select    p1
    Open Currency Settings
    TRY
        Select Currency    EUR
        Open Settings
        Open Currency Settings
        Main Currency Should Be    EUR
    FINALLY
        Open Settings
        Open Currency Settings
        Select Currency    USD
    END

Crypto Totals Show Under The Portfolio
    [Documentation]    The crypto line needs a priced total, which a test network and an unreachable
    ...                price feed both lack, so those builds skip.
    [Tags]    id:settings.currency.secondary-crypto    p1
    Open Currency Overview
    ${was_on}=    Switch Is On    ${CURRENCY_SECONDARY_TOGGLE}
    VAR    ${original}    algo
    TRY
        Set Secondary Crypto    ${True}
        Wait Until Page Contains Element    ${CURRENCY_CRYPTO_ITEM}    timeout=10s
        Tap Until    ${CURRENCY_CRYPTO_ITEM}    tid=secondary_crypto_option_algo
        ${original}=    Current Secondary Crypto
        Tap    tid=secondary_crypto_option_algo
        Go Home
        ${priced}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${PORTFOLIO_SECONDARY_TOTAL}    timeout=30s
        Skip If    not ${priced}    The portfolio shows no priced total, so there is no crypto line to read.
    FINALLY
        Open Settings
        Open Currency Overview
        # The picker's row is drawn only while the line is on.
        IF    $original != 'algo'
            Set Secondary Crypto    ${True}
            Tap Until    ${CURRENCY_CRYPTO_ITEM}    tid=secondary_crypto_option_${original}
            Tap Until Gone    tid=secondary_crypto_option_${original}    tid=secondary_crypto_option_${original}
        END
        Set Secondary Crypto    ${was_on}
    END

Confirmation Action Choice Is Kept
    [Tags]    id:settings.confirmation.choice    p1
    Open Advanced Preferences
    Tap    ${ADVANCED_CONFIRMATION_ITEM}
    Wait Until Page Contains Element    ${CONFIRMATION_SCREEN}    timeout=15s
    ${original}=    Current Confirmation Action
    ${other}=    Set Variable If    '${original}' == 'slide'    tap    slide
    TRY
        Choose Confirmation Action    ${other}
        Tap Back
        Wait Until Page Contains Element    ${ADVANCED_CONFIRMATION_ITEM}    timeout=10s
        Tap    ${ADVANCED_CONFIRMATION_ITEM}
        Wait Until Page Contains Element    ${CONFIRMATION_SCREEN}    timeout=15s
        Switch Should Be    tid=settings_confirmation_${other}_radio    ${True}
    FINALLY
        # Reopened from Settings: the case may have stopped on any screen.
        Open Settings
        Open Advanced Preferences
        Tap    ${ADVANCED_CONFIRMATION_ITEM}
        Wait Until Page Contains Element    ${CONFIRMATION_SCREEN}    timeout=15s
        Choose Confirmation Action    ${original}
    END

Haptics And Analytics Toggles Switch And Restore
    [Tags]    id:settings.advanced.toggles    p2
    Open Advanced Preferences
    Flip Switch And Back    ${ADVANCED_HAPTICS_TOGGLE}
    Flip Switch And Back    ${ADVANCED_ANALYTICS_TOGGLE}

Rate App Sheet Opens And Closes
    [Tags]    id:settings.support.rate-sheet    p2
    Open From Settings    ${SETTINGS_ITEM_RATE_APP}    ${SETTINGS_RATINGS_SHEET}
    Wait Until Settled    ${SETTINGS_RATINGS_SHEET}
    Tap Backdrop Above    ${SETTINGS_RATINGS_SHEET}
    Wait Until Page Does Not Contain Element    ${SETTINGS_RATINGS_SHEET}    timeout=10s

Cancelling Remove All Keeps The Wallet
    [Tags]    id:settings.support.remove-all-cancel    p2
    Open From Settings    ${SETTINGS_REMOVE_ALL_BUTTON}    ${SETTINGS_DELETE_ALL_CANCEL_BUTTON}
    Wait Until Settled    ${SETTINGS_DELETE_ALL_CANCEL_BUTTON}
    Tap    ${SETTINGS_DELETE_ALL_CANCEL_BUTTON}
    Wait Until Page Does Not Contain Element    ${SETTINGS_DELETE_ALL_CANCEL_BUTTON}    timeout=10s
    Page Should Contain Element    ${SETTINGS_REMOVE_ALL_BUTTON}

Terms Of Service Open In A Webview
    [Tags]    id:settings.support.terms    p2
    Open From Settings    ${SETTINGS_ITEM_TERMS}    ${WEBVIEW_CLOSE_BUTTON}
    Tap    tid=webview_reload_button
    Tap    ${WEBVIEW_CLOSE_BUTTON}
    Wait Until Page Contains Element    ${SETTINGS_ITEM_TERMS}    timeout=10s

Privacy Policy Opens In A Webview
    [Tags]    id:settings.support.privacy    p2
    Open From Settings    ${SETTINGS_ITEM_PRIVACY}    ${WEBVIEW_CLOSE_BUTTON}
    Tap    ${WEBVIEW_CLOSE_BUTTON}
    Wait Until Page Contains Element    ${SETTINGS_ITEM_PRIVACY}    timeout=10s

Expanding A Flag Reveals Its Override
    [Tags]    id:settings.feature-flags.expand    p1
    Open Feature Flags
    ${was_expanded}=    Run Keyword And Return Status    Page Should Contain Element    ${FLAG_OVERRIDE_CLOUD_BACKUP}
    ${was_on}=    Set Variable    ${False}
    IF    ${was_expanded}
        ${was_on}=    Switch Is On    ${FLAG_OVERRIDE_CLOUD_BACKUP}
    END
    TRY
        Set Cloud Backup Flag Expanded    ${False}
        Set Cloud Backup Flag Expanded    ${True}
        Switch Should Be    ${FLAG_OVERRIDE_CLOUD_BACKUP}    ${False}
    FINALLY
        Restore Cloud Backup Override    ${was_expanded}    ${was_on}
    END

Flag Override Reports Its New Value
    [Tags]    id:settings.feature-flags.override    p1
    Open Feature Flags
    ${was_expanded}=    Set Cloud Backup Flag Expanded    ${True}
    TRY
        Flip Switch And Back    ${FLAG_OVERRIDE_CLOUD_BACKUP}
    FINALLY
        Set Cloud Backup Flag Expanded    ${was_expanded}
    END
