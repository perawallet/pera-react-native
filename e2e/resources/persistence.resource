*** Settings ***
Documentation       What must survive a cold start. Relaunch Pera is the restart: it also clears the
...                 prompts a launch brings, so the case asserts on a usable app.
Resource            settings.resource
Resource            accounts.resource


*** Variables ***
# The name a rename case found, for its teardown to put back.
${ORIGINAL_ACCOUNT_NAME}            ${EMPTY}
${PIN_PROMPT_NOT_NOW}               tid=pin_security_prompt_not_now_button
# Every startup prompt but the PIN one, which the prompt cases decide on themselves.
@{OTHER_PROMPT_IDS}                 banners_carousel_modal_close    banner_prompt_close
...                                 analytics_consent_prompt_decline_button
...                                 biometrics_disabled_prompt_dismiss_button
...                                 legacy_quantum_prompt_dismiss_button
${SETTINGS_DELETE_ALL_CONFIRM}      tid=settings_delete_all_confirm_button
${SETTINGS_DELETE_ALL_SUCCESS}      tid=settings_delete_all_success_bottom_sheet


*** Keywords ***
Select Theme
    [Arguments]    ${theme}
    Open Settings
    Open Theme Settings
    Tap    tid=settings_theme_${theme}_radio

Restore System Theme
    Capture Failure Screenshot
    Select Theme    system

Restore Usd
    Capture Failure Screenshot
    Open Settings
    Open Currency Settings
    Select Currency    USD

Pin Launch Account
    [Arguments]    ${address}
    Open Settings
    Open Advanced Preferences
    Tap    ${ADVANCED_LAUNCH_ITEM}
    Wait Until Page Contains Element    ${LAUNCH_SCREEN}    timeout=15s
    Tap    ${LAUNCH_SPECIFIC_RADIO}
    Wait Until Page Contains Element    tid=settings_launch_account-${address}    timeout=10s
    Tap    tid=settings_launch_account-${address}
    Switch Should Be    ${LAUNCH_SPECIFIC_RADIO}    ${True}

Unpin Launch Account
    Capture Failure Screenshot
    Open Settings
    Open Advanced Preferences
    Tap    ${ADVANCED_LAUNCH_ITEM}
    Wait Until Page Contains Element    ${LAUNCH_SCREEN}    timeout=15s
    Tap    ${LAUNCH_LAST_USED_RADIO}
    Switch Should Be    ${LAUNCH_LAST_USED_RADIO}    ${True}

Rename Selected Account
    [Documentation]    Returns the name it replaced.
    [Arguments]    ${name}
    Go Home
    Open Account Option    ${OPTION_RENAME}
    Wait Until Settled    ${RENAME_SAVE_BUTTON}
    ${previous}=    Get Text    ${RENAME_INPUT}
    Clear Text    ${RENAME_INPUT}
    Type Exactly    ${RENAME_INPUT}    ${name}
    Tap    ${RENAME_SAVE_BUTTON}
    Wait Until Page Does Not Contain Element    ${RENAME_INPUT}    timeout=10s
    RETURN    ${previous}

Restore Account Name
    Capture Failure Screenshot
    IF    $ORIGINAL_ACCOUNT_NAME    Rename Selected Account    ${ORIGINAL_ACCOUNT_NAME}

Ensure Wallet After Test
    [Documentation]    A removal case that fails between removing and recreating would leave every
    ...                later case on onboarding, where fixtures do nothing.
    Capture Failure Screenshot
    Tap If Present    ${ANALYTICS_CONSENT_DECLINE}
    ${onboarding}=    Run Keyword And Return Status    Page Should Contain Element    ${CREATE_WALLET_BUTTON}
    IF    ${onboarding}
        Create Wallet
        Wait Clear Of Startup Prompts
    END

Start With Fresh Wallet Awaiting Prompts
    [Documentation]    A wallet with no stored prompt answers, left on Home with its prompts still to come.
    ...                Create Wallet, unlike Start With New Wallet, does not wait them out.
    Go Home
    Remove All Accounts
    Create Wallet

Answer Other Prompts
    FOR    ${id}    IN    @{OTHER_PROMPT_IDS}
        Tap If Present    tid=${id}
    END

Wait For Pin Prompt
    [Documentation]    The PIN offer queues behind any banner and other due prompts, so those are
    ...                answered on the way. Fails, rather than skipping, when it never comes: a fresh
    ...                wallet with no PIN is exactly when it is due.
    [Arguments]    ${timeout}=60
    ${deadline}=    Evaluate    time.time() + ${timeout}    modules=time
    WHILE    ${{time.time()}} < ${deadline}
        ${shown}=    Run Keyword And Return Status    Page Should Contain Element    ${PIN_PROMPT_DONT_ASK}
        IF    ${shown}    RETURN
        Answer Other Prompts
        Sleep    0.5s
    END
    Fail    The PIN setup prompt never showed on a wallet with no PIN and no stored answer.

Restart Keeping Prompts
    [Documentation]    Relaunch Pera would dismiss every prompt on the way, hiding the thing being tested.
    Restart Pera
    Wait For First Screen
    Dismiss Dev Client Intro
    Unlock With Known Pins

Pin Prompt Should Stay Away
    [Arguments]    ${seconds}=12
    ${deadline}=    Evaluate    time.time() + ${seconds}    modules=time
    WHILE    ${{time.time()}} < ${deadline}
        Page Should Not Contain Element    ${PIN_PROMPT_DONT_ASK}
        ...    message=The PIN setup prompt came back after "Don't ask again".
        Answer Other Prompts
        Sleep    0.5s
    END

Leave Prompt Case
    [Documentation]    A prompt left on screen swallows the next case's first tap.
    Capture Failure Screenshot
    Wait Clear Of Startup Prompts
