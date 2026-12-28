*** Settings ***
Documentation       Cloud Backup on Android and iOS from one suite. Each case walks to its own starting
...                 point (choice screen, passphrase, quiz, store-key or overview), turning an existing
...                 backup off or activating one as needed, so any case runs alone. Fund-free.
...                 Cases tagged needs-backend need a build carrying BACKEND_API_KEY and skip unless
...                 PERA_E2E_BACKEND_KEYED is set.
Resource            ../resources/cloud_backup.resource

Suite Setup         Start Pera With Wallet
# A backup left on makes later suites' deletions ask about the cloud copy too; removing every
# account clears it with the rest of the app's stores.
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           cloud-backup


*** Test Cases ***
Intro Lists The Steps And Continues To The Choice
    [Documentation]    The intro shows only until it is first continued past; afterwards the row opens
    ...                the choice screen directly, so this skips on a device that has seen it.
    [Tags]    id:cloud-backup.entry.intro    p1    env-limited
    Open Cloud Backup
    ${intro}=    Run Keyword And Return Status    Page Should Contain Element    ${CB_INTRO_SCREEN}
    Skip If    not ${intro}    The Cloud Backup intro was already seen on this device.
    Page Should Contain Element    ${CB_INTRO_STEPS}
    Tap    ${CB_INTRO_CONTINUE}
    Wait Until Page Contains Element    ${CB_SETUP_OPTION}    timeout=20s

Choice Offers Both Set Up And Restore
    [Tags]    id:cloud-backup.choice.options    p1
    Start At Choice
    Page Should Contain Element    ${CB_SCREEN}
    Page Should Contain Element    ${CB_RESTORE_OPTION}
    ...    message=The restore route is missing, stranding anyone with an existing backup.

Every Encryption Passphrase Word Is Readable
    [Documentation]    The id sits on the grid cell, whose own text is empty. If it moved onto the word's
    ...                PWText, getTestProps would overwrite the word with the id and every cell would
    ...                read back as an id while the screen still looks right.
    [Tags]    id:cloud-backup.setup.passphrase-readable    p1    smoke-secrets
    Start At Setup Passphrase
    Passphrase Cells Should Be Readable Words

Proceed Stays Disabled Until The Passphrase Is Acknowledged
    [Tags]    id:cloud-backup.setup.proceed-gated    p2    integration-covered
    Start At Setup Passphrase
    Should Be Enabled    ${CB_SETUP_PROCEED}    false
    ...    Proceed was enabled before the "I saved it" checkbox was ticked.

Acknowledging The Passphrase Unlocks Proceed To The Quiz
    [Tags]    id:cloud-backup.setup.acknowledge    p2    integration-covered
    Start At Setup Passphrase
    Acknowledge Passphrase
    Should Be Enabled    ${CB_SETUP_PROCEED}    true
    ...    Proceed stayed disabled after the acknowledgement checkbox was ticked.
    Tap    ${CB_SETUP_PROCEED}
    Wait Until Page Contains Element    ${CB_VERIFY_SCREEN}    timeout=20s

Verify Quiz Asks For Words And Gates Proceed
    [Documentation]    Without the before-state, "enabled after answering" would also pass on a build
    ...                whose Proceed is always enabled.
    [Tags]    id:cloud-backup.verify.gated    p1
    Start At Verify Quiz
    Should Be Enabled    ${CB_VERIFY_PROCEED}    false
    ...    The verify Proceed button was enabled before any word was chosen.
    FOR    ${i}    IN RANGE    ${CB_QUIZ_ITEMS}
        ${item}=    Quiz Item    ${i}
        Swipe Until In View    ${item}
        Asked Word Position    ${i}
    END

Answering Every Word Correctly Unlocks Proceed
    [Tags]    id:cloud-backup.verify.correct    p2    integration-covered
    Start At Verify Quiz
    Answer Verify Quiz
    Should Be Enabled    ${CB_VERIFY_PROCEED}    true
    ...    Proceed stayed disabled after every word was answered from the passphrase the app showed.

A Wrong Word Is Refused On Submit
    [Documentation]    Proceed is enabled once every item has an answer, right or wrong; correctness is
    ...                checked on submit. The toast is the positive proof: "still on verify" alone also
    ...                describes a submit that never fired. Refused before registration, so this
    ...                needs no backend key.
    [Tags]    id:cloud-backup.verify.wrong-word    p1    smoke-secrets
    Start At Verify Quiz
    ${wrong}=    Answer Verify Quiz    wrong_index=0
    Tap    ${CB_VERIFY_PROCEED}
    Wait Until Page Contains Element    ${CB_VERIFY_WRONG_TOAST}    timeout=5s
    ...    error=Submitting ${wrong}, which is not the word the quiz asked for, showed no "Incorrect selection" feedback.
    Page Should Contain Element    ${CB_VERIFY_SCREEN}
    ...    message=Submitting ${wrong}, which is not the word the quiz asked for, left the verify screen.
    Page Should Not Contain Element    ${CB_STORE_KEY_SCREEN}
    ...    message=A wrong quiz answer advanced to the store-encryption-key screen.

Enabling The Backup Lands On The Overview
    [Documentation]    Enable persists the key to the keystore and marks the backup configured; it
    ...                uploads nothing, so no cloud account is needed.
    [Tags]    id:cloud-backup.enable.overview    p1    needs-backend
    Skip Unless Backend Keyed
    Start At Store Key
    Should Be Enabled    ${CB_STORE_KEY_ENABLE}    false
    ...    Enable was active before the encryption key was acknowledged.
    Acknowledge Store Key
    Should Be Enabled    ${CB_STORE_KEY_ENABLE}    true
    ...    Enable stayed disabled after the acknowledgement was ticked.
    Tap    ${CB_STORE_KEY_ENABLE}
    Wait Until Page Contains Element    ${CB_OVERVIEW_SCREEN}    timeout=30s

Overview Lists Every Category Of Protected Data
    [Tags]    id:cloud-backup.overview.categories    p1    needs-backend
    Skip Unless Backend Keyed
    Start At Overview
    Page Should Contain Element    ${CB_OVERVIEW_ACCOUNTS}    message=The overview offers no Accounts row.
    Page Should Contain Element    ${CB_OVERVIEW_CONTACTS}    message=The overview offers no Contacts row.
    Page Should Contain Element    ${CB_OVERVIEW_PASSKEYS}    message=The overview offers no Passkeys row.
    Swipe Until In View    ${CB_OVERVIEW_CREDENTIAL_ADDRESS}
    Swipe Until In View    ${CB_OVERVIEW_SYNC_DEVICES}
    Swipe Until In View    ${CB_OVERVIEW_TURN_OFF}

Accounts Row Lists This Device's Wallet With Its Backup State
    [Tags]    id:cloud-backup.overview.accounts    p1    needs-backend
    Skip Unless Backend Keyed
    Start At Overview
    Tap    ${CB_OVERVIEW_ACCOUNTS}
    Wait Until Page Contains Element    ${CB_ACCOUNTS_SCREEN}    timeout=20s
    Account Row Should Declare Its Backup State

Contacts Row Opens The Contact List
    [Tags]    id:cloud-backup.overview.contacts    p2    needs-backend
    Skip Unless Backend Keyed
    Start At Overview
    Tap    ${CB_OVERVIEW_CONTACTS}
    Wait Until Page Contains Element    ${CB_CONTACTS_SCREEN}    timeout=20s

Passkeys Row Opens The Passkey List
    [Tags]    id:cloud-backup.overview.passkeys    p2    needs-backend
    Skip Unless Backend Keyed
    Start At Overview
    Tap    ${CB_OVERVIEW_PASSKEYS}
    Wait Until Page Contains Element    ${CB_PASSKEYS_SCREEN}    timeout=20s

Active Backup Survives An App Restart
    [Documentation]    Landing on the intro or choice screen instead would walk the user through
    ...                generating a second key, orphaning the first backup.
    [Tags]    id:cloud-backup.overview.persists    p1    needs-backend
    Skip Unless Backend Keyed
    Start At Overview
    Restart Pera
    Open Cloud Backup
    Page Should Contain Element    ${CB_OVERVIEW_SCREEN}
    ...    message=Re-entering Cloud Backup after a restart did not land on the overview, so the activation did not persist.

Turning Off Returns To The Choice
    [Documentation]    Turning off is local: the remote backup stays, and the row opens the choice again.
    [Tags]    id:cloud-backup.turn-off.local    p1    needs-backend
    Skip Unless Backend Keyed
    Start At Overview
    Turn Off Cloud Backup
    Wait Until Page Contains Element    ${CB_SETUP_OPTION}    timeout=20s
    Open Cloud Backup
    Wait Until Page Contains Element    ${CB_SETUP_OPTION}    timeout=20s
    Page Should Not Contain Element    ${CB_OVERVIEW_SCREEN}
    ...    message=Re-entering Cloud Backup after turning it off still shows the overview.

Restore With Passphrase And Key Lists The Backed Up Account
    [Documentation]    Backs up with words and a key read off the screen, turns the local backup off and
    ...                restores from those credentials as another device would. It stops at the account
    ...                selection, whose rows come from the remote backup: the account is already in the
    ...                wallet, so importing it proves nothing more. After the cases that share this wallet, as it leaves the
    ...                backup off.
    [Tags]    id:cloud-backup.restore.passphrase-and-key    p1    needs-backend    smoke-secrets
    Skip Unless Backend Keyed
    Start With Fresh Backup Credentials
    Turn Off Cloud Backup
    Restore Manually
    Tap    ${CB_RESTORE_ACCOUNTS_SELECTED}
    # The footer can cover the first row, and Android lists only what is on screen.
    ${listed}=    Run Keyword And Return Status    Scroll Until Present    ${CB_RESTORE_ACCOUNT_ROW_ANY}
    Should Be True    ${listed}
    ...    The restore's account selection lists no account from the backup.

Turning Off Warns About An Account Only The Cloud Protects
    [Documentation]    A funded account with no phrase backup of its own is what the backup alone keeps
    ...                safe, so the confirmation lists it and offers to back it up first instead of the
    ...                plain confirm. Needs the funded wallet the backup suite builds, and resets to a
    ...                fresh one so no later case meets this layout. Skips before wiping anything.
    [Tags]    id:cloud-backup.turn-off.at-risk    p1    needs-backend    needs-funded    excludefromci    smoke-secrets
    [Timeout]    10 minutes
    [Teardown]    Leave At Risk Case
    Skip Unless Backend Keyed
    Start With Wallet Needing Backup
    Start At Overview
    Open Turn Off Confirmation
    Wait Until Page Contains Element    ${CB_AT_RISK_BACK_UP_FIRST}    timeout=60s
    ...    error=The turn-off confirmation did not list the funded account that has no phrase backup.
    Page Should Contain Element    ${CB_AT_RISK_SUMMARY}
    Page Should Contain Element    ${CB_AT_RISK_TURN_OFF_ANYWAY}
    Page Should Contain Element    ${CB_AT_RISK_CANCEL}
    Page Should Not Contain Element    ${CB_TURN_OFF_CONFIRM}
    ...    message=The plain confirmation showed although a funded account has no phrase backup.
    Tap    ${CB_AT_RISK_BACK_UP_FIRST}
    Wait Until Page Contains Element    ${BACKUP_INFO_CONTINUE}    timeout=20s
    ...    error=Back up first did not open the phrase backup for the account.
