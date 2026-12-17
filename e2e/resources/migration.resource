*** Settings ***
Documentation       The Pera 6 upgrade: the migration simulator's data is planted on the device through
...                 the pera6-import fixture, the app is cold-started, and its import splash carries the
...                 accounts over. The accounts are the simulator's, and their addresses are the same on
...                 both platforms; only the names differ (platforms/*.resource).
Resource            accounts.resource


*** Variables ***
# FixtureCrypto.swift / FixtureCrypto.kt: one algo25 account and the three accounts of one HD wallet.
${PERA6_SINGLE_ADDRESS}         XTTT7F2O7RGDPFTXODIMCSWVZANVKJQC2JBJWSXUB33K6WP3CMBZQP6W5Q
@{PERA6_HD_ADDRESSES}           O6OZFJNSF6WPDQONEKJJDKKGGYOB7N3NOWRPXDBLSA6RPW6KQLEHBR6LPE
...                             DJ7DBUN42SQGKDGQL5D6ROEICUKQ7ARZUNI7VBVTT5RDDXRINOA24VUJB4
...                             LU4ZAJHNFKDL47OBE4K5XLZWEKYGV6BN4HT4R4OTONDHUTS6XTFJWXZIFE
${PERA6_IMPORT_FAILED}          tid=migration_splash_failure
${PERA6_PLANTED}                fixture:pera6-import
${PERA6_UNAVAILABLE}            fixture:pera6-import:unavailable
${PERA6_PLANT_FAILED}           fixture:pera6-import:failed
# Set once the suite has imported, so each case's setup only goes Home after the first.
${PERA6_IMPORTED}               ${False}


*** Keywords ***
Ensure Pera 6 Data Imported
    [Documentation]    Every case's setup. The first one runs the whole upgrade; the others only go Home,
    ...                and a case run alone still does the upgrade first.
    Skip If    not ${PERA6_SUPPORTED}    ${PERA6_UNSUPPORTED_REASON}
    IF    ${PERA6_IMPORTED}
        Go Home
        RETURN
    END
    Start With Pera 6 Data
    VAR    ${PERA6_IMPORTED}    ${True}    scope=SUITE

Start With Pera 6 Data
    [Documentation]    An upgrader has no Pera 7 account yet: remove every account, plant the Pera 6 data
    ...                (this also turns the import's remote flag on, which Remove All would have cleared),
    ...                cold-start, and wait out the splash.
    Remove All Accounts
    Plant Pera 6 Data
    Restart Pera
    Wait For Pera 6 Import
    Wait Clear Of Startup Prompts

Plant Pera 6 Data
    Drain Nav Log
    Open Deeplink    ${FIXTURE_URL}?name=pera6-import&run=${{time.time_ns()}}
    ${label}=    Wait For Any Nav Snapshot
    ...    ${PERA6_PLANTED}    ${PERA6_UNAVAILABLE}    ${PERA6_PLANT_FAILED}    timeout=60
    # The device log could not be read: give the native writes time to finish, and let the
    # import wait say whether they did.
    IF    $label is None
        Sleep    10s
        RETURN
    END
    Skip If    $label == $PERA6_UNAVAILABLE    This build has no migration dev tools, so it cannot plant Pera 6 data.
    Should Be Equal    ${label}    ${PERA6_PLANTED}
    ...    msg=The migration simulator failed to plant the Pera 6 data (${label}); the app log has the native error.

Wait For Pera 6 Import
    [Documentation]    The splash imports and closes itself about 3s after it succeeds; on failure it stays
    ...                up. Either Home or the failure message ends the wait.
    FOR    ${_}    IN RANGE    240
        ${home}=    Run Keyword And Return Status    Page Should Contain Element    ${MENU_TAB}
        IF    ${home}    RETURN
        ${failed}=    Run Keyword And Return Status    Page Should Contain Element    ${PERA6_IMPORT_FAILED}
        IF    ${failed}    Fail    The Pera 6 import failed on the splash.
        Sleep    0.5s
    END
    Fail    The Pera 6 import neither reached Home nor failed within two minutes.

Switcher Should List
    [Documentation]    The open account switcher has a row for each address and shows each name.
    [Arguments]    ${addresses}    ${names}
    Open Account Switcher
    FOR    ${address}    IN    @{addresses}
        Wait Until Page Contains Element    ${{ 'tid=account_switcher_row_' + $address }}    timeout=20s
    END
    FOR    ${name}    IN    @{names}
        Page Should Contain Text    ${name}
    END
    Close Account Switcher

Pera 6 Cleanup
    [Documentation]    Suite teardown: the flag override and the legacy data go, so no later suite launches
    ...                into the import splash, and the wallet is back to the one every suite expects.
    Run Keyword And Ignore Error    Load Fixture    pera6-reset
    Reset To Fresh Wallet
