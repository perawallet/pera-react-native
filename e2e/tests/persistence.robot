*** Settings ***
Documentation       Settings and wallet state survive a cold restart. Each case puts back what it changed;
...                 the suite still ends on a fresh wallet because one case removes every account.
Resource            ../resources/persistence.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           persistence


*** Test Cases ***
Theme Survives A Restart
    [Tags]    id:persistence.theme.restart    p1
    Select Theme    dark
    Theme Should Be Selected    dark
    Relaunch Pera
    Open Settings
    Open Theme Settings
    Theme Should Be Selected    dark
    [Teardown]    Restore System Theme

Currency Survives A Restart
    [Tags]    id:persistence.currency.restart    p1
    Open Settings
    Open Currency Settings
    Select Currency    EUR
    Relaunch Pera
    Open Settings
    Open Currency Settings
    Main Currency Should Be    EUR
    [Teardown]    Restore Usd

Pinned Launch Account Opens After A Restart
    [Tags]    id:persistence.launch-account.restart    p1
    Ensure Two Accounts
    Open Account Switcher
    @{addresses}=    Switcher Addresses
    Pin Launch Account    ${addresses}[0]
    Go Home
    Open Account Switcher
    ${row}=    Switcher Row    ${addresses}[1]
    Tap    ${row}
    Wait Until Switcher Closed
    Receive Should Show Address    ${addresses}[1]
    Relaunch Pera
    Receive Should Show Address    ${addresses}[0]
    [Teardown]    Unpin Launch Account

Account Name Survives A Restart
    [Tags]    id:persistence.account-name.restart    p1    smoke-core
    # A fixed name could already be there from an earlier run and pass without a save.
    ${name}=    Evaluate    f"E2E {random.randint(10000, 99999)}"    modules=random
    ${previous}=    Rename Selected Account    ${name}
    VAR    ${ORIGINAL_ACCOUNT_NAME}    ${previous}    scope=TEST
    Relaunch Pera
    Go Home
    Account Name Should Be    ${name}
    [Teardown]    Restore Account Name

PIN Prompt Stays Away After Do Not Ask Again
    [Documentation]    Answering "Don't ask again" is stored; the other prompts are answered first so none of
    ...                them can be what keeps the PIN offer off the screen after the restart.
    [Tags]    id:persistence.pin-prompt.dont-ask-again    p2
    [Teardown]    Leave Prompt Case
    Start With Fresh Wallet Awaiting Prompts
    Wait For Pin Prompt
    Tap    ${PIN_PROMPT_DONT_ASK}
    Restart Keeping Prompts
    Pin Prompt Should Stay Away

PIN Prompt Returns After Not Now
    [Documentation]    "Not now" only hides the offer for the session, so the next launch asks again.
    [Tags]    id:persistence.pin-prompt.not-now    p2
    [Teardown]    Leave Prompt Case
    Start With Fresh Wallet Awaiting Prompts
    Wait For Pin Prompt
    Tap    ${PIN_PROMPT_NOT_NOW}
    Restart Keeping Prompts
    Wait For Pin Prompt

Declined Analytics Consent Is Not Asked Again
    [Documentation]    A gate answered once: declining is stored, so the restart does not raise it. Skips on a
    ...                build that never offers the consent.
    [Tags]    id:persistence.analytics-consent.restart    p2
    [Teardown]    Leave Prompt Case
    Go Home
    Wipe All Accounts
    ${offered}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${ANALYTICS_CONSENT_DECLINE}    timeout=30s
    Answer Welcome Consent
    Create Wallet
    Skip If    not ${offered}    This build never offered the analytics consent.
    # Restart Keeping Prompts would answer the consent itself and hide its return.
    Restart Pera
    Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s
    Dismiss Dev Client Intro
    FOR    ${i}    IN RANGE    24
        Page Should Not Contain Element    ${ANALYTICS_CONSENT_DECLINE}
        ...    message=The analytics consent came back after it was declined.
        Sleep    0.5s
    END

Removing All Accounts Starts Onboarding After A Restart
    [Tags]    id:persistence.remove-all.onboarding    p0    smoke-secrets
    Remove All Accounts
    Restart Pera
    Wait Until Page Contains Element    ${FIRST_SCREEN}    timeout=30s
    Dismiss Dev Client Intro
    Tap If Present    ${TERMS_AGREE_BUTTON}
    Wait Until Page Contains Element    ${CREATE_WALLET_BUTTON}    timeout=15s
    Page Should Not Contain Element    ${MENU_TAB}
    Create Wallet
    Wait Clear Of Startup Prompts
    ${count}=    Count Accounts
    Should Be Equal As Integers    ${count}    1
    [Teardown]    Ensure Wallet After Test
