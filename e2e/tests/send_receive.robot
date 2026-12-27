*** Settings ***
Documentation       Receive and Send on Android and iOS from one suite. Send cases need the funded
...                 testnet account (see send_receive.resource) and skip without it.
Resource            ../resources/send_receive.resource
Resource            ../resources/transactions.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Close Funded Suite
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           send-receive


*** Test Cases ***
Receive Shows The Account QR
    [Tags]    id:receive.qr.open    p0    rc    smoke-core
    Open Receive
    Page Should Contain Element    ${RECEIVE_SHARE_ADDRESS}

Menu Receive Picks An Account And Shows Its QR
    [Tags]    id:receive.menu.account-qr    p1    smoke-money
    Open Account Switcher
    @{addresses}=    Switcher Addresses
    Go Home
    Open Menu
    Tap    ${MENU_RECEIVE_BUTTON}
    Wait Until Page Contains Element    tid=receive_account_row-${addresses}[0]    timeout=20s
    Tap    tid=receive_account_row-${addresses}[0]
    Choose Algorand If Asked    receive    ${RECEIVE_COPY_ADDRESS}
    Wait Until Page Contains Element    ${RECEIVE_QR_CODE}    timeout=15s
    Wait Until Page Contains    ${addresses}[0]    timeout=10s

Receive Address Can Be Copied
    [Tags]    id:receive.address.copy    p1
    Open Receive
    Tap    ${RECEIVE_COPY_ADDRESS}
    Wait Until Page Contains    ${COPIED_TOAST_TEXT}    timeout=5s

Receive Address Can Be Shared
    [Tags]    id:receive.address.share    p1
    [Teardown]    Return From Another App
    Open Receive
    Tap    ${RECEIVE_SHARE_ADDRESS}
    Share Sheet Should Cover    ${RECEIVE_SHARE_ADDRESS}

Receive Closes From Its Header
    [Tags]    id:receive.close    p2
    Open Receive
    Tap Until Gone    tid=receive_qr_back_button    ${RECEIVE_QR_CODE}
    # With several networks the back button returns to the network picker.
    Tap If Present    tid=receive_close_button
    Wait Until Page Does Not Contain Element    ${SHEET_BACKDROP}    timeout=10s
    Open Menu
    Tap Until    ${MENU_RECEIVE_BUTTON}    tid=receive_close_button
    Tap Until Gone    tid=receive_close_button    tid=receive_close_button

Send Opens The Asset List
    [Tags]    id:send.asset.list    p0    rc    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Send

Choosing An Asset Opens Amount Entry
    [Tags]    id:send.amount.open    p1    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Amount Entry
    Expect Element    ${SEND_NEXT_BUTTON}    disabled    timeout=0s

Entered Amount Leads To Destination
    [Tags]    id:send.amount.numpad    p1    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Amount Entry
    Enter Amount    ${SEND_AMOUNT}
    Open Destination

A Note Reaches The Confirmation Screen
    [Documentation]    Stops at the confirmation screen without sliding, so nothing is sent.
    [Tags]    id:send.note.review    p1    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Amount Entry
    Tap Until    tid=send_input_info_button    tid=send_info_understand
    Tap Until Gone    tid=send_info_understand    tid=send_info_understand
    Enter Amount    ${SEND_AMOUNT}
    Write Send Note    tid=send_input_note_button    e2e note
    Open Destination
    Choose Own Address As Recipient
    Page Should Contain Text    e2e note
    Write Send Note    tid=send_confirm_edit_note    e2e edited note
    Wait Until Page Contains    e2e edited note    timeout=10s
    # The copy action is in the sheet the recipient row opens.
    Scroll Until Tappable    tid=send_confirm_recipient
    Tap Until    tid=send_confirm_recipient    tid=send_confirm_recipient_copy
    Tap    tid=send_confirm_recipient_copy
    Clipboard Should Hold    ${FUNDED_ADDRESS}
    Close Sheet
    Wait Until Page Does Not Contain Element    tid=send_confirm_recipient_copy    timeout=10s
    Tap Until    tid=send_close_button    tid=send_discard_cancel
    Tap Until Gone    tid=send_discard_cancel    tid=send_discard_cancel
    Page Should Contain Element    ${SEND_CONFIRM_SLIDE}

Max Fills The Amount
    [Tags]    id:send.amount.max    p1    needs-funded    excludefromci    smoke-money
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Amount Entry
    Expect Element    ${SEND_NEXT_BUTTON}    disabled    timeout=0s
    Tap    ${SEND_MAX_BUTTON}
    Wait Until Keyword Succeeds    5s    0.5s    Expect Element    ${SEND_NEXT_BUTTON}    enabled    timeout=0s

Recipient Search Excludes The Sender And Offers The Other Account
    [Documentation]    Checked on the unfiltered list: a typed full address is offered even when it
    ...                is the sender's, so only the list shows the exclusion.
    [Tags]    id:send.recipient.excludes-sender    p1    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Amount Entry
    Enter Amount    ${SEND_AMOUNT}
    Open Destination
    Wait Until Page Contains Element    ${OTHER_RECIPIENT_ROW}    timeout=15s
    Dismiss Keyboard
    # Android lists only the rows on screen, so the sender's absence counts once the whole list
    # has been scrolled through.
    ${listed}=    Run Keyword And Return Status    Scroll Until Present    tid=account_result_row_${FUNDED_ADDRESS}
    Should Not Be True    ${listed}    The recipient list offers the sending account.
    # The way back can be longer than one pass of the helper swipes.
    Wait Until Keyword Succeeds    3x    0s    Scroll Until Tappable    ${OTHER_RECIPIENT_ROW}    toward=start
    Wait Until Settled    ${OTHER_RECIPIENT_ROW}
    Tap    ${OTHER_RECIPIENT_ROW}
    Wait Until Page Contains Element    ${SEND_CONFIRM_SLIDE}    timeout=25s

Own Address Leads To Confirmation
    [Tags]    id:send.confirm.reach    p1    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Amount Entry
    Enter Amount    ${SEND_AMOUNT}
    Open Destination
    Choose Own Address As Recipient

Look-Alike Recipient Warns Before Continuing
    [Documentation]    Stops at the confirmation screen without sliding, so nothing is sent.
    [Tags]    id:send.recipient.look-alike-warning    p1    needs-funded    excludefromci    smoke-money
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Look-Alike Warning
    Warning Should Show Both Addresses
    Expect Element    ${LOOK_ALIKE_CONTINUE}    disabled    timeout=0s
    Tap    ${LOOK_ALIKE_ACKNOWLEDGE}
    Wait Until Keyword Succeeds    5s    0.5s    Expect Element    ${LOOK_ALIKE_CONTINUE}    enabled    timeout=0s
    Tap    ${LOOK_ALIKE_CONTINUE}
    Wait Until Page Contains Element    ${SEND_CONFIRM_SLIDE}    timeout=25s

Cancelling The Look-Alike Warning Keeps The Send On The Recipient Step
    [Tags]    id:send.recipient.look-alike-cancel    p1    needs-funded    excludefromci
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    Open Look-Alike Warning
    Tap    ${LOOK_ALIKE_CANCEL}
    Wait Until Page Does Not Contain Element    ${LOOK_ALIKE_WARNING}    timeout=10s
    Page Should Contain Element    ${ADDRESS_SEARCH_INPUT}
    Page Should Not Contain Element    ${SEND_CONFIRM_SLIDE}

Send Executes On Testnet
    [Tags]    id:send.execute.testnet    p0    needs-funded    excludefromci    smoke-money
    [Setup]    Use Funded Testnet Account
    [Teardown]    Leave Funded Testnet Account
    ${previous}=    Newest Transaction Id
    Go Home
    Open Amount Entry
    Enter Amount    ${SEND_AMOUNT}
    Open Destination
    Choose Own Address As Recipient
    Confirmation Should Show Amount    ${SEND_AMOUNT}
    Slide To Confirm    ${SEND_CONFIRM_SLIDE}
    Wait Until Page Contains Element    ${SEND_SUCCESS_DONE}    timeout=45s
    Tap    ${SEND_SUCCESS_DONE}
    Go Home
    Open History
    Wait Until Keyword Succeeds    60s    3s    New Transaction Should Be Listed    ${previous}
