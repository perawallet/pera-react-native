*** Settings ***
Documentation       The Pera 6 upgrade on a device: Pera 6 data is on the device when the app starts, the
...                 import splash carries it over, and the accounts and their names are there. The data is
...                 the migration simulator's; see resources/migration.resource.
Resource            ../resources/migration.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Run Keywords    Pera 6 Cleanup    AND    Close Pera
Test Setup          Ensure Pera 6 Data Imported
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           migration


*** Test Cases ***
Pera 6 Single Account Comes Through
    [Tags]    id:migration.pera6.single-account    p0
    Switcher Should List    ${{ [$PERA6_SINGLE_ADDRESS] }}    ${{ [$PERA6_SINGLE_NAME] }}

Pera 6 HD Wallet Accounts Come Through
    [Tags]    id:migration.pera6.hd-wallet    p0
    Switcher Should List    ${PERA6_HD_ADDRESSES}    ${PERA6_HD_NAMES}

Imported Accounts Show A Portfolio
    [Documentation]    Pera 6 stores no balances; Pera 7 loads them after the import, and the simulator's
    ...                addresses are unfunded, so this reads the value rather than expecting an amount.
    [Tags]    id:migration.pera6.portfolio    p1
    Wait Until Page Contains Element    ${ACCOUNT_PORTFOLIO}    timeout=40s
    Displayed Number Should Be At Least    portfolio_primary_value    ${0}

Imported Accounts Survive A Restart Without The Import Again
    [Tags]    id:migration.pera6.restart-keeps-accounts    p1
    Relaunch Pera
    Page Should Not Contain Element    ${PERA6_IMPORT_FAILED}
    Switcher Should List    ${PERA6_HD_ADDRESSES}    ${PERA6_HD_NAMES}
