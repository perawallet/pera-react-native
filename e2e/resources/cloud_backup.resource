*** Settings ***
Documentation       Cloud Backup keywords. The feature is gated on the enable_cloud_backup flag, which
...                 defaults off; the only on-device way in is the Debug Tools override screen.
...                 Container testIDs (PWView, PWScreen, raw Pressable) carry no accessibility label,
...                 so they are matched on resource-id (Android) or name (iOS) instead of
...                 accessibility_id.
Library             Collections
Library             String
Resource            app.resource
Resource            backup.resource
Resource            feature_flags.resource


*** Variables ***
${BACKEND_KEYED}                    %{PERA_E2E_BACKEND_KEYED=}
# Mirrors VERIFICATION_WORD_COUNT in useCloudBackupVerifyScreen.ts.
${CB_QUIZ_ITEMS}                    3

${MENU_SETTINGS_BUTTON}             tid=menu_settings_button
${CB_SETTINGS_ROW}                  tid=settings_item_cloud_backup

${CB_INTRO_SCREEN}                  tid=cloud_backup_intro_screen
${CB_INTRO_STEPS}                   tid=cloud_backup_intro_steps
${CB_INTRO_CONTINUE}                tid=cloud_backup_intro_continue_button
${CB_SCREEN}                        tid=cloud_backup_screen
${CB_SETUP_OPTION}                  tid=cloud_backup_setup_option
${CB_RESTORE_OPTION}                tid=cloud_backup_restore_option
# Whichever screen the Settings row lands on: intro (first visit), choice, or overview (configured).
${CB_ENTRY_ANY}                     xpath=//*[@resource-id='cloud_backup_intro_screen' or @name='cloud_backup_intro_screen' or @resource-id='cloud_backup_screen' or @name='cloud_backup_screen' or @resource-id='cloud_backup_overview_screen' or @name='cloud_backup_overview_screen']

${CB_SETUP_SCREEN}                  tid=cloud_backup_setup_screen
${CB_SETUP_CHECKBOX}                tid=cloud_backup_setup_checkbox
${CB_SETUP_PROCEED}                 tid=cloud_backup_setup_proceed_button

${CB_VERIFY_SCREEN}                 tid=cloud_backup_verify_screen
${CB_VERIFY_PROCEED}                tid=cloud_backup_verify_proceed_button
# BackupQuizItem's label has no testID; matched on backup.verification.select_word (English).
${QUIZ_LABEL_ANY}                   xpath=//*[starts-with(@text,'Select word #') or (starts-with(@label,'Select word #') and @accessible='true')]
# Any item's option, whatever word it carries: the handle for "the quiz has finished drawing".
${QUIZ_OPTION_ANY}                  xpath=//*[(starts-with(@resource-id,'cloud_backup_verify_item_') and contains(@resource-id,'_option_')) or (starts-with(@name,'cloud_backup_verify_item_') and contains(@name,'_option_'))]
# The toast carries no testID; matched on cloud_backup.verify.error_message (English).
${CB_VERIFY_WRONG_TOAST}            xpath=//*[contains(@text,'Incorrect selection') or contains(@label,'Incorrect selection') or contains(@name,'Incorrect selection')]

${CB_STORE_KEY_SCREEN}              tid=cloud_backup_store_encryption_key_screen
${CB_STORE_KEY_CHECKBOX}            tid=cloud_backup_store_encryption_key_checkbox
${CB_STORE_KEY_ENABLE}              tid=cloud_backup_store_encryption_key_enable_button
# The id sits on the field's container: on the key's own PWText getTestProps would replace the key with the id.
${CB_ENCRYPTION_KEY_FIELD_ID}       cloud_backup_encryption_key_field

${CB_OVERVIEW_SCREEN}               tid=cloud_backup_overview_screen
${CB_OVERVIEW_ACCOUNTS}             tid=cloud_backup_overview_accounts
${CB_OVERVIEW_CONTACTS}             tid=cloud_backup_overview_contacts
${CB_OVERVIEW_PASSKEYS}             tid=cloud_backup_overview_passkeys
${CB_OVERVIEW_CREDENTIAL_ADDRESS}   tid=cloud_backup_overview_credential_address
${CB_OVERVIEW_SYNC_DEVICES}         tid=cloud_backup_overview_sync_devices
${CB_OVERVIEW_TURN_OFF}             tid=cloud_backup_overview_turn_off
# TurnOffBackupSheet passes no testIDs, so its "Turn Off Backup" option is matched on its English title.
${CB_TURN_OFF_OPTION}               xpath=//*[@text='Turn Off Backup' or @label='Turn Off Backup']
${CB_TURN_OFF_CONFIRM}              tid=confirm_turn_off_backup_confirm
# The sheet's at-risk layout, shown instead of the plain confirmation while a funded account has
# only Pera's copy of its phrase.
${CB_AT_RISK_SUMMARY}               tid=confirm_turn_off_backup_at_risk_summary
${CB_AT_RISK_BACK_UP_FIRST}         tid=confirm_turn_off_backup_back_up_first
${CB_AT_RISK_TURN_OFF_ANYWAY}       tid=confirm_turn_off_backup_turn_off_anyway
${CB_AT_RISK_CANCEL}                tid=confirm_turn_off_backup_cancel

${CB_ACCOUNTS_SCREEN}               tid=cloud_backup_accounts_screen
${CB_CONTACTS_SCREEN}               tid=cloud_backup_contacts_screen
${CB_PASSKEYS_SCREEN}               tid=cloud_backup_passkeys_screen
# The row id carries the address; the Back Up button shares the prefix, so it is excluded.
${CB_ACCOUNT_ROW_ANY}               xpath=//*[(starts-with(@resource-id,'cloud_backup_account_') and not(contains(@resource-id,'_back_up'))) or (starts-with(@name,'cloud_backup_account_') and not(contains(@name,'_back_up')))]
${CB_RESTORE_SHEET_MANUAL}          tid=cloud_backup_restore_sheet_manual
${CB_RESTORE_KEY_INPUT}             tid=cloud_backup_restore_key_input
${CB_RESTORE_KEY_BUTTON}            tid=cloud_backup_restore_key_button
${CB_RESTORE_PASSPHRASE_CONTINUE}   tid=cloud_backup_restore_passphrase_continue
${CB_RESTORE_ACCOUNTS_SCREEN}       tid=cloud_backup_restore_accounts_screen
${CB_RESTORE_ACCOUNTS_OR_PIN}       xpath=//*[@resource-id='cloud_backup_restore_accounts_screen' or @name='cloud_backup_restore_accounts_screen' or @resource-id='numpad_key_1' or @name='numpad_key_1']
${CB_RESTORE_ACCOUNTS_SELECTED}     tid=cloud_backup_restore_accounts_selected
${CB_RESTORE_ACCOUNT_ROW_ANY}       xpath=//*[starts-with(@resource-id,'cloud_backup_restore_accounts_item_') or starts-with(@name,'cloud_backup_restore_accounts_item_')]
${CB_ACCOUNT_BACK_UP}               tid=cloud_backup_account_back_up
${CB_ACCOUNT_BACKED_UP}             tid=backup_account_row_backed_up
${CB_ACCOUNT_NOT_BACKED_UP}         tid=backup_account_row_not_backed_up


*** Keywords ***
Skip Unless Backend Keyed
    [Documentation]    A correct quiz answer registers the backup, which needs a deviceId from the
    ...                backend; a build without BACKEND_API_KEY gets a 401 there and never leaves
    ...                the verify screen, which reads exactly like a missing element.
    Skip If    not $BACKEND_KEYED
    ...    Needs a build carrying BACKEND_API_KEY; set PERA_E2E_BACKEND_KEYED=1 when the build has one.

Open Cloud Backup
    [Documentation]    Settings row, turning the flag on first when the row is not offered.
    Open Settings
    # Android lists only the rows on screen, so a row below the fold reads as not offered.
    ${offered}=    Run Keyword And Return Status    Scroll Until Present    ${CB_SETTINGS_ROW}
    IF    not ${offered}
        Enable Cloud Backup Flag
        Open Settings
        ${offered}=    Run Keyword And Return Status    Scroll Until Present    ${CB_SETTINGS_ROW}
    END
    Should Be True    ${offered}
    ...    The Cloud Backup row is still missing from Settings with enable_cloud_backup overridden on.
    Scroll Until Tappable    ${CB_SETTINGS_ROW}
    Tap    ${CB_SETTINGS_ROW}
    Wait Until Page Contains Element    ${CB_ENTRY_ANY}    timeout=20s

Enable Cloud Backup Flag
    Turn On Feature Flag    enable_cloud_backup

Start At Choice
    [Documentation]    The set-up-or-restore screen with no backup configured. A configured backup is
    ...                turned off first (local only; the remote backup stays).
    Open Cloud Backup
    ${configured}=    Run Keyword And Return Status    Page Should Contain Element    ${CB_OVERVIEW_SCREEN}
    IF    ${configured}    Turn Off Cloud Backup
    Tap If Present    ${CB_INTRO_CONTINUE}
    Wait Until Page Contains Element    ${CB_SETUP_OPTION}    timeout=20s

Turn Off Cloud Backup
    Open Turn Off Confirmation
    Wait Until Settled    ${CB_TURN_OFF_CONFIRM}
    Tap    ${CB_TURN_OFF_CONFIRM}
    Wait Until Page Contains Element    ${CB_SCREEN}    timeout=20s

Open Turn Off Confirmation
    [Documentation]    From the overview through the "Turn Off Backup" choice to the confirmation sheet,
    ...                whichever layout it takes.
    Swipe Until In View    ${CB_OVERVIEW_TURN_OFF}
    Tap    ${CB_OVERVIEW_TURN_OFF}
    Wait Until Settled    ${CB_TURN_OFF_OPTION}
    Tap    ${CB_TURN_OFF_OPTION}

Start At Setup Passphrase
    Start At Choice
    Tap    ${CB_SETUP_OPTION}
    Wait Until Page Contains Element    ${CB_SETUP_SCREEN}    timeout=30s

Start At Verify Quiz
    [Documentation]    Keeps the passphrase the setup screen showed in the test variable
    ...                ${CB_QUIZ_WORDS} for Answer Verify Quiz. Not returned: a caller's assignment
    ...                and arguments would log the words. The read runs at log level NONE.
    Start At Setup Passphrase
    ${level}=    Set Log Level    NONE
    TRY
        @{words}=    Read Passphrase
        Set Test Variable    \${CB_QUIZ_WORDS}    ${words}
    FINALLY
        Set Log Level    ${level}
    END
    Proceed To Verify Quiz

Proceed To Verify Quiz
    Acknowledge Passphrase
    Tap    ${CB_SETUP_PROCEED}
    Wait Until Page Contains Element    ${CB_VERIFY_SCREEN}    timeout=20s
    # The screen's container arrives before its items draw their options, and the first thing a
    # case does is read the options off an item. Returning on the container alone handed back an
    # item carrying nothing, which the reader can only report as "the quiz offers no alternative".
    Wait Until Page Contains Element    ${QUIZ_OPTION_ANY}    timeout=20s

Start At Store Key
    Start At Verify Quiz
    Answer Verify Quiz
    Tap    ${CB_VERIFY_PROCEED}
    Wait Until Page Contains Element    ${CB_STORE_KEY_SCREEN}    timeout=25s

Start At Overview
    [Documentation]    A configured backup's overview, activating one first if the device has none.
    Open Cloud Backup
    ${configured}=    Run Keyword And Return Status    Page Should Contain Element    ${CB_OVERVIEW_SCREEN}
    IF    ${configured}    RETURN
    Start At Store Key
    Acknowledge Store Key
    Tap    ${CB_STORE_KEY_ENABLE}
    Wait Until Page Contains Element    ${CB_OVERVIEW_SCREEN}    timeout=30s

Start With Fresh Backup Credentials
    [Documentation]    Activates a backup whose words and key this case has just read, whatever the
    ...                device held before (Start At Choice turns an existing one off), and keeps them
    ...                in the test variables ${CB_RESTORE_WORDS} and ${CB_RESTORE_KEY} for Restore
    ...                Manually. Together they restore the backup, so they are not returned (a
    ...                caller's assignment logs what it receives), and every step holding them runs
    ...                at log level NONE (Answer Verify Quiz sets that itself).
    Start At Setup Passphrase
    ${level}=    Set Log Level    NONE
    TRY
        @{words}=    Read Passphrase
        Set Test Variable    \${CB_RESTORE_WORDS}    ${words}
        Set Test Variable    \${CB_QUIZ_WORDS}    ${words}
    FINALLY
        Set Log Level    ${level}
    END
    Proceed To Verify Quiz
    Answer Verify Quiz
    Tap    ${CB_VERIFY_PROCEED}
    Wait Until Page Contains Element    ${CB_STORE_KEY_SCREEN}    timeout=25s
    ${level}=    Set Log Level    NONE
    TRY
        ${key}=    Read Encryption Key
        Set Test Variable    \${CB_RESTORE_KEY}    ${key}
    FINALLY
        Set Log Level    ${level}
    END
    Acknowledge Store Key
    Tap    ${CB_STORE_KEY_ENABLE}
    Wait Until Page Contains Element    ${CB_OVERVIEW_SCREEN}    timeout=30s

Restore Manually
    [Documentation]    From the choice screen to the account selection, with the words and key Start
    ...                With Fresh Backup Credentials kept. Stops there: leaving the selection
    ...                discards the restore, so nothing is imported.
    Tap    ${CB_RESTORE_OPTION}
    Wait Until Settled    ${CB_RESTORE_SHEET_MANUAL}
    Tap    ${CB_RESTORE_SHEET_MANUAL}
    Wait Until Page Contains Element    tid=cloud_backup_restore_word_input_0    timeout=20s
    ${level}=    Set Log Level    NONE
    TRY
        Enter Restore Passphrase    ${CB_RESTORE_WORDS}
    FINALLY
        Set Log Level    ${level}
    END
    Dismiss Keyboard
    Tap    ${CB_RESTORE_PASSPHRASE_CONTINUE}
    Wait Until Page Contains Element    ${CB_RESTORE_KEY_INPUT}    timeout=20s
    Type Secret Exactly    ${CB_RESTORE_KEY_INPUT}    ${CB_RESTORE_KEY}    The backup encryption key
    Dismiss Keyboard
    Tap    ${CB_RESTORE_KEY_BUTTON}
    # Restore asks for the PIN when the wallet has one, after fetching the backup; checked straight
    # after the tap, the prompt is missed and the wait below runs out in front of it.
    Wait Until Page Contains Element    ${CB_RESTORE_ACCOUNTS_OR_PIN}    timeout=90s
    Unlock With Known Pins
    Wait Until Page Contains Element    ${CB_RESTORE_ACCOUNTS_SCREEN}    timeout=90s

Acknowledge Passphrase
    # Last row above the sticky footer: it never reaches the upper three quarters Swipe Until In View wants.
    Scroll Into View    cloud_backup_setup_checkbox
    Tap    ${CB_SETUP_CHECKBOX}

Acknowledge Store Key
    Scroll Into View    cloud_backup_store_encryption_key_checkbox
    Tap    ${CB_STORE_KEY_CHECKBOX}

Read Encryption Key
    [Documentation]    The key text that follows the field's container in one page source, read the way
    ...                Read Passphrase reads its words. The screen truncates the key on screen, so
    ...                this relies on the accessibility tree holding all of it. The first long
    ...                whitespace-free text is the key: labels have spaces, and an element's own id
    ...                (iOS may echo it as a label) starts with cloud_backup_. The caller holds
    ...                logging off.
    ${src}=    Get Source
    @{found}=    Get Regexp Matches    ${src}    (?s)${CB_ENCRYPTION_KEY_FIELD_ID}"(.*)    1
    Should Not Be Empty    ${found}    The encryption key field is not on the screen.
    @{texts}=    Get Regexp Matches    ${found}[0]    \\s(?:text|label|value)="([^"\\s]{16,})"    1
    # Not a FOR loop: its iteration values reach output.xml even at log level NONE. Through a lambda,
    # as before Python 3.12 a generator has its own scope and cannot see $texts.
    ${key}=    Evaluate    (lambda texts: next((t for t in texts if not t.startswith('cloud_backup_')), ''))($texts)
    IF    not $key
        Fail    The encryption key field exposes no key text, so a restore cannot be driven from it.
    END
    RETURN    ${key}

Should Be Enabled
    [Arguments]    ${locator}    ${expected}    ${msg}
    ${enabled}=    Get Element Attribute    ${locator}    enabled
    Should Be Equal As Strings    ${enabled}    ${expected}    msg=${msg}    values=False

Read Passphrase
    [Documentation]    The grid cell holds the testID and has no text of its own; the position number
    ...                and the word follow it as text nodes (siblings on Android, children on iOS,
    ...                where each text also appears twice, nested in itself). Walking one page source
    ...                in document order reads both trees the same way: the word is the second
    ...                distinct text after its cell. The words restore the backup, so the caller holds
    ...                logging off and does not pass them on as arguments.
    ${fetched}    ${src}=    Run Keyword And Ignore Error    Get Source
    IF    '${fetched}' != 'PASS'
        Fail    Could not read the page source to find the passphrase cells.
    END
    @{cells}=    Get Regexp Matches    ${src}    (?:resource-id|name)="passphrase_word_(\\d+)"    1
    @{cells}=    Remove Duplicates    ${cells}
    VAR    @{words}    @{EMPTY}
    FOR    ${n}    IN    @{cells}
        @{segment}=    Get Regexp Matches    ${src}    (?s)passphrase_word_${n}"((?:(?!passphrase_word_\\d+").)*)    1
        @{texts}=    Get Regexp Matches    ${segment}[0]    \\s(?:text|label)="([^"]+)"    1
        # Through a lambda: before Python 3.12 a comprehension has its own scope and cannot see $texts.
        ${word}=    Evaluate    (lambda texts: ([t for i, t in enumerate(texts) if i == 0 or t != texts[i - 1]] + ['', ''])[1])($texts)
        Append To List    ${words}    ${word}
    END
    RETURN    @{words}

Passphrase Cells Should Be Readable Words
    [Documentation]    Every setup-screen cell reads back as a lowercase word. Reads and checks at log
    ...                level NONE and names only the failing cell positions, never a cell's text.
    ${level}=    Set Log Level    NONE
    TRY
        @{words}=    Read Passphrase
        ${count}=    Get Length    ${words}
        ${bad}=    Evaluate    [i + 1 for i, w in enumerate($words) if not re.fullmatch(r'[a-z]+', w)]
    FINALLY
        Set Log Level    ${level}
    END
    IF    ${count} != 12
        Fail    The encryption passphrase did not render 12 words; a partial key cannot decrypt the backup.
    END
    IF    $bad
        Fail    Passphrase cells ${bad} do not read as a word: the cell exposes an id, a number or nothing.
    END

Quiz Item
    [Arguments]    ${index}
    RETURN    tid=cloud_backup_verify_item_${index}

Asked Word Position
    [Documentation]    The "Select word #N" label drawn inside the item's container. Matched by position,
    ...                since the label follows the container in Android's source but precedes it in
    ...                iOS's, so a source-order match would take a neighbouring row's label there.
    [Arguments]    ${index}
    ${item}=    Quiz Item    ${index}
    ${box}=    Get Element Location    ${item}
    ${size}=    Get Element Size    ${item}
    @{labels}=    Get WebElements    ${QUIZ_LABEL_ANY}
    FOR    ${label}    IN    @{labels}
        ${at}=    Get Element Location    ${label}
        IF    ${box}[y] <= ${at}[y] < ${box}[y] + ${size}[height]
            ${text}=    Get Text    ${label}
            @{found}=    Get Regexp Matches    ${text}    Select word \\#(\\d+)    1
            IF    $found    RETURN    ${found}[0]
        END
    END
    Fail    Quiz item ${index} shows no "Select word #N" label.

Quiz Option Locator
    [Documentation]    The option under item ${index} that shows ${word}.
    ...
    ...                An option's testID carries its POSITION, not the word, and deliberately so:
    ...                the options are words from the recovery phrase, and a word in a testID
    ...                becomes a resource-id on Android - visible in the view hierarchy, in any
    ...                captured tree and in CI artifacts. So match on what the option displays.
    [Arguments]    ${index}    ${word}
    ${prefix}=    Set Variable    cloud_backup_verify_item_${index}_option_
    RETURN    xpath=//*[(starts-with(@resource-id,'${prefix}') or starts-with(@name,'${prefix}')) and (@text='${word}' or @label='${word}' or @name='${word}' or @resource-id='${word}' or .//*[@text='${word}' or @label='${word}' or @name='${word}'])]

Quiz Option At
    [Documentation]    The option sitting at ${position} under item ${index}, whatever it shows.
    [Arguments]    ${index}    ${position}
    ${id}=    Set Variable    cloud_backup_verify_item_${index}_option_${position}
    RETURN    xpath=//*[@resource-id='${id}' or @name='${id}']

Distractor Position For
    [Documentation]    Where item ${index} is offering something other than the word it asked for.
    ...
    ...                An option's testID carries its position and the word is only on the display,
    ...                so the word has to be matched, not read. Reading it back does not work: on
    ...                Android the option itself returns empty, and on iOS only some of the options
    ...                answer at all - which arrived as "the quiz offers no alternative", a claim
    ...                about what we could see rather than about what the app was showing.
    ...
    ...                The options draw a moment after the item scrolls in, so this keeps asking.
    [Arguments]    ${index}    ${correct}
    ${status}    ${position}=    Run Keyword And Ignore Error    Wait Until Keyword Succeeds    15s    1s
    ...    Position Not Showing The Asked Word    ${index}    ${correct}
    # Generic on purpose: the retry's own failure echoes the word through its arguments.
    IF    '${status}' != 'PASS'
        Fail    Item ${index} offers no alternative option.
    END
    RETURN    ${position}

Position Not Showing The Asked Word
    [Arguments]    ${index}    ${correct}
    ${prefix}=    Set Variable    cloud_backup_verify_item_${index}_option_
    @{options}=    Get WebElements
    ...    xpath=//*[starts-with(@resource-id,'${prefix}') or starts-with(@name,'${prefix}')]
    ${count}=    Get Length    ${options}
    # Every position looks wrong if the word cannot be matched at all, and this would then hand back
    # the correct answer - which the case can only report as the app having accepted a wrong one.
    ${asked}=    Quiz Option Locator    ${index}    ${correct}
    Page Should Contain Element    ${asked}
    ...    message=No option under item ${index} carries the word the quiz asked for, so nothing here can be called wrong.
    FOR    ${position}    IN RANGE    ${count}
        ${id}=    Set Variable    ${prefix}${position}
        ${other}=    Run Keyword And Return Status    Page Should Contain Element
        ...    xpath=//*[(@resource-id='${id}' or @name='${id}') and not(@text='${correct}' or @label='${correct}' or @name='${correct}' or .//*[@text='${correct}' or @label='${correct}' or @name='${correct}'])]
        IF    ${other}    RETURN    ${position}
    END
    Fail    Item ${index} offers nothing but the word it asked for, so answering it wrong proves nothing.

Answer Verify Quiz
    [Documentation]    Answers every item from the passphrase kept in ${CB_QUIZ_WORDS}. With
    ...                wrong_index, that one item gets a distractor instead; returns which option
    ...                that was, by position, so a failure can name it without naming a seed word.
    ...                Each item is answered once: selection is a style only, so a replaced answer
    ...                cannot be read back to confirm it took.
    ...
    ...                Runs at log level NONE and fails only with messages free of the words: the
    ...                option locators embed them, and a failure's text is recorded whatever the
    ...                level.
    [Arguments]    ${wrong_index}=${-1}
    VAR    ${wrong}    ${EMPTY}
    ${level}=    Set Log Level    NONE
    TRY
        FOR    ${i}    IN RANGE    ${CB_QUIZ_ITEMS}
            ${item}=    Quiz Item    ${i}
            Swipe Until In View    ${item}
            ${n}=    Asked Word Position    ${i}
            ${word}=    Get From List    ${CB_QUIZ_WORDS}    ${{int($n) - 1}}
            IF    ${i} == ${wrong_index}
                ${position}=    Distractor Position For    ${i}    ${word}
                ${option}=    Quiz Option At    ${i}    ${position}
                VAR    ${wrong}    item ${i}'s option ${position}
            ELSE
                ${option}=    Quiz Option Locator    ${i}    ${word}
            END
            ${picked}=    Run Keyword And Return Status    Pick Quiz Option    ${option}
            IF    not ${picked}
                Fail    Could not pick the answer for quiz item ${i}.
            END
        END
    FINALLY
        Set Log Level    ${level}
    END
    RETURN    ${wrong}

Pick Quiz Option
    [Arguments]    ${option}
    # The last item's options sit just above the sticky footer, below where Swipe Until In View settles.
    Scroll Until Tappable    ${option}
    Tap    ${option}

Account Row Should Declare Its Backup State
    Page Should Contain Element    ${CB_ACCOUNT_ROW_ANY}
    ...    message=The cloud-backup account list shows no account rows, so the wallet on this device is not offered for backup.
    ${backed_up}=    Run Keyword And Return Status    Page Should Contain Element    ${CB_ACCOUNT_BACKED_UP}
    ${not_backed_up}=    Run Keyword And Return Status    Page Should Contain Element    ${CB_ACCOUNT_NOT_BACKED_UP}
    Should Be True    ${backed_up} or ${not_backed_up}
    ...    msg=The account row shows neither backup indicator, so the screen does not say whether the account is protected.
    # DeviceAccountRow renders Back Up only when the account is not yet covered.
    IF    ${not_backed_up}
        Page Should Contain Element    ${CB_ACCOUNT_BACK_UP}
        ...    message=The account is marked not backed up but its row offers no Back Up action.
    END

Leave At Risk Case
    [Documentation]    The wallet this case funded is wiped with its backup, so later cases meet the plain
    ...                turn-off confirmation again.
    Capture Failure Screenshot
    IF    '${TEST STATUS}' != 'SKIP'    Reset To Fresh Wallet
