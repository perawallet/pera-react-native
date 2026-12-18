*** Settings ***
Documentation       Swap on Ethereum, up to the confirmation and never past it. Wallet and build
...                 requirements: README, "Swap on Ethereum".
Resource            swap.resource
Resource            ethereum.resource


*** Variables ***
# Which wallet the device holds: empty, vector (the unfunded test vector) or funded (the swap wallet).
${EVM_SWAP_WALLET}                  ${EMPTY}
${EVM_QUOTE_AMOUNT}                 0.01
${EVM_FUNDED_PAY_AMOUNT}            0.5

# With several swap networks the pay list sits under the All chip and its ids carry the chain;
# with one they do not (so the second form also fits a build where Ethereum is the only network).
${ETHEREUM_PAY_ETHER_ROW}           xpath=//*[@content-desc='asset-list-item-ethereum-native' or @resource-id='asset-list-item-ethereum-native' or @name='asset-list-item-ethereum-native' or @content-desc='asset-list-item-native' or @resource-id='asset-list-item-native' or @name='asset-list-item-native']
${ETHEREUM_PAY_CHIP}                tid=swap_from_chain_filter_ethereum
${ETHEREUM_RECEIVE_CHIP}            tid=swap_to_chain_filter_ethereum
${PAY_IS_ETHER}                     xpath=//*[@content-desc='swap-pay-asset-selector' or @resource-id='swap-pay-asset-selector' or @name='swap-pay-asset-selector'][descendant-or-self::*[contains(@text,'ETH') or contains(@label,'ETH')]]
# The chain label shows "Ethereum network", so it is found by its testID, once per side of the form.
${ETHEREUM_LABEL}                   xpath=//*[@resource-id='chain_label_ethereum' or @name='chain_label_ethereum' or @content-desc='chain_label_ethereum']
# Mainnet USDC. The case is folded because the id carries the contract as the app prints it.
${ETHEREUM_USDC_RECEIVE_ROW}        xpath=//*[contains(translate(concat(@content-desc,@resource-id,@name),'ABCDEF','abcdef'),'swap-asset-item-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48')]
${ETHEREUM_RECEIVE_ROW_ALGORAND}    tid=swap-asset-network-algorand


*** Keywords ***
Use Swap Wallet
    [Documentation]    Imports the wallet unless the device already holds it. An import takes minutes
    ...                on an iPhone, and a case replacing the wallet of an earlier one pays it again.
    [Arguments]    ${wallet}
    IF    $EVM_SWAP_WALLET == $wallet    RETURN
    Skip If Ethereum Known Absent
    IF    $wallet == 'vector'
        Set Environment Variable    E2E_ETHEREUM_VECTOR_MNEMONIC    ${ETHEREUM_VECTOR_MNEMONIC}
        Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    E2E_ETHEREUM_VECTOR_MNEMONIC
    ELSE
        Skip If    not os.environ.get('PERA_E2E_SWAP_MNEMONIC')
        ...    PERA_E2E_SWAP_MNEMONIC is not set; this case needs the funded swap wallet.
        Import From Welcome    ${RECOVER_UNIVERSAL_WALLET}    PERA_E2E_SWAP_MNEMONIC
    END
    # Also finds out whether the build ships Ethereum, and skips when it does not.
    Ensure Account On Ethereum
    Close Sheet
    VAR    ${EVM_SWAP_WALLET}    ${wallet}    scope=SUITE

Open Swap On Ethereum
    [Documentation]    The vector wallet holds nothing, which is enough to quote; the funded wallet
    ...                chooses its own pay asset.
    [Arguments]    ${wallet}=vector
    Use Swap Wallet    ${wallet}
    Open Swap
    IF    $wallet == 'vector'    Pick Ether To Pay

Pick Ether To Pay
    Open Pay Asset Picker
    ${listed}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${ETHEREUM_PAY_ETHER_ROW}    timeout=30s
    Skip If    not ${listed}    Swap is not offered on Ethereum on this build or wallet.
    Tap    ${ETHEREUM_PAY_ETHER_ROW}
    Finish Pay Asset Choice

Pick Ethereum Token To Pay
    [Arguments]    ${term}
    Open Pay Asset Picker
    ${chips}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${ETHEREUM_PAY_CHIP}    timeout=15s
    Skip If    not ${chips}    Swap is not offered on Ethereum on this build or wallet.
    Tap    ${ETHEREUM_PAY_CHIP}
    Search Assets    ${term}
    ${held}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${PAY_ASSET_ROW_ANY}    timeout=15s
    Skip If    not ${held}    The swap wallet holds no ${term} on Ethereum.
    Tap    ${PAY_ASSET_ROW_ANY}
    Finish Pay Asset Choice

Finish Pay Asset Choice
    Wait Until Page Does Not Contain Element    ${ASSET_SEARCH_INPUT}    timeout=15s
    # An asset several accounts hold asks which account pays before returning.
    ${ask}=    Is Shown    ${SOURCE_ACCOUNT_HEADER}
    IF    ${ask}
        Tap    ${SOURCE_ACCOUNT_ROW_ANY}
        Wait Until Page Does Not Contain Element    ${SOURCE_ACCOUNT_HEADER}    timeout=15s
    END
    Wait Until Page Contains Element    ${SWAP_PAY_INPUT}    timeout=15s

Open Ethereum Receive List
    Open Receive Asset Picker
    ${chips}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${ETHEREUM_RECEIVE_CHIP}    timeout=15s
    Skip If    not ${chips}    Swap is not offered on Ethereum on this build or wallet.
    Tap    ${ETHEREUM_RECEIVE_CHIP}
    Receive Rows Or Skip

Pick First Ethereum Receive Asset
    Open Ethereum Receive List
    # The All list is still up for a moment after the chip is tapped.
    Wait Until Page Does Not Contain Element    ${ETHEREUM_RECEIVE_ROW_ALGORAND}    timeout=10s
    Tap    ${RECEIVE_ASSET_ROW_ANY}
    Wait Until Page Does Not Contain Element    ${ASSET_SEARCH_INPUT}    timeout=15s
    Wait Until Page Contains Element    ${SWAP_PAY_INPUT}    timeout=15s

Pair Should Read Ether To USDC On Ethereum
    Wait Until Page Contains Element    ${RECEIVE_BALANCE_IS_USDC}    timeout=15s
    Page Should Contain Element    ${PAY_IS_ETHER}
    ${labels}=    Get Matching Xpath Count    ${ETHEREUM_LABEL.replace('xpath=', '')}
    Should Be True    ${labels} >= 2
    ...    ${labels} Ethereum label(s) sit next to the pay and receive assets; both sides are on Ethereum.

Stop Before Signing
    [Documentation]    The only way a case leaves the confirmation. The slide is never touched.
    Tap    ${CONFIRM_CLOSE}
    Wait Until Page Does Not Contain Element    ${CONFIRM_SLIDE}    timeout=10s
    Wait Until Page Contains Element    ${SWAP_PAY_INPUT}    timeout=10s
