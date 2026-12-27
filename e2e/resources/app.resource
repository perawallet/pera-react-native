*** Settings ***
Documentation       Shared session, wallet and fixture keywords. The platform adapter is chosen by
...                 PLATFORM (android or ios) and supplies Open Pera (attached, past any dev-client intro), Restart Pera, Open Deeplink,
...                 Close Sheet and ${MENU_TAB}.
Library             libraries/PeraAppiumLibrary.py    run_on_failure=Nothing    AS    AppiumLibrary
Library             libraries/NavTrace.py
Library             String
Library             OperatingSystem
Resource            platforms/${PLATFORM}.resource


*** Variables ***
${CREATE_WALLET_BUTTON}         tid=onboarding_create_wallet_button
${TERMS_AGREE_BUTTON}           tid=terms_agree_button
# Create Wallet asks for the terms first only when they have not been accepted yet.
${AFTER_CREATE_WALLET}          xpath=//*[@name='terms_agree_button' or @content-desc='terms_agree_button' or @resource-id='terms_agree_button' or @name='name_account_name_input' or @content-desc='name_account_name_input' or @resource-id='name_account_name_input']
${ACCOUNT_NAME_INPUT}           tid=name_account_name_input
${ACCOUNT_FINISH_BUTTON}        tid=name_account_finish_button
${PIN_PROMPT_DONT_ASK}          tid=pin_security_prompt_dont_ask_button
${BANNERS_MODAL_CLOSE}          tid=banners_carousel_modal_close
${BANNER_PROMPT_CLOSE}          tid=banner_prompt_close
${ANALYTICS_CONSENT_DECLINE}    tid=analytics_consent_prompt_decline_button
${BIOMETRICS_PROMPT_DISMISS}    tid=biometrics_disabled_prompt_dismiss_button
${LEGACY_QUANTUM_PROMPT_DISMISS}    tid=legacy_quantum_prompt_dismiss_button
# Every prompt the app can raise over Home after launch (modules/prompts). The adapters define
# ${STARTUP_PROMPT_ANY}, one probe that matches any of them; keep the three in step.
@{STARTUP_PROMPT_IDS}           pin_security_prompt_dont_ask_button    banners_carousel_modal_close
...                             banner_prompt_close    analytics_consent_prompt_decline_button
...                             biometrics_disabled_prompt_dismiss_button    legacy_quantum_prompt_dismiss_button
${NAVIGATION_BACK_BUTTON}       tid=navigation_back_button
${MENU_SETTINGS_BUTTON}         tid=menu_settings_button
${SETTINGS_SCREEN}              tid=settings_screen
${SETTINGS_SECURITY_ITEM}       tid=settings_item_security
${DELETE_ALL_SUCCESS_SHEET}     tid=settings_delete_all_success_bottom_sheet
# Screens that can show a recovery phrase or a private key, matched on their containers so a
# half-drawn one counts too. The view-passphrase sheet draws its own words rather than through
# PassphraseGrid. Android blacks these screens out itself; iOS does not, since prevent-screen-capture
# there stops recording rather than a driver's screenshot.
${SECRET_SCREEN}                xpath=//*[starts-with(@name,'import_account_word_input_') or starts-with(@content-desc,'import_account_word_input_') or starts-with(@resource-id,'import_account_word_input_') or starts-with(@name,'passphrase_word_') or starts-with(@content-desc,'passphrase_word_') or starts-with(@resource-id,'passphrase_word_') or starts-with(@name,'backup_verification_item_') or starts-with(@content-desc,'backup_verification_item_') or starts-with(@resource-id,'backup_verification_item_') or starts-with(@name,'view_passphrase_bottom_sheet') or starts-with(@content-desc,'view_passphrase_bottom_sheet') or starts-with(@resource-id,'view_passphrase_bottom_sheet') or starts-with(@name,'reveal_private_key_bottom_sheet') or starts-with(@content-desc,'reveal_private_key_bottom_sheet') or starts-with(@resource-id,'reveal_private_key_bottom_sheet') or starts-with(@name,'cloud_backup_verify_item_') or starts-with(@content-desc,'cloud_backup_verify_item_') or starts-with(@resource-id,'cloud_backup_verify_item_') or starts-with(@name,'cloud_backup_restore_word_input_') or starts-with(@content-desc,'cloud_backup_restore_word_input_') or starts-with(@resource-id,'cloud_backup_restore_word_input_') or starts-with(@name,'cloud_backup_restore_key_input') or starts-with(@content-desc,'cloud_backup_restore_key_input') or starts-with(@resource-id,'cloud_backup_restore_key_input') or starts-with(@name,'cloud_backup_store_encryption_key_screen') or starts-with(@content-desc,'cloud_backup_store_encryption_key_screen') or starts-with(@resource-id,'cloud_backup_store_encryption_key_screen') or starts-with(@name,'cloud_backup_encryption_key_field') or starts-with(@content-desc,'cloud_backup_encryption_key_field') or starts-with(@resource-id,'cloud_backup_encryption_key_field') or starts-with(@name,'import_private_key_input') or starts-with(@content-desc,'import_private_key_input') or starts-with(@resource-id,'import_private_key_input') or @name='paste-link-input' or @resource-id='paste-link-input']
# Onboarding (no wallet), the analytics consent over it, Home (wallet), the lock screen, the
# found-wallets offer or updated terms; any means the app has rendered.
${FIRST_SCREEN}                 xpath=//*[@name='onboarding_create_wallet_button' or @content-desc='onboarding_create_wallet_button' or @resource-id='onboarding_create_wallet_button' or @name='tab_menu_button' or @content-desc='Menu' or @resource-id='tab_menu_button' or @name='numpad_key_1' or @content-desc='numpad_key_1' or @resource-id='numpad_key_1' or @name='found_wallets_not_now_button' or @content-desc='found_wallets_not_now_button' or @resource-id='found_wallets_not_now_button' or @name='analytics_consent_prompt_decline_button' or @content-desc='analytics_consent_prompt_decline_button' or @resource-id='analytics_consent_prompt_decline_button' or @name='terms_agree_button' or @content-desc='terms_agree_button' or @resource-id='terms_agree_button']
# Everything a launch can put before a usable Home, matched in one lookup.
${LAUNCH_BLOCKER}               xpath=//*[@name='onboarding_create_wallet_button' or @content-desc='onboarding_create_wallet_button' or @resource-id='onboarding_create_wallet_button' or @name='numpad_key_1' or @content-desc='numpad_key_1' or @resource-id='numpad_key_1' or @name='found_wallets_not_now_button' or @content-desc='found_wallets_not_now_button' or @resource-id='found_wallets_not_now_button' or @name='terms_agree_button' or @content-desc='terms_agree_button' or @resource-id='terms_agree_button' or @name='analytics_consent_prompt_decline_button' or @content-desc='analytics_consent_prompt_decline_button' or @resource-id='analytics_consent_prompt_decline_button']
${FOUND_WALLETS_NOT_NOW}          tid=found_wallets_not_now_button
${SCANNER_CLOSE}                xpath=//*[@resource-id='qr_scanner_close_button' or @name='qr_scanner_close_button' or @resource-id='qr_scanner_permission_close_button' or @name='qr_scanner_permission_close_button']
${PIN_PAD_KEY}                  tid=numpad_key_1
${ACCOUNT_DRAWER_SLIVER}        tid=pw_drawer_gesture_surface
${SHEET_BACKDROP}                tid=Bottom sheet backdrop
# The only PINs any suite sets (security.robot). A run that dies with one set leaves the next cold
# start on the lock screen, so every relaunch unlocks with them rather than failing there.
@{E2E_PINS}                     123456    445566
${FIXTURE_URL}                  perawallet://app/dev/e2e-fixture
${FIXTURE_SETTLE}               1.5s
${E2E_TEST_TIMEOUT}             5 minutes
${E2E_REUSE_SESSION}            ${False}
${BACKEND_KEYED}            %{PERA_E2E_BACKEND_KEYED=}


*** Keywords ***
Skip Unless Backend Keyed
    [Documentation]    Without BACKEND_API_KEY the backend answers 401: devices never register and asset
    ...                details never load, which reads exactly like a missing element.
    Skip If    not $BACKEND_KEYED
    ...    Needs a build carrying BACKEND_API_KEY; set PERA_E2E_BACKEND_KEYED=1 when the build has one.

Start Pera With Wallet
    [Documentation]    Fixtures need an account to exist, and creating one stays a UI journey so the
    ...                fixture hook never handles key material. Reuses the wallet when one is there.
    IF    ${E2E_REUSE_SESSION}
        ${open}=    Run Keyword And Return Status    Get Appium SessionId
        IF    ${open}
            Go Home
            RETURN
        END
    END
    Open Pera
    # A relaunch shows the app's real start screen rather than whatever a previous run left up.
    Relaunch Pera

    Go Home

Relaunch Pera
    [Documentation]    Cold-starts the app and clears whatever stands between launch and a usable
    ...                first screen: dev-client intro, updated terms, a new wallet when there is none,
    ...                and the prompts that arrive just after Home.
    Restart Pera
    Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s
    Dismiss Dev Client Intro
    # Right after a launch the app answers a lookup for something absent only once its start-up work
    # is done, so the usual start asks once here instead of once per blocker.
    ${blocked}=    Run Keyword And Return Status    Page Should Contain Element    ${LAUNCH_BLOCKER}
    IF    ${blocked}    Clear Launch Blockers
    Wait Clear Of Startup Prompts
    # The lock and terms screens can come up a moment after Home first renders.
    ${blocked}=    Run Keyword And Return Status    Page Should Contain Element    ${LAUNCH_BLOCKER}
    IF    ${blocked}
        Clear Launch Blockers
        Wait Clear Of Startup Prompts
    END

Clear Launch Blockers
    Wait For First Screen
    Unlock With Known Pins
    # An existing wallet meets an "Updated Terms" screen at launch when the terms version moved.
    Tap If Present    ${TERMS_AGREE_BUTTON}
    ${onboarding}=    Run Keyword And Return Status    Page Should Contain Element    ${CREATE_WALLET_BUTTON}
    IF    ${onboarding}    Create Wallet

Wait For First Screen
    [Documentation]    After a cold start or an unlock. Keys in the keystore with no account (a wallet
    ...                whose Finish never landed) raise the found-wallets offer at every boot. Not now
    ...                keeps the accounts the suite expects; Restore would add one it never made.
    Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s
    Answer Welcome Consent
    ${offered}=    Run Keyword And Return Status    Page Should Contain Element    ${FOUND_WALLETS_NOT_NOW}
    IF    ${offered}
        Tap    ${FOUND_WALLETS_NOT_NOW}
        Wait Until Page Does Not Contain Element    ${FOUND_WALLETS_NOT_NOW}    timeout=15s
        Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s
    END

Answer Welcome Consent
    [Documentation]    With no account and no stored answer, the analytics consent opens by itself over
    ...                the first screen and covers its buttons until it is answered.
    ${asked}=    Run Keyword And Return Status    Page Should Contain Element    ${ANALYTICS_CONSENT_DECLINE}
    IF    not ${asked}
        # The sheet can follow the screen it covers by a moment; any other screen is not waited on.
        ${welcome}=    Run Keyword And Return Status    Page Should Contain Element    ${CREATE_WALLET_BUTTON}
        ${found}=    Run Keyword And Return Status    Page Should Contain Element    ${FOUND_WALLETS_NOT_NOW}
        IF    not ${welcome} and not ${found}    RETURN
        ${asked}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${ANALYTICS_CONSENT_DECLINE}    timeout=3s
        IF    not ${asked}    RETURN
    END
    Wait Until Settled    ${ANALYTICS_CONSENT_DECLINE}
    Tap    ${ANALYTICS_CONSENT_DECLINE}
    Wait Until Page Does Not Contain Element    ${ANALYTICS_CONSENT_DECLINE}    timeout=10s
    Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s

Unlock With Known Pins
    FOR    ${pin}    IN    @{E2E_PINS}
        ${locked}=    Run Keyword And Return Status    Page Should Contain Element    ${PIN_PAD_KEY}
        IF    not ${locked}    RETURN
        # The pad keeps digits across attempts; one lost or doubled tap would shift every PIN after it.
        FOR    ${_}    IN RANGE    6
            Click Element    tid=numpad_key_delete
        END
        FOR    ${digit}    IN    @{{ list($pin) }}
            Tap    tid=numpad_key_${digit}
        END
        # A Logging in overlay hides the pad while the PIN is checked; a wrong PIN brings the pad
        # back, a right one lands on Home. Then the loop tries the next PIN or returns.
        Run Keyword And Return Status    Wait Until Page Does Not Contain Element    ${PIN_PAD_KEY}    timeout=10s
        Wait For First Screen
    END

Go Home
    [Documentation]    Home with a fresh back stack and no sheet open, data untouched. The usual
    ...                per-test anchor for suites that do not need their own fixture.
    Load Fixture    home
    # On iOS the reset leaves the account drawer open over Home; tapping its content sliver closes it.
    Tap If Present    ${ACCOUNT_DRAWER_SLIVER}
    ${home}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${MENU_TAB}    timeout=30s
    # A sheet a failed case left up with its keyboard out survives the reset and hides the tab bar
    # on iOS. Without this, a suite teardown that resets through here fails every case in the suite.
    IF    not ${home}
        Close Leftover Sheet
        ${home}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${MENU_TAB}    timeout=10s
    END
    # The reset only starts the last test's sheet sliding out; a sheet requested before it has
    # gone is dropped with it.
    ${closed}=    Run Keyword And Return Status
    ...    Wait Until Page Does Not Contain Element    ${SHEET_BACKDROP}    timeout=10s
    # A build without the fixture hook (the staging build the smoke gate runs) ignores the link and
    # leaves the sheet up; a relaunch is the only other way back to a bare Home.
    IF    not ${home} or not ${closed}
        Restart Pera
        Wait Until Page Contains Element    ${MENU_TAB}    timeout=30s
        Wait Clear Of Startup Prompts
    END

Close Leftover Sheet
    [Documentation]    Up to three stacked sheets, keyboard first: with it up, the backdrop tap types
    ...                into the focused field instead.
    Hide Keyboard Over Sheet
    FOR    ${_}    IN RANGE    3
        ${open}=    Run Keyword And Return Status    Page Should Contain Element    ${SHEET_BACKDROP}
        IF    not ${open}    RETURN
        Close Sheet
        Run Keyword And Ignore Error
        ...    Wait Until Page Does Not Contain Element    ${SHEET_BACKDROP}    timeout=5s
    END

Create Wallet
    # Onboarding slides in after Remove All; a tap while it moves misses the button.
    Wait Until Settled    ${CREATE_WALLET_BUTTON}
    Tap Until    ${CREATE_WALLET_BUTTON}    ${AFTER_CREATE_WALLET}
    # The terms sheet slides up; I Agree tapped mid-slide lands on the backdrop and closes it.
    ${terms}=    Run Keyword And Return Status    Page Should Contain Element    ${TERMS_AGREE_BUTTON}
    IF    ${terms}
        Wait Until Settled    ${TERMS_AGREE_BUTTON}
        Click Element    ${TERMS_AGREE_BUTTON}
    END
    Wait Until Page Contains Element    ${ACCOUNT_NAME_INPUT}    timeout=30s
    # The field is prefilled with the truncated address; without clearing, the name becomes both.
    Clear Text    ${ACCOUNT_NAME_INPUT}
    Type Exactly    ${ACCOUNT_NAME_INPUT}    E2E
    # The field takes focus and the keyboard lifts Finish while it settles.
    Wait Until Settled    ${ACCOUNT_FINISH_BUTTON}
    Tap Until Gone    ${ACCOUNT_FINISH_BUTTON}    ${ACCOUNT_FINISH_BUTTON}
    # The account is written asynchronously after Finish; a fixture fired before Home exists
    # interrupts it and leaves contacts with no wallet, which breaks every later navigation.
    Wait Until Page Contains Element    ${MENU_TAB}    timeout=60s

Wait Clear Of Startup Prompts
    [Documentation]    The PIN, analytics-consent and banner prompts arrive about 3s after Home and swallow taps.
    ...                A backend with announcements (staging) also raises the banner prompt sheet.
    ...                Dismiss them until none has shown for longer than that delay.
    ...                One probe covers them all, so a quiet round costs one driver call.
    ${quiet_since}=    Evaluate    time.time()    modules=time
    FOR    ${i}    IN RANGE    90
        ${any}=    Run Keyword And Return Status    Page Should Contain Element    ${STARTUP_PROMPT_ANY}
        IF    ${any}
            FOR    ${id}    IN    @{STARTUP_PROMPT_IDS}
                Tap If Present    tid=${id}
            END
            ${quiet_since}=    Evaluate    time.time()    modules=time
        ELSE IF    ${{time.time() - $quiet_since}} > 4
            RETURN
        END
        Sleep    0.5s
    END
    Fail    Startup prompts kept coming back.

Dismiss Startup Prompts
    [Documentation]    One probe for any startup prompt, then a tap on each one that is up. Unlike Wait
    ...                Clear Of Startup Prompts it does not wait out their arrival, so a polling loop can
    ...                call it every round. Returns whether any was up.
    ${any}=    Run Keyword And Return Status    Page Should Contain Element    ${STARTUP_PROMPT_ANY}
    IF    not ${any}    RETURN    ${False}
    # A focused field's keyboard can cover a sheet prompt's buttons, and a tap there types instead.
    Hide Keyboard Over Sheet
    FOR    ${id}    IN    @{STARTUP_PROMPT_IDS}
        Tap If Present    tid=${id}
    END
    RETURN    ${True}

Load Fixture
    [Documentation]    Requires a build bundled with E2E_FIXTURES=1; any other build ignores the link.
    [Arguments]    ${name}
    # A snapshot from an earlier load can land late; drain first so only this load's line counts.
    Drain Nav Log
    # The app drops a link identical to one handled under 1.5s ago (useDeeplinkListener), as when a
    # suite setup's Go Home is followed by the first test's; a unique parameter keeps every load.
    Open Deeplink    ${FIXTURE_URL}?name=${name}&run=${{time.time_ns()}}
    # The driver returns before the app has handled the link, so an anchor checked right away can
    # match the previous test's screen. The tracer logs a snapshot once the reset has settled; wait
    # on that, and fall back to a fixed wait only when the device log cannot be read.
    ${applied}=    Wait For Nav Snapshot    fixture:${name}
    IF    not ${applied}    Sleep    ${FIXTURE_SETTLE}

Tap
    [Documentation]    Retries only a stale or briefly missing element (a re-render between the wait and
    ...                the click): that tap never landed. Any other error may follow a tap that did
    ...                land, and retrying it could toggle a switch twice.
    ...
    ...                Six attempts rather than three: a sheet animating in replaces its own
    ...                elements for longer than the 0.6s three allowed, even after waiting for the
    ...                element to settle. Staleness is the one error that says for certain the tap
    ...                did not land, so there is nothing to double by being patient with it.
    [Arguments]    ${locator}
    FOR    ${attempt}    IN RANGE    6
        TRY
            Click Element    ${locator}
            RETURN
        EXCEPT    StaleElementReferenceException*    type=GLOB    AS    ${error}
            Sleep    0.4s
        EXCEPT    *did not match any elements*    type=GLOB    AS    ${error}
            Wait Until Page Contains Element    ${locator}    timeout=5s
        END
    END
    Fail    ${locator} kept going stale: ${error}

Tap Until
    [Documentation]    Tap, and tap again if the screen it should have opened does not arrive.
    ...
    ...                A tap that silently does nothing is this suite's most common failure: the
    ...                failure screenshot shows the button on screen and enabled, and waiting longer
    ...                finds nothing because nothing was ever on the way. One run sat 75s for a
    ...                screen that a second tap opened at once. So spend the budget on taps rather
    ...                than on waiting, and say in the log when one had to be repeated - a screen
    ...                that regularly needs the second tap is worth knowing about, not absorbing.
    [Arguments]    ${locator}    ${anchor}    ${timeout}=15s
    FOR    ${attempt}    IN RANGE    3
        Tap    ${locator}
        ${arrived}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${anchor}    timeout=${timeout}
        IF    ${arrived}    RETURN
        # A tap that took the control off screen was acted on, so there is nothing to tap again:
        # the retry finds nothing and fails saying the control went missing, which describes the
        # tap landing rather than the screen that never came. Stop here and say that instead.
        ${still_offered}=    Run Keyword And Return Status
        ...    Page Should Contain Element    ${locator}
        IF    not ${still_offered}
            Fail    ${locator} was acted on - it is gone from the screen - but ${anchor} did not follow within ${timeout}.
        END
        Log    ${locator} did not bring up ${anchor} in ${timeout}; tapping it again.    level=WARN
    END
    Fail    ${locator} did not bring up ${anchor} over three taps.

Tap Until Gone
    [Documentation]    Tap Until for a control that should take a field or sheet away rather than
    ...                bring a screen up: a save button, Finish, a sheet's add. Taps again only while
    ...                the control is still there and enabled; a save in flight disables it, so a
    ...                second tap cannot send the same save twice. The caller still waits for what follows.
    ...
    ...                On iOS a tap right after typing is sometimes lost, with the keyboard up and the
    ...                control on screen and enabled. Which tap loses varies from run to run, so a
    ...                long suite hits one in most passes.
    [Arguments]    ${locator}    ${gone}    ${timeout}=5s
    FOR    ${attempt}    IN RANGE    3
        Tap    ${locator}
        ${left}=    Run Keyword And Return Status
        ...    Wait Until Page Does Not Contain Element    ${gone}    timeout=${timeout}
        IF    ${left}    RETURN
        ${offered}=    Run Keyword And Return Status
        ...    Expect Element    ${locator}    enabled    timeout=1s    loglevel=NONE
        IF    not ${offered}    RETURN
        Log    ${locator} left ${gone} up for ${timeout}; tapping it again.    level=WARN
        # A prompt opening over the screen leaves the control in the tree and takes the tap.
        Dismiss Startup Prompts
        Wait Until Settled    ${locator}
    END
    Fail    ${locator} did not take ${gone} away over three taps.

Type Exactly
    [Documentation]    Types into a field and confirms the field holds exactly that before moving on.
    ...
    ...                XCUITest's typing drops and doubles characters under load: a search for
    ...                "AutoTestContact" went in as "AuoTestContactt", and the case then reported
    ...                that the contact was missing - which was true of what had actually been
    ...                searched for. A probe typing the same string by hand came back clean, so it
    ...                is intermittent and only the field can say when it happened.
    ...
    ...                Logs what landed, so never type a recovery phrase through this.
    [Arguments]    ${locator}    ${text}
    FOR    ${attempt}    IN RANGE    3
        Type Into Field    ${locator}    ${text}    pace=${{ ['whole', 'split', 'letters'][$attempt] }}
        ${landed}=    Get Text    ${locator}
        IF    $landed == $text    RETURN
        Log    ${locator} took "${landed}" rather than "${text}"; typing it again.    level=WARN
    END
    Fail    ${locator} kept mistyping "${text}": the field holds "${landed}".

Type Secret Exactly
    [Documentation]    Type Exactly for a secret such as a backup key: the same retries, with logging
    ...                off throughout and a failure that names only the field.
    [Arguments]    ${locator}    ${text}    ${what}
    ${level}=    Set Log Level    NONE
    TRY
        FOR    ${attempt}    IN RANGE    3
            Type Into Field    ${locator}    ${text}    pace=${{ ['whole', 'split', 'letters'][$attempt] }}
            ${landed}=    Get Text    ${locator}
            IF    $landed == $text    RETURN
        END
    FINALLY
        Set Log Level    ${level}
    END
    Fail    ${what} kept mistyping.

Type Into Field
    [Documentation]    Clears and types at a pace: whole, split or letters. On a device a field that
    ...                re-renders as it changes loses the letters typed right after the first one,
    ...                so split types the first letter, waits, then the rest; letters sends one at a
    ...                time, which always lands but costs about a second each.
    [Arguments]    ${locator}    ${text}    ${pace}=whole
    Clear Text    ${locator}
    IF    $pace == 'whole' or len($text) < 2
        Input Text    ${locator}    ${text}
    ELSE IF    $pace == 'split'
        Input Text    ${locator}    ${text}[0]
        Sleep    0.5s
        Input Text    ${locator}    ${text}[1:]
    ELSE
        # One lookup per word: finding the field again for every letter costs ~1s on a device.
        ${field}=    Get Webelement    ${locator}
        # By index: this types recovery words, and a FOR loop over the letters would write each
        # one into output.xml even at log level NONE.
        FOR    ${n}    IN RANGE    ${{ len($text) }}
            Input Text    ${field}    ${text}[${n}]
            Sleep    0.15s
        END
    END

Capture Failure Screenshot
    [Documentation]    Test Teardown for every suite. Skips the screenshot while a recovery phrase can
    ...                be on screen: Android blacks those screens out, but iOS does not.
    ...
    ...                Pass the path. Called with no arguments the keyword reports success and writes
    ...                nothing, so every failure this suite has ever had came without a picture - and
    ...                a message like "neither the disclaimer nor the project page appeared" is a
    ...                description of two absences, which is the least useful thing a failure can say.
    IF    '${TEST STATUS}' != 'FAIL'    RETURN
    # Get Webelements raises when nothing matches, which is the usual, screenshot-safe case.
    TRY
        ${secret}=    Get Webelements    ${SECRET_SCREEN}
    EXCEPT    *did not match any elements*    type=GLOB
        ${secret}=    Create List
    EXCEPT
        Log    Screenshot skipped: the screen could not be inspected for recovery phrases.    level=WARN
        RETURN
    END
    IF    $secret
        Log    Screenshot skipped: a recovery phrase may be on screen.    level=WARN
    ELSE
        ${name}=    Evaluate    re.sub(r'[^A-Za-z0-9]+', '-', $TEST_NAME).strip('-')    modules=re
        Run Keyword And Ignore Error    Capture Page Screenshot    ${OUTPUT DIR}/failed-${name}.png
        # Android blacks out capture-protected screens, so the picture of a failure on one is a
        # black rectangle that proves only which screens those are. The tree is the only evidence
        # left there, and it is safe to keep for exactly the reason the screenshot was: this runs
        # only where no recovery phrase was found on screen.
        ${source}=    Run Keyword And Ignore Error    Get Source
        Run Keyword And Ignore Error    Create File    ${OUTPUT DIR}/failed-${name}.xml    ${source}[1]
    END

Reset To Fresh Wallet
    [Documentation]    Suite Teardown for suites that import, add or remove accounts: removes every
    ...                account and creates one new unfunded wallet, so later suites start from the
    ...                state Start Pera With Wallet assumes instead of whatever this suite left.
    # A teardown runs every step even after one fails, so from a wrong screen each later step
    # would spend its full wait, minutes per failed suite. Stop at the first failure instead.
    [Tags]    robot:recursive-stop-on-failure
    # Nothing to reset when the suite never reached the app. Only a suite teardown has the message;
    # tests call this too.
    ${suite_message}=    Get Variable Value    \${SUITE MESSAGE}    ${EMPTY}
    IF    'Suite setup failed' in $suite_message    RETURN
    # A case that failed after removing every account leaves onboarding up, where fixtures do nothing.
    Tap If Present    ${ANALYTICS_CONSENT_DECLINE}
    ${onboarding}=    Run Keyword And Return Status    Page Should Contain Element    ${CREATE_WALLET_BUTTON}
    IF    not ${onboarding}    Remove All Accounts
    Create Wallet
    Wait Clear Of Startup Prompts

Open Settings
    [Documentation]    Menu > Settings from any screen of a wallet, with the list settled.
    Go Home
    Tap    ${MENU_TAB}
    # A wallet the suite created just before can still raise its startup prompts, which swallow the tap.
    ${menu}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${MENU_SETTINGS_BUTTON}    timeout=5s
    IF    not ${menu}
        Wait Clear Of Startup Prompts
        Tap    ${MENU_TAB}
        Wait Until Page Contains Element    ${MENU_SETTINGS_BUTTON}    timeout=15s
    END
    Wait Until Settled    ${MENU_SETTINGS_BUTTON}
    # The gear tap is sometimes dropped: under a toast the suite raised last, and on iOS right after
    # Go Home remounted the tab shell (Menu focused, no Settings mount in the nav trace). Tap again
    # only while Settings is not up, so it is never pushed twice.
    FOR    ${_}    IN RANGE    3
        Tap    ${MENU_SETTINGS_BUTTON}
        ${settings}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${SETTINGS_SCREEN}    timeout=5s
        IF    ${settings}    BREAK
    END
    # Settings slides in; a row tapped mid-slide is missed.
    Wait Until Settled    ${SETTINGS_SECURITY_ITEM}

Remove All Accounts
    [Documentation]    Settings > Remove all accounts, through to a settled onboarding screen. The wipe
    ...                clears the analytics answer, so the consent is asked again there.
    Wipe All Accounts
    Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s
    Answer Welcome Consent
    Wait Until Settled    ${CREATE_WALLET_BUTTON}

Wipe All Accounts
    [Documentation]    Remove All Accounts, leaving the consent that follows unanswered.
    Open Settings
    Scroll Into View    settings_remove_all_accounts_button
    Tap    tid=settings_remove_all_accounts_button
    Wait Until Settled    tid=settings_delete_all_confirm_button
    Tap    tid=settings_delete_all_confirm_button
    # The app routes back to onboarding only once the success sheet is closed.
    Wait Until Page Contains Element    ${DELETE_ALL_SUCCESS_SHEET}    timeout=30s
    # A backdrop tap while the sheet still slides up is lost, and onboarding under it then
    # takes no taps.
    Wait Until Settled    ${DELETE_ALL_SUCCESS_SHEET}
    # Its Close button has no testID (ConfirmActionContent gets no confirmTestID); a backdrop tap
    # (the adapters' Close Sheet) closes it on both platforms.
    Close Sheet
    # Onboarding is already in the tree under the closing sheet; a tap before it is gone is lost.
    Wait Until Page Does Not Contain Element    ${DELETE_ALL_SUCCESS_SHEET}    timeout=15s

Tap Upper Half
    [Documentation]    For rows a system bar can cover: a sheet that ignores the bottom inset puts its
    ...                last row under Android's three-button bar, where a centre tap lands on the bar.
    [Arguments]    ${locator}
    ${location}=    Get Element Location    ${locator}
    ${size}=    Get Element Size    ${locator}
    ${point}=    Evaluate
    ...    (int($location['x'] + $size['width'] / 2), int($location['y'] + $size['height'] / 4))
    AppiumLibrary.Tap With Positions    100ms    ${point}

Tap Back
    Tap    ${NAVIGATION_BACK_BUTTON}

Wait Until Settled
    [Documentation]    Waits for an element to stop moving. A sheet's buttons exist while it still
    ...                slides in, and a tap at their moving position lands on the backdrop and closes it.
    [Arguments]    ${locator}
    AppiumLibrary.Wait Until Element Settles    ${locator}

Tap If Present
    [Arguments]    ${locator}
    ${present}=    Run Keyword And Return Status    Page Should Contain Element    ${locator}
    # Something it dismisses (a drawer, a prompt) can leave on its own between the check and the
    # tap; gone is the outcome either way, so a vanished element is not an error.
    IF    ${present}
        ${tapped}=    Run Keyword And Return Status    Click Element    ${locator}
        IF    not ${tapped}
            ${present}=    Run Keyword And Return Status    Page Should Contain Element    ${locator}
            IF    ${present}    Click Element    ${locator}
        END
    END
    RETURN    ${present}

Tap If Shown
    [Arguments]    ${locator}    ${timeout}
    ${shown}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${locator}    timeout=${timeout}
    IF    ${shown}    Tap    ${locator}

Close Pera
    # Only the planner's warm allowlist enables this; WarmSession closes at the job root.
    IF    ${E2E_REUSE_SESSION}    RETURN
    Close All Applications

Scroll Until Present
    [Documentation]    Swipes up until the element is in the tree. Enough for Android, which lists
    ...                only what is on screen; iOS lists off-screen rows too, so a tap there still
    ...                needs Scroll Until Tappable.
    [Arguments]    ${locator}
    FOR    ${i}    IN RANGE    6
        ${present}=    Run Keyword And Return Status    Page Should Contain Element    ${locator}
        IF    ${present}    RETURN
        Swipe By Percent    50    75    50    30    duration=400ms
    END
    Wait Until Page Contains Element    ${locator}    timeout=5s

Slide To Confirm
    [Documentation]    The confirm control is a pan gesture; a tap does nothing. One drag only: a
    ...                retry could submit a second real transaction.
    [Arguments]    ${slide}
    Wait Until Settled    ${slide}
    ${loc}=    Get Element Location    ${slide}
    ${size}=    Get Element Size    ${slide}
    ${y}=    Evaluate    int($loc['y'] + $size['height'] / 2)
    ${x1}=    Evaluate    int($loc['x'] + $size['width'] * 0.1)
    ${x2}=    Evaluate    int($loc['x'] + $size['width'] * 0.95)
    Swipe    start_x=${x1}    start_y=${y}    end_x=${x2}    end_y=${y}    duration=1500ms

Bare Test Id
    [Documentation]    The testID inside a locator: a bare id, a tid=<id>, or an XPath that names it
    ...                as @resource-id. Splitting an XPath on its first '=' would return the whole
    ...                predicate, which then goes into another XPath and does not parse.
    [Arguments]    ${locator}
    ${bare}=    Get Regexp Matches    ${locator}    @resource-id='([^']+)'    1
    IF    ${bare}    RETURN    ${bare}[0]
    IF    '=' not in $locator    RETURN    ${locator}
    RETURN    ${{ $locator.split('=', 1)[1] }}

Switch Locator
    [Documentation]    A switch (or radio) in the given state. Android reports it as checked; iOS as
    ...                value 1/0 for a switch, and for a radio a joined value such as "radio button, checked".
    [Arguments]    ${locator}    ${on}
    ${id}=    Bare Test Id    ${locator}
    IF    ${on}
        RETURN    xpath=//*[(@content-desc='${id}' or @resource-id='${id}' or @name='${id}') and (@checked='true' or @value='1' or (contains(@value,'checked') and not(contains(@value,'unchecked'))))]
    END
    RETURN    xpath=//*[(@content-desc='${id}' or @resource-id='${id}' or @name='${id}') and (@checked='false' or @value='0' or contains(@value,'unchecked'))]

Switch Is On
    [Arguments]    ${locator}
    ${on_locator}=    Switch Locator    ${locator}    ${True}
    ${on}=    Run Keyword And Return Status    Page Should Contain Element    ${on_locator}
    RETURN    ${on}

Switch Should Be
    [Arguments]    ${locator}    ${on}
    ${state}=    Switch Locator    ${locator}    ${on}
    Wait Until Page Contains Element    ${state}    timeout=10s

Clipboard Should Hold
    [Documentation]    What a copy action just put on the clipboard, matched whole against ${pattern}.
    [Arguments]    ${pattern}
    ${text}=    AppiumLibrary.Get Clipboard Text
    Should Match Regexp    ${text.strip()}    ^(?:${pattern})$    msg=The copy action left "${text}" on the clipboard.

Scroll Until Tappable
    [Documentation]    Scrolls until the element's centre, where a tap lands, is inside the window.
    ...                A row past the fold can be in the tree and report itself displayed, and
    ...                tapping it there lands on whatever is at its off-screen coordinates instead.
    ...                It scrolls toward wherever the element sits; ${toward} (end or start) only
    ...                picks the way while the element is out of the tree, as Android lists only
    ...                what is on screen.
    [Arguments]    ${locator}    ${toward}=end    ${max_swipes}=6
    ${height}=    Get Window Height
    ${width}=    Get Window Width
    ${bottom}=    Tappable Bottom Edge
    FOR    ${i}    IN RANGE    ${max_swipes}
        ${present}=    Run Keyword And Return Status    Page Should Contain Element    ${locator}
        IF    ${present}
            ${location}=    Get Element Location    ${locator}
            ${size}=    Get Element Size    ${locator}
            ${x}=    Evaluate    $location['x'] + $size['width'] / 2
            ${y}=    Evaluate    $location['y'] + $size['height'] / 2
            IF    0 < $x < $width and $height * 0.1 < $y < $bottom and $size['width'] > 0 and $size['height'] > 0
                ${element}=    Get Webelement    ${locator}
                ${visible}=    Call Method    ${element}    is_displayed
                IF    ${visible}    RETURN
            END
            ${toward}=    Set Variable If    $y <= $height * 0.1    start    end
        END
        IF    $toward == 'start'
            Swipe By Percent    50    35    50    75    duration=600ms
        ELSE
            Swipe By Percent    50    75    50    35    duration=600ms
        END
    END
    Fail    ${locator} never scrolled into view.

Displayed Value
    [Documentation]    Text of an element whose testID came from getTestProps. On iOS that helper sets
    ...                the accessibility label to the testID, which hides the rendered value; fail on
    ...                that rather than assert against the id.
    [Arguments]    ${test_id}
    ${text}=    Get Text    tid=${test_id}
    # A row container reads empty on Android; its value sits in the text nodes it draws.
    IF    not $text.strip()
        ${text}=    Text Under    tid=${test_id}
    END
    Skip If    $text.strip() == $test_id
    ...    App gap: PWText passes its testID through getTestProps (apps/mobile/src/components/core/PWText/PWText.tsx), which makes it the iOS accessibility label, so ${test_id}'s value cannot be read.
    RETURN    ${text}

Number In
    [Documentation]    The first number a displayed value contains, as a float.
    [Arguments]    ${text}
    ${match}=    Evaluate    re.search(r'[-+]?[0-9][0-9,]*(?:[.][0-9]+)?', $text)    modules=re
    Should Not Be Equal    ${{ None }}    ${match}
    ...    msg=No number in "${text}", so there is nothing to check.
    RETURN    ${{ float($match.group(0).replace(',', '')) }}

Displayed Number Should Be At Least
    [Documentation]    Reads a value off the screen and checks it, rather than checking that a
    ...                field exists. A field that renders but shows the wrong number passes every
    ...                presence check there is.
    [Arguments]    ${test_id}    ${minimum}=${0}
    ${text}=    Displayed Value    ${test_id}
    ${value}=    Number In    ${text}
    Should Be True    ${value} >= ${minimum}
    ...    msg=${test_id} shows ${value} ("${text}"), which is below ${minimum}.
    RETURN    ${value}

Text Under
    [Documentation]    The text a container renders; PeraAppiumLibrary.text_under says how it is read.
    [Arguments]    ${locator}
    ${text}=    AppiumLibrary.Text Under    ${locator}
    RETURN    ${text}

Return From Another App
    [Documentation]    Teardown for a share sheet or the phone's browser: a relaunch is the one way back on both platforms.
    Capture Failure Screenshot
    Relaunch Pera

Share Sheet Should Cover
    [Documentation]    Android draws its chooser in another package, so the app's own control leaves the tree.
    [Arguments]    ${control}
    IF    '${PLATFORM}' == 'ios'
        Wait Until Page Contains Element    xpath=//*[@name='ActivityListView']    timeout=15s
    ELSE
        Wait Until Page Does Not Contain Element    ${control}    timeout=15s
    END
