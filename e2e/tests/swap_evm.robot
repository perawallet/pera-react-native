*** Settings ***
Documentation       Swap on Ethereum mainnet up to the confirmation, never past it: no case slides to
...                 confirm. The quote cases import a wallet that holds nothing, since a quote needs no
...                 balance. The confirmation opens only from an enabled Swap button, so its case needs
...                 the funded swap wallet (PERA_E2E_SWAP_MNEMONIC) and skips without it. All of it
...                 needs a build that ships Ethereum. See e2e/README.md, "Swap on Ethereum".
Resource            ../resources/swap_evm.resource

Suite Setup         Open Pera
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Teardown       Capture Failure Screenshot
# A wallet import takes about three minutes on an iPhone, and a case may need to replace the wallet.
Test Timeout        10 minutes
Test Tags           swap-evm


*** Test Cases ***
Ether To USDC Quotes On Ethereum
    [Tags]    id:swap.evm.quote-eth-usdc    p1    excludefromci
    Open Swap On Ethereum
    Pair Should Read Ether To USDC On Ethereum
    Enter Amount And Wait For Quote    ${EVM_QUOTE_AMOUNT}
    ${raw}=    Quoted Receive Amount
    ${received}=    Extract Number    ${raw}
    Should Not Be Equal    ${received}    ${None}    The receive amount is not a number: "${raw}".
    Should Be True    ${received} > 0    A quote for ${EVM_QUOTE_AMOUNT} ETH must receive more than 0, got ${received}.
    Page Should Contain Element    ${SWAP_PROVIDER_ROW}

Quote Offers No Swap Without Funds
    [Documentation]    The quote does not read the balance, the Swap button does.
    [Tags]    id:swap.evm.quote-needs-funds    p2    excludefromci
    Open Swap On Ethereum
    Enter Amount And Wait For Quote    ${EVM_QUOTE_AMOUNT}
    Wait Until Page Contains Element    ${SWAP_BUTTON}    timeout=15s
    Expect Element    ${SWAP_BUTTON}    disabled
    Wait Until Page Contains Element    ${SWAP_INSUFFICIENT_BALANCE}    timeout=15s
    Page Should Not Contain Element    ${SWAP_QUOTE_ERROR}

Receive Picker Lists USDC On Ethereum
    [Documentation]    The form preselects USDC on Ethereum, so the Ethereum receive list must offer it.
    [Tags]    id:swap.evm.receive-lists-usdc    p1    excludefromci
    Open Swap On Ethereum
    Open Ethereum Receive List
    # The receive search is case-sensitive, so it goes in lowercase.
    Search Assets    usdc
    Wait Until Page Contains Element    ${ETHEREUM_USDC_RECEIVE_ROW}    timeout=15s
    Page Should Not Contain Element    ${NO_MATCHING_ASSETS}
    Close Picker Back To Form

Confirmation Shows The Quote Details On Ethereum
    [Documentation]    Pays the swap wallet's Ethereum token for the first asset the receive list offers,
    ...                reads the confirmation and closes it. Nothing is signed.
    [Tags]    id:swap.evm.confirm-details    p1    needs-funded    needs-testid    excludefromci
    Open Swap On Ethereum    funded
    Pick Ethereum Token To Pay    USDC
    ${usdc}=    Run Keyword And Return Status    Wait Until Page Contains Element    ${PAY_IS_USDC}    timeout=10s
    Skip If    not ${usdc}    The swap wallet holds no USDC on Ethereum.
    Pick First Ethereum Receive Asset
    Enter Amount And Wait For Quote    ${EVM_FUNDED_PAY_AMOUNT}
    ${short}=    Is Shown    ${SWAP_INSUFFICIENT_BALANCE}
    Skip If    ${short}    The swap wallet holds less than ${EVM_FUNDED_PAY_AMOUNT} USDC on Ethereum.
    Expect Element    ${SWAP_BUTTON}    enabled    timeout=30s
    Tap    ${SWAP_BUTTON}
    Wait Until Settled    ${CONFIRM_SLIDE}
    Page Should Contain Element    ${CONFIRM_TITLE}
    # Ethereum quotes carry no price impact.
    Page Should Contain Element    ${CONFIRM_IMPACT_ACKNOWLEDGE}
    FOR    ${test_id}    IN    @{CONFIRM_ALWAYS_IDS}
        ${value}=    Displayed Value    ${test_id}
        Should Not Be Empty    ${value.strip()}    ${test_id} is rendered but empty.
    END
    # The fee row waits for the source chain's own estimate.
    Wait Until Page Contains Element    ${CONFIRM_NETWORK_FEE}    timeout=30s
    ${network_fee}=    Displayed Value    swap-confirm-network-fee
    Should Not Be Equal    ${None}    ${{ re.search(r'[0-9]', $network_fee) }}
    ...    The network fee is not a number: "${network_fee}".
    Page Should Not Contain Element    ${CONFIRM_ROUTE}
    ...    message=A swap within Ethereum shows a cross-network route.
    Page Should Not Contain Element    ${CONFIRM_CROSS_CHAIN_NOTE}
    Stop Before Signing
