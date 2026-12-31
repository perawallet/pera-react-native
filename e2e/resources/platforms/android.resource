*** Settings ***
Documentation       Android adapter. Everything platform-specific lives in this file and its iOS twin;
...                 tests and shared keywords never branch on the platform.
Library             ../libraries/PeraAppiumLibrary.py    run_on_failure=Nothing    AS    AppiumLibrary
Library             Collections
Library             Process
Library             ../libraries/DeviceProbe.py    ${ANDROID_UDID}    ${ANDROID_PACKAGE}
Resource            session.resource


*** Variables ***
${APPIUM_URL}           http://127.0.0.1:4723
${ANDROID_PACKAGE}      com.algorand.perarn.staging
${ANDROID_ACTIVITY}     com.algorand.perarn.staging.MainActivity
${ANDROID_UDID}         ${EMPTY}
# The handle @gorhom/bottom-sheet labels by default.
${SHEET_HANDLE}         accessibility_id=Bottom sheet handle
# Off UiAutomator2's default 8200, which another session's forward can hold and crash instrumentation.
# Give each device its own port when several run in parallel.
${ANDROID_SYSTEM_PORT}  8201
# Under pabot, a comma list of devices: each process takes the one at its pool id, and a system
# port of its own.
${ANDROID_UDIDS}        ${EMPTY}
${WEBVIEW}             xpath=//android.webkit.WebView
${MENU_TAB}             xpath=//*[@resource-id='tab_menu_button' or @content-desc='Menu' or @name='Menu']
# One probe for every startup prompt in @{STARTUP_PROMPT_IDS} (app.resource).
${STARTUP_PROMPT_ANY}   xpath=//*[@resource-id='pin_security_prompt_dont_ask_button' or @resource-id='banners_carousel_modal_close' or @resource-id='banner_prompt_close' or @resource-id='analytics_consent_prompt_decline_button' or @resource-id='biometrics_disabled_prompt_dismiss_button' or @resource-id='legacy_quantum_prompt_dismiss_button' or @content-desc='pin_security_prompt_dont_ask_button' or @content-desc='banners_carousel_modal_close' or @content-desc='banner_prompt_close' or @content-desc='analytics_consent_prompt_decline_button' or @content-desc='biometrics_disabled_prompt_dismiss_button' or @content-desc='legacy_quantum_prompt_dismiss_button']

# The accounts the migration simulator plants (FixturesPeraDb.kt), as Pera 6 named them.
${PERA6_SUPPORTED}          ${True}
${PERA6_UNSUPPORTED_REASON}    ${EMPTY}
${PERA6_SINGLE_NAME}        Algo25 Imported
@{PERA6_HD_NAMES}           Main HD Account    HD Account #2    HD Account #3


*** Keywords ***
Open Pera
    ${pool}=    Get Variable Value    \${PABOTEXECUTIONPOOLID}    ${None}
    IF    $pool is not None and $ANDROID_UDIDS
        ${udids}=    Evaluate    $ANDROID_UDIDS.split(',')
        Set Global Variable    ${ANDROID_UDID}    ${udids}[${{ int($pool) }}]
        Set Global Variable    ${ANDROID_SYSTEM_PORT}    ${{ int($ANDROID_SYSTEM_PORT) + 100 + int($pool) }}
    END
    &{caps}=    Create Dictionary
    ...    platformName=Android
    ...    automationName=UiAutomator2
    ...    appPackage=${ANDROID_PACKAGE}
    ...    appActivity=${ANDROID_ACTIVITY}
    ...    autoGrantPermissions=${True}
    ...    noReset=${True}
    ...    autoLaunch=${False}
    ...    disableWindowAnimation=${True}
    ...    systemPort=${{int($ANDROID_SYSTEM_PORT)}}
    ...    ignoreHiddenApiPolicyError=${True}
    # UiAutomator2 otherwise waits up to 10s for an idle app before each action; RN apps rarely idle.
    ...    waitForIdleTimeout=${0}
    IF    $ANDROID_UDID    Set To Dictionary    ${caps}    udid=${ANDROID_UDID}
    Open Appium Session    ${APPIUM_URL}    &{caps}
    # autoGrantPermissions only covers installs Appium makes; an adb-installed build would raise
    # the notification dialog over the app on its next launch. BrowserStack installs through
    # Appium and refuses this adb grant, which would otherwise fail every suite's setup.
    ${granted}    ${error}=    Run Keyword And Ignore Error
    ...    Execute Script    mobile: changePermissions    permissions=all    appPackage=${ANDROID_PACKAGE}    action=grant
    IF    $granted != 'PASS'    Log    Permissions not granted (expected on BrowserStack): ${error}    level=WARN

Dismiss Dev Client Intro
    # First launch of a dev client opens its developer menu over the app; Continue leaves the menu up.
    ${intro}=    Run Keyword And Return Status
    ...    Page Should Contain Element    xpath=//*[@text='Continue']
    IF    not ${intro}    RETURN
    Click Element    xpath=//*[@text='Continue']
    Press Keycode    4

Restart Pera
    Drain Nav Log
    Terminate Application    ${ANDROID_PACKAGE}
    Activate Application    ${ANDROID_PACKAGE}

Open Deeplink
    [Arguments]    ${url}
    Execute Script    mobile: deepLink    url=${url}    package=${ANDROID_PACKAGE}

Dismiss Keyboard
    Run Keyword And Ignore Error    Hide Keyboard

Hide Keyboard Over Sheet
    Dismiss Keyboard

Enter Recovery Phrase
    # The import screen spreads a pasted phrase across its word fields.
    [Arguments]    ${phrase}
    Input Text    tid=import_account_word_input_0    ${phrase}

Enter Restore Passphrase
    # The restore screen spreads a pasted phrase across its word fields. Read back by index: a FOR
    # loop over the words writes each into output.xml even at log level NONE.
    [Arguments]    ${words}
    Input Text    tid=cloud_backup_restore_word_input_0    ${{ ' '.join($words) }}
    FOR    ${i}    IN RANGE    ${{ len($words) }}
        ${landed}=    Get Text    tid=cloud_backup_restore_word_input_${i}
        IF    $landed != $words[$i]
            Fail    The pasted phrase did not fill backup passphrase word ${{ $i + 1 }}.
        END
    END

Get Text In Container
    # A testID-only container is a resource-id on Android, with its text in following siblings.
    [Arguments]    ${test_id}    ${n}
    ${text}=    Get Text    xpath=//*[@resource-id='${test_id}']/following-sibling::android.widget.TextView[${n}]
    RETURN    ${text}

Get Test ID
    # A bare testID is a resource-id here; content-desc only carries an accessibility label,
    # and reading that instead returned the row's spoken text ("E2E, LNVFD...SWQRA, Algo, 0.00"),
    # which then went into a deeplink as if it were an address.
    [Arguments]    ${element}
    ${id}=    Get Element Attribute    ${element}    resource-id
    IF    not $id
        ${id}=    Get Element Attribute    ${element}    content-desc
    END
    RETURN    ${id}

Scroll Into View
    [Documentation]    Scrolls the first scrollable until the element with this test ID is on screen,
    ...                in one driver call (UiScrollable) instead of a swipe-and-look loop. A bare
    ...                testID (no accessibility label) is a resource-id on Android: pass by=resourceId.
    [Arguments]    ${test_id}    ${by}=resourceId
    ${selector}=    Set Variable    new UiSelector().${by}("${test_id}")
    Wait Until Page Contains Element
    ...    android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${selector})    timeout=10s

Tap Point Quickly
    [Arguments]    ${x}    ${y}    ${count}
    Tap In One Gesture    ${x}    ${y}    ${count}

Close Sheet
    # Tap the backdrop above the sheet, as on iOS. A swipe starting on the backdrop of a short
    # sheet never reaches its pan handler, and hardware back is blocked while a sheet is open.
    # A full-height sheet leaves only a strip between the status bar and its handle, and that
    # strip's height in pixels depends on the screen, so aim at its middle.
    ${w}=    Get Window Width
    ${h}=    Get Window Height
    ${y}=    Set Variable    ${{int(${h} * 0.08)}}
    # Get Webelements raises on no match, and a sheet without a handle is common.
    ${found}    ${tops}=    Run Keyword And Ignore Error    Sheet Handle Tops
    IF    $found == 'PASS' and $tops
        ${bars}=    Execute Script    mobile: getSystemBars
        ${bar}=    Evaluate    $bars['statusBar']['height'] if $bars['statusBar']['visible'] else 0
        ${y}=    Evaluate    min(${y}, (${bar} + min($tops)) // 2)
    END
    Execute Script    mobile: clickGesture    x=${{int(${w} * 0.5)}}    y=${y}

Tappable Bottom Edge
    [Documentation]    The lowest y a tap reaches the app at: above a three-button navigation bar, which
    ...                takes taps over the app's edge-to-edge window.
    ${height}=    Get Window Height
    ${bars}=    Execute Script    mobile: getSystemBars
    ${nav}=    Set Variable    ${bars}[navigationBar]
    ${bottom}=    Evaluate    min($height * 0.95, $nav['y']) if $nav['visible'] and $nav['y'] > 0 else $height * 0.95
    RETURN    ${bottom}

Sheet Handle Tops
    ${handles}=    Get Webelements    ${SHEET_HANDLE}
    ${tops}=    Evaluate    [e.location['y'] for e in $handles]
    RETURN    ${tops}

Open Deeplink Cold
    [Documentation]    Fires the link at a stopped app, so it cold-starts on it (Linking.getInitialURL).
    [Arguments]    ${url}
    Drain Nav Log
    Terminate Application    ${ANDROID_PACKAGE}
    Open Deeplink    ${url}

Adb
    [Documentation]    For what the Appium session cannot do. Needs adb on the machine that runs Robot.
    [Arguments]    @{args}
    @{target}=    Set Variable If    $ANDROID_UDID    ${{ ['-s', $ANDROID_UDID] }}    ${{ [] }}
    ${result}=    Run Process    adb    @{target}    @{args}
    Should Be Equal As Integers    ${result.rc}    0    adb ${args} failed: ${result.stderr}
    RETURN    ${result.stdout}

Deny Camera Permission
    [Documentation]    Revoking kills the app; relaunch it after. user-fixed is "Don't ask again", so the
    ...                app gets a denial without a system dialog (pm set-permission-flags needs Android 11+).
    Adb    shell    pm    revoke    ${ANDROID_PACKAGE}    android.permission.CAMERA
    ${fixed}=    Run Keyword And Return Status
    ...    Adb    shell    pm    set-permission-flags    ${ANDROID_PACKAGE}    android.permission.CAMERA    user-fixed
    Skip If    not ${fixed}
    ...    This Android version cannot pre-deny the camera (pm set-permission-flags), so the app would get a permission dialog instead of a denial.

Require Camera Permission Control
    No Operation

Grant Camera Permission
    Run Keyword And Ignore Error
    ...    Adb    shell    pm    clear-permission-flags    ${ANDROID_PACKAGE}    android.permission.CAMERA    user-fixed
    Adb    shell    pm    grant    ${ANDROID_PACKAGE}    android.permission.CAMERA

Screen Should Be Capture Protected
    [Documentation]    FLAG_SECURE on the app's window is what blacks out screenshots and recordings.
    ${secure}=    App Window Has Flag Secure
    Should Be True    ${secure}    No ${ANDROID_PACKAGE} window has FLAG_SECURE. A build made with DISABLE_SCREEN_CAPTURE_PREVENTION never has it.

Screen Should Not Be Capture Protected
    ${secure}=    App Window Has Flag Secure
    Should Not Be True    ${secure}    A ${ANDROID_PACKAGE} window still has FLAG_SECURE.

App Window Has Flag Secure
    [Documentation]    AOSP prints the window flags by name (fl=... SECURE ...); Samsung prints them as
    ...                hex (fl=81812100), where FLAG_SECURE is 0x2000.
    ${windows}=    Adb    shell    dumpsys    window    ${ANDROID_PACKAGE}
    ${secure}=    Evaluate
    ...    any(t == 'SECURE' or (re.fullmatch(r'(0x)?[0-9a-fA-F]+', t) is not None and int(t, 16) & 0x2000 != 0) for flags in re.findall(r'\\bfl=(.*)', $windows) for t in flags.split())
    ...    modules=re
    RETURN    ${secure}

Set Network Offline
    Execute Script    mobile: setConnectivity    wifi=${False}    data=${False}

Set Network Online
    Execute Script    mobile: setConnectivity    wifi=${True}    data=${True}

Enroll Biometrics
    [Documentation]    An emulator enrols a fingerprint only through the Settings screen-lock flow, which
    ...                this harness does not drive; a device enrolled beforehand still runs biometric cases.
    # Skip before the case raises the system prompt, which would cover the app for its teardown.
    Skip If    not $ANDROID_UDID.startswith('emulator-')
    ...    A physical Android device cannot be fed a fingerprint from the host.

Match Biometric
    [Documentation]    Emulator only: touches with fingerprint 1. A touch with no prompt up is ignored.
    Skip If    not $ANDROID_UDID.startswith('emulator-')
    ...    A physical Android device cannot be fed a fingerprint from the host.
    Adb    emu    finger    touch    1

Rows With Prefix
    [Documentation]    Every element whose testID begins with ${prefix}. See the iOS twin: there a
    ...                predicate replaces the xpath for speed; UiAutomator2 handles the xpath fine.
    [Arguments]    ${prefix}
    RETURN    xpath=//*[starts-with(@resource-id,'${prefix}') or starts-with(@content-desc,'${prefix}')]

Reset Frame Stats
    [Documentation]    Stress readings: frame counters restart from zero, so Read Frame Stats covers only
    ...                what ran since.
    Android Reset Frame Stats

Read Frame Stats
    ${stats}=    Android Frame Stats
    RETURN    ${stats}

Read Memory Kb
    ${kb}=    Android Memory Pss Kb
    RETURN    ${kb}

Cold Start Ms
    [Documentation]    Force-stops the app and times a cold launch; relaunch through Relaunch Pera after.
    ${ms}=    Android Cold Start Ms    ${ANDROID_ACTIVITY}
    RETURN    ${ms}

Read Cpu Pct
    ${pct}=    Android Cpu Pct
    RETURN    ${pct}

Clear Crash Log
    Android Clear Crash Log

Read Crash Evidence
    ${events}=    Android Crash Events
    RETURN    ${events}
