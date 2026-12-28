*** Settings ***
Documentation       Contacts on Android and iOS from one suite. Each case loads its own fixture, so any
...                 case runs, retries or fails alone without taking the next one with it.
Resource            ../resources/contacts.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Close Pera
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           contacts


*** Variables ***
${NEW_CONTACT_NAME}         E2E New Contact
${EDITED_CONTACT_NAME}      E2E Edited Contact


*** Test Cases ***
Empty State Offers Add Contact
    [Tags]    id:contacts.list.empty    p2
    Start With No Contacts
    Page Should Not Contain Element    ${CONTACTS_SEARCH_INPUT}

Leaving Add Contact Without Saving Adds Nothing
    [Tags]    id:contacts.create.abandon    p2
    Start With No Contacts
    Open Add Contact From Empty State
    Fill Contact Form    ${NEW_CONTACT_NAME}    ${FIXTURE_CONTACT_ADDRESS}
    Tap Back
    Wait Until Page Contains Element    ${CONTACTS_EMPTY_ADD_BUTTON}    timeout=15s

New Contact Is Saved With Its Name And Address
    [Tags]    id:contacts.create.valid    p1
    Start With No Contacts
    Open Add Contact From Empty State
    Fill Contact Form    ${NEW_CONTACT_NAME}    ${FIXTURE_CONTACT_ADDRESS}
    Tap    ${ADD_CONTACT_BUTTON}
    Wait Until Page Does Not Contain Element    ${CONTACT_NAME_INPUT}    timeout=15s
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Contact Should Show Name    ${NEW_CONTACT_NAME}

Saved Contact Survives An App Restart
    [Tags]    id:contacts.persist.restart    p1
    Start With One Contact
    Relaunch Pera
    Open Contacts From Menu
    Contact Row Should Be Listed    ${FIXTURE_CONTACT_ADDRESS}

Search Keeps Matching Contacts
    [Tags]    id:contacts.search.match    p1
    Start With One Contact
    Search Contacts    ${FIXTURE_CONTACT_NAME}
    Contact Row Should Be Listed    ${FIXTURE_CONTACT_ADDRESS}

Search Hides Contacts That Do Not Match
    [Tags]    id:contacts.search.no-match    p1
    Start With One Contact
    Search Contacts    zzz-no-such-contact
    ${row}=    Contact Row    ${FIXTURE_CONTACT_ADDRESS}
    Wait Until Page Does Not Contain Element    ${row}    timeout=10s
    Clear Text    ${CONTACTS_SEARCH_INPUT}
    Contact Row Should Be Listed    ${FIXTURE_CONTACT_ADDRESS}

Tapping A Row Opens The Contact
    [Tags]    id:contacts.view.open    p2
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Contact Should Show Name    ${FIXTURE_CONTACT_NAME}
    Page Should Contain Element    ${VIEW_CONTACT_EDIT_BUTTON}
    Page Should Contain Element    ${VIEW_CONTACT_QR_BUTTON}

QR Sheet Opens From The Contact Screen
    [Tags]    id:contacts.qr.from-view    p2
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Tap    ${VIEW_CONTACT_QR_BUTTON}
    Contact QR Sheet Should Be Open
    Close Sheet
    Wait Until Page Contains Element    ${VIEW_CONTACT_SHARE_BUTTON}    timeout=15s

Contact Can Be Shared From Its Screen
    [Tags]    id:contacts.share.from-view    p2
    [Teardown]    Return From Another App
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Tap    ${VIEW_CONTACT_SHARE_BUTTON}
    Share Sheet Should Cover    ${VIEW_CONTACT_SHARE_BUTTON}

Contact Can Be Shared From Its QR Sheet
    [Tags]    id:contacts.share.from-qr    p2
    [Teardown]    Return From Another App
    Start With One Contact
    Tap    tid=contact_row_qr_button_${FIXTURE_CONTACT_ADDRESS}
    Contact QR Sheet Should Be Open
    Tap    tid=contact_qr_share_button
    Share Sheet Should Cover    tid=contact_qr_share_button

QR Sheet Opens From The Contact Row
    [Tags]    id:contacts.qr.from-row    p2
    Start With One Contact
    Tap    tid=contact_row_qr_button_${FIXTURE_CONTACT_ADDRESS}
    Contact QR Sheet Should Be Open
    Tap    ${CONTACT_QR_COPY_BUTTON}
    Clipboard Should Hold    ${FIXTURE_CONTACT_ADDRESS}
    Close Sheet
    Wait Until Page Contains Element    ${CONTACTS_SEARCH_INPUT}    timeout=15s

Edited Name Is Saved
    [Tags]    id:contacts.edit.name    p1
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Open Edit Contact
    Clear Text    ${CONTACT_NAME_INPUT}
    Type Exactly    ${CONTACT_NAME_INPUT}    ${EDITED_CONTACT_NAME}
    Tap    ${EDIT_CONTACT_DONE_BUTTON}
    Contact Should Show Name    ${EDITED_CONTACT_NAME}

A Copied Address Can Be Removed And Pasted Back
    [Tags]    id:contacts.edit.remove-and-paste    p1
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Tap    tid=view_contact_copy_algorand
    # The toast covers the header's Edit button while it is up.
    Wait Until Page Does Not Contain    ${COPIED_TOAST_TEXT}    timeout=15s
    Open Edit Contact
    Tap Until Gone    tid=contact_address_remove_algorand    ${CONTACT_ADDRESS_ROW_ALGORAND}
    # With no address left the form opens an empty field by itself.
    Wait Until Page Contains Element    ${CONTACT_ADDRESS_INPUT}    timeout=10s
    Tap    tid=contact_address_paste_button
    Wait Until Page Contains Element    ${CONTACT_ADDRESS_ROW_ALGORAND}    timeout=10s
    ...    error=The copied address did not paste back as an Algorand address.
    Tap    ${EDIT_CONTACT_DONE_BUTTON}
    Contact Should Show Name    ${FIXTURE_CONTACT_NAME}

A Second Address Of A Network Asks Before It Replaces
    [Documentation]    Only a build with a second network still offers Add address to a contact that has one.
    [Tags]    id:contacts.edit.replace-address    p1
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Open Edit Contact
    ${offered}=    Run Keyword And Return Status    Page Should Contain Element    ${CONTACT_ADD_ADDRESS_BUTTON}
    Skip If    not ${offered}    This build ships one network, so a contact holds one address.
    Enter Replacement Address    ${FIXTURE_LOOK_ALIKE_ADDRESS}
    Tap Until Gone    tid=contact_replace_cancel_button    tid=contact_replace_cancel_button
    # Both addresses are shortened to the same text; only the list row carries the whole one.
    Tap    ${EDIT_CONTACT_DONE_BUTTON}
    Contact Should Show Name    ${FIXTURE_CONTACT_NAME}
    Tap Back
    Contact Row Should Be Listed    ${FIXTURE_CONTACT_ADDRESS}
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Open Edit Contact
    Enter Replacement Address    ${FIXTURE_LOOK_ALIKE_ADDRESS}
    Tap Until Gone    tid=contact_replace_confirm_button    tid=contact_replace_confirm_button
    Tap    ${EDIT_CONTACT_DONE_BUTTON}
    Contact Should Show Name    ${FIXTURE_CONTACT_NAME}
    Tap Back
    Contact Row Should Be Listed    ${FIXTURE_LOOK_ALIKE_ADDRESS}

A Contact's Address Opens In The Explorer
    [Documentation]    The explorer opens in the phone's own browser and asks automated visitors to verify
    ...                themselves, so only the hand-over is checked.
    [Tags]    id:contacts.view.explorer    p2
    [Teardown]    Return From Another App
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Tap Until Gone    tid=view_contact_explorer_algorand    ${VIEW_CONTACT_SHARE_BUTTON}

The Header Adds Another Contact
    [Tags]    id:contacts.create.from-header    p2
    Start With One Contact
    Tap Until    tid=contacts_add_button    ${CONTACT_NAME_INPUT}

Cancelling Delete Keeps The Contact
    [Tags]    id:contacts.delete.cancel    p1
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Open Edit Contact
    Open Delete Confirmation
    Tap    ${CONTACT_DELETE_CANCEL_BUTTON}
    Wait Until Page Does Not Contain Element    ${CONTACT_DELETE_CANCEL_BUTTON}    timeout=10s
    Tap    ${EDIT_CONTACT_DONE_BUTTON}
    Contact Should Show Name    ${FIXTURE_CONTACT_NAME}

Deleting Removes The Contact
    [Tags]    id:contacts.delete.confirm    p1
    Start With One Contact
    Open Contact    ${FIXTURE_CONTACT_ADDRESS}
    Open Edit Contact
    Open Delete Confirmation
    Tap    ${CONTACT_DELETE_CONFIRM_BUTTON}
    Wait Until Page Contains Element    ${CONTACTS_EMPTY_ADD_BUTTON}    timeout=15s
