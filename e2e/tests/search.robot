*** Settings ***
Documentation       Pera's own search and the Menu tab's scanner entry, on Android and iOS from one suite.
Resource            ../resources/deeplinks.resource
Resource            ../resources/settings.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Close Pera
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           search


*** Variables ***
${SEARCH_INPUT}             tid=search_input
${CONTACT_RESULT}           tid=search_result_contact_${FIXTURE_CONTACT_ADDRESS}


*** Test Cases ***
Search Finds A Contact And Opens It
    [Tags]    id:search.contact.open    p1
    Search For The Fixture Contact
    Tap    ${CONTACT_RESULT}
    Wait Until Page Contains Element    ${VIEW_CONTACT_SHARE_BUTTON}    timeout=15s

Search Filter Leaves Contacts Out
    [Tags]    id:search.filter.scope    p1
    Search For The Fixture Contact
    Tap Until    tid=search_filter_button    tid=search_filter_toggle_contacts
    Tap    tid=search_filter_toggle_contacts
    Close Sheet
    Wait Until Page Does Not Contain Element    ${CONTACT_RESULT}    timeout=15s
    Tap    tid=search_input_clear
    # The clear icon is drawn only while the field holds text.
    Wait Until Page Does Not Contain Element    tid=search_input_clear    timeout=10s

Menu Opens The Scanner And Closes It
    [Tags]    id:menu.scanner.close    p2
    Open Menu
    Tap Until    tid=menu_button    ${SCANNER_CLOSE}
    Tap Until Gone    ${SCANNER_CLOSE}    ${SCANNER_CLOSE}


*** Keywords ***
Search For The Fixture Contact
    Start With One Contact
    Go Home
    Open Account Switcher
    Tap Until    tid=account_drawer_search_button    ${SEARCH_INPUT}
    Type Exactly    ${SEARCH_INPUT}    ${FIXTURE_CONTACT_NAME}
    Wait Until Page Contains Element    ${CONTACT_RESULT}    timeout=20s
    Dismiss Keyboard
