*** Settings ***
Resource            app.resource


*** Variables ***
${COPIED_TOAST_TEXT}                Copied to clipboard
# Mirrors FIXTURE_CONTACTS in apps/mobile/src/modules/deeplink/handlers/useE2eFixtureDeeplink.ts.
${FIXTURE_CONTACT_NAME}             AutoTestContact
${FIXTURE_CONTACT_ADDRESS}          CBLWUBRWCWNKZ2Y2Q5HFKN7XISNBVAN47422MZOKH5OGCZ3H5JYLTDPLOA
# Mirrors LOOK_ALIKE_ADDRESS and LOOK_ALIKE_TRANSACTION_ID in the same handler: a valid address that
# shares the contact's first 16 and last 5 characters, and the id of the payment from it that the
# history-look-alike fixture plants.
${FIXTURE_LOOK_ALIKE_ADDRESS}       CBLWUBRWCWNKZ2Y2KJYB7PHG5JNQ7AAMJD6CK5Y3XLQ2AO7ZYMGLIDPLOA
${FIXTURE_LOOK_ALIKE_TX_ID}         E2ELOOKALIKE00000000000000000000000000000000000000001

${MENU_CONTACTS_BUTTON}             tid=menu_contacts_button
${CONTACTS_SEARCH_INPUT}            tid=contacts_search_input
${CONTACTS_EMPTY_ADD_BUTTON}        tid=contacts_empty_add_button
${ADD_CONTACT_BUTTON}               tid=add_contact_button
${CONTACT_NAME_INPUT}               tid=contact_name_input
${CONTACT_ADDRESS_INPUT}            tid=contact_address_input
${CONTACT_ADDRESS_ROW_ALGORAND}     tid=contact_address_row_algorand
${CONTACT_ADD_ADDRESS_BUTTON}       tid=contact_add_address_button
${VIEW_CONTACT_SHARE_BUTTON}        tid=view_contact_share_button
${VIEW_CONTACT_EDIT_BUTTON}         tid=view_contact_edit_button
${VIEW_CONTACT_QR_BUTTON}           tid=view_contact_qr_algorand
${EDIT_CONTACT_DONE_BUTTON}         tid=edit_contact_done_button
${EDIT_CONTACT_DELETE_BUTTON}       tid=edit_contact_delete_button
${CONTACT_DELETE_CONFIRM_BUTTON}    tid=contact_delete_confirm_button
${CONTACT_DELETE_CANCEL_BUTTON}     tid=contact_delete_cancel_button
${CONTACT_QR_COPY_BUTTON}           tid=contact_qr_copy_button
${CONTACT_QR_SHARE_BUTTON}          tid=contact_qr_share_button
# Rows are suffixed with the address, so only a prefix match finds an arbitrary one.
${CONTACT_ROW_ANY}                  xpath=//*[starts-with(@content-desc,'contact_row_') or starts-with(@name,'contact_row_')]


*** Keywords ***
Start With No Contacts
    Load Fixture    contacts-empty
    Wait Until Page Contains Element    ${CONTACTS_EMPTY_ADD_BUTTON}    timeout=15s

Start With One Contact
    Load Fixture    contacts-one
    Contact Row Should Be Listed    ${FIXTURE_CONTACT_ADDRESS}

Start With Stress Contacts
    [Documentation]    The contacts-<count> fixtures, which the app builds in useE2eFixtureDeeplink.ts
    ...                (apps/mobile/src/modules/deeplink/e2e-fixture-names.ts lists the counts).
    [Arguments]    ${count}
    Load Fixture    contacts-${count}
    Wait Until Page Contains Element    ${CONTACT_ROW_ANY}    timeout=30s

Open Contacts From Menu
    Wait Until Page Contains Element    ${MENU_TAB}    timeout=30s
    Tap    ${MENU_TAB}
    Wait Until Page Contains Element    ${MENU_CONTACTS_BUTTON}    timeout=15s
    Tap    ${MENU_CONTACTS_BUTTON}

Contact Row
    [Arguments]    ${address}
    RETURN    tid=contact_row_${address}

Contact Row Should Be Listed
    [Arguments]    ${address}
    ${row}=    Contact Row    ${address}
    Wait Until Page Contains Element    ${row}    timeout=15s

Open Add Contact From Empty State
    Tap Until    ${CONTACTS_EMPTY_ADD_BUTTON}    ${CONTACT_NAME_INPUT}

Fill Contact Form
    [Arguments]    ${name}    ${address}
    Clear Text    ${CONTACT_NAME_INPUT}
    Type Exactly    ${CONTACT_NAME_INPUT}    ${name}
    # A contact holds an address per chain family now, so the form opens with no address field
    # at all: Add address reveals one. Without this the fill went straight at an input that is
    # not on screen yet.
    ${field}=    Run Keyword And Return Status
    ...    Page Should Contain Element    ${CONTACT_ADDRESS_INPUT}
    IF    not ${field}
        Wait Until Settled    ${CONTACT_ADD_ADDRESS_BUTTON}
        Tap    ${CONTACT_ADD_ADDRESS_BUTTON}
        Wait Until Page Contains Element    ${CONTACT_ADDRESS_INPUT}    timeout=15s
    END
    Type Contact Address    ${address}
    # An open keyboard takes the next header tap to close itself.
    Dismiss Keyboard

Type Contact Address
    [Documentation]    Types an Algorand address into the add-contact field, retrying a mistyped one.
    ...
    ...                A valid address is committed into a chain row and the field goes away, so the
    ...                field cannot be read back once it worked. The address checksum means a mistyped
    ...                address never commits, so the row appearing is proof it went in whole.
    [Arguments]    ${address}
    FOR    ${attempt}    IN RANGE    3
        Type Into Field    ${CONTACT_ADDRESS_INPUT}    ${address}    pace=${{ ['whole', 'split', 'letters'][$attempt] }}
        ${committed}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${CONTACT_ADDRESS_ROW_ALGORAND}    timeout=3s
        IF    ${committed}    RETURN
        ${landed}=    Get Text    ${CONTACT_ADDRESS_INPUT}
        Log    ${CONTACT_ADDRESS_INPUT} took "${landed}" rather than "${address}"; typing it again.    level=WARN
    END
    Fail    ${CONTACT_ADDRESS_INPUT} kept mistyping "${address}": the field holds "${landed}".

Open Contact
    [Arguments]    ${address}
    ${row}=    Contact Row    ${address}
    # A newly saved row appears while the add screen is still sliding away.
    Wait Until Settled    ${row}
    Wait Until Keyword Succeeds    20s    0.5s    Tap Contact Row Until Open    ${row}

Tap Contact Row Until Open
    [Arguments]    ${row}
    # The save transition can swallow the first tap. A late opening must not be tapped again.
    ${open}=    Run Keyword And Return Status    Page Should Contain Element    ${VIEW_CONTACT_SHARE_BUTTON}
    IF    ${open}    RETURN
    Tap    ${row}
    Wait Until Page Contains Element    ${VIEW_CONTACT_SHARE_BUTTON}    timeout=3s

Contact Should Show Name
    [Documentation]    On the View Contact screen.
    [Arguments]    ${name}
    Wait Until Page Contains    ${name}    timeout=15s

Open Delete Confirmation
    Tap    ${EDIT_CONTACT_DELETE_BUTTON}
    Wait Until Settled    ${CONTACT_DELETE_CANCEL_BUTTON}

Open Edit Contact
    Tap    ${VIEW_CONTACT_EDIT_BUTTON}
    Wait Until Page Contains Element    ${EDIT_CONTACT_DONE_BUTTON}    timeout=15s

Search Contacts
    [Arguments]    ${term}
    Wait Until Settled    ${CONTACTS_SEARCH_INPUT}
    Tap    ${CONTACTS_SEARCH_INPUT}
    Type Exactly    ${CONTACTS_SEARCH_INPUT}    ${term}

Contact QR Sheet Should Be Open
    Wait Until Settled    ${CONTACT_QR_COPY_BUTTON}
    Wait Until Page Contains Element    ${CONTACT_QR_SHARE_BUTTON}    timeout=10s

Enter Replacement Address
    [Documentation]    On the edit screen of a contact that already has an Algorand address. A whole address
    ...                raises the replace question, which covers the field, so that is what to wait for.
    [Arguments]    ${address}
    Tap If Present    ${CONTACT_ADD_ADDRESS_BUTTON}
    Wait Until Page Contains Element    ${CONTACT_ADDRESS_INPUT}    timeout=15s
    FOR    ${pace}    IN    whole    split    letters
        Type Into Field    ${CONTACT_ADDRESS_INPUT}    ${address}    pace=${pace}
        ${asked}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    tid=contact_replace_cancel_button    timeout=5s
        IF    ${asked}    BREAK
    END
    Wait Until Settled    tid=contact_replace_cancel_button
