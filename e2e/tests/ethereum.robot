*** Settings ***
Documentation       Ethereum and EVM on a device, in the nightly pool. Every case needs a staging E2E build
...                 that ships Ethereum, and the send review cases also Base, Arbitrum and Polygon; the
...                 Sepolia send also needs a funded wallet and skips without one. See e2e/README.md,
...                 "Ethereum".
Resource            ../resources/ethereum.resource

Suite Setup         Open Pera
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           ethereum


*** Test Cases ***
Imported Seed Derives The Test Vector Ethereum Address
    [Tags]    id:ethereum.import.address    p0    smoke-secrets
    # On an iPhone the 24 words go in a letter at a time (Enter Recovery Phrase), about three minutes alone.
    [Timeout]    10 minutes
    Import Ethereum Test Vector
    ${address}=    Ethereum Address Of Selected Account
    Should Be Equal As Strings    ${address}    ${ETHEREUM_VECTOR_ADDRESS}    ignore_case=True
    ...    msg=The imported seed derived ${address} on Ethereum; the test vector says ${ETHEREUM_VECTOR_ADDRESS}.
    @{accounts}=    Accounts In The Wallet
    Should Contain    ${accounts}    ${ALGORAND_VECTOR_ADDRESS}
    ...    msg=The imported seed derived ${accounts} on Algorand; the test vector says ${ALGORAND_VECTOR_ADDRESS}.

Ethereum Send Reaches History On Sepolia
    [Documentation]    Sends to its own address, so a run spends only gas.
    # p1 keeps it out of the critical profile: a public Sepolia RPC stall would turn that red.
    [Tags]    id:ethereum.send.sepolia    p1    smoke-money
    # An import and the twelve Sepolia blocks a send needs to confirm outlast the default five minutes.
    [Timeout]    10 minutes
    [Teardown]    Leave Sepolia
    Import Funded Ethereum Wallet
    ${address}=    Ethereum Address Of Selected Account
    Set Testnet    ${True}    ${SEPOLIA_RADIO}
    Open History
    ${previous}=    Newest Ethereum Transaction Id
    Go Home
    Open Ether Amount Entry
    Enter Amount    ${ETHER_SEND_AMOUNT}
    Open Destination
    Choose Own Address As Recipient    ${address}
    Confirmation Should Show Amount    ${ETHER_SEND_AMOUNT}
    Slide To Confirm    ${SEND_CONFIRM_SLIDE}
    Wait Until Page Contains Element    ${SEND_SUCCESS}    timeout=60s
    # Ethereum does not confirm on submit, so this holds whatever the block time.
    Wait Until Page Contains    ${SEND_AWAITING_TITLE}    timeout=5s
    Tap    ${SEND_SUCCESS_DONE}
    Go Home
    Open History
    ${hash}=    Wait Until Keyword Succeeds    60s    3s    New Ethereum Transaction Should Be Listed    ${previous}
    ${outcome}=    Wait Until Keyword Succeeds    4 min    15s    Ethereum Transaction Outcome    ${hash}
    Should Be Empty    ${outcome}    msg=Transaction ${hash} ended as "${outcome}" instead of confirming.

Pending Sepolia Send Can Be Sped Up
    [Documentation]    Sends to its own address with the Slow fee, then replaces the pending send from History at
    ...                a higher fee. Spends testnet gas twice.
    [Tags]    id:ethereum.replace.speed-up    p2    needs-funded    excludefromci
    [Timeout]    15 minutes
    [Teardown]    Leave Sepolia
    Import Wallet And Replace Sepolia Send    speed-up

Pending Sepolia Send Can Be Cancelled
    [Documentation]    Sends to its own address with the Slow fee, then replaces the pending send from History with
    ...                an empty transfer to itself. Spends testnet gas twice.
    [Tags]    id:ethereum.replace.cancel    p2    needs-funded    excludefromci
    [Timeout]    15 minutes
    [Teardown]    Leave Sepolia
    Import Wallet And Replace Sepolia Send    cancel

Private Key Is Revealed Behind The PIN
    [Documentation]    The key sits behind the PIN: the right one opens the sheet, and what it shows is the
    ...                key the account was imported from. Skips on a build with no private-key import.
    [Tags]    id:ethereum.private-key.reveal    p1    smoke-secrets
    [Timeout]    10 minutes
    [Teardown]    Leave Key Account Case
    Start With Key Account Behind A Pin
    Open Private Key Reveal
    Enter Pin    ${REGULAR_PIN}
    Revealed Key Should Be The Test Key

Wrong PIN Does Not Reveal The Private Key
    [Tags]    id:ethereum.private-key.reveal-wrong-pin    p1    smoke-secrets
    [Timeout]    10 minutes
    [Teardown]    Leave Key Account Case
    Start With Key Account Behind A Pin
    Open Private Key Reveal
    Enter Pin    ${OTHER_PIN}
    Wait Out Pin Check
    Sleep    2s    reason=The sheet would open right after the check; absence only counts once that moment has passed.
    Page Should Not Contain Element    ${REVEAL_KEY_SHEET}
    ...    message=A wrong PIN opened the private key sheet.

EVM Send Review On Base Shows Network Coin Fee And Total
    [Documentation]    Unfunded and unsigned: a zero-value send is reviewed, never confirmed.
    [Tags]    id:ethereum.send-review.base    p1    multi-chain
    [Setup]    Start With Fresh EVM Wallet
    Open EVM Send Review    8453    Base
    EVM Send Review Should Show    Base    ETH

EVM Send Review On Arbitrum Shows Network Coin Fee And Total
    [Documentation]    Unfunded and unsigned: a zero-value send is reviewed, never confirmed.
    [Tags]    id:ethereum.send-review.arbitrum    p1    multi-chain
    [Setup]    Start With Fresh EVM Wallet
    Open EVM Send Review    42161    Arbitrum One
    EVM Send Review Should Show    Arbitrum One    ETH

EVM Send Review On Polygon Shows Network Coin Fee And Total
    [Documentation]    Unfunded and unsigned: a zero-value send is reviewed, never confirmed. Polygon's coin
    ...                is POL, which is what a review rendered with Ethereum's scope gets wrong.
    [Tags]    id:ethereum.send-review.polygon    p1    multi-chain    smoke-money
    [Setup]    Start With Fresh EVM Wallet
    Open EVM Send Review    137    Polygon
    EVM Send Review Should Show    Polygon    POL    forbidden_symbol=ETH

EVM History And Detail On Sepolia
    [Documentation]    Read-only: watches ${EVM_HISTORY_ADDRESS} and reads structure, never values.
    [Tags]    id:ethereum.history.sepolia    p1    multi-chain    needs-funded    excludefromci
    [Timeout]    10 minutes
    [Setup]    Start Watching EVM History Address    ${SEPOLIA_RADIO}
    [Teardown]    Leave EVM Testnet
    Open EVM History And Check Detail    ethereum    Ethereum    ETH

EVM History And Detail On Base Sepolia
    [Documentation]    Read-only: watches ${EVM_HISTORY_ADDRESS} and reads structure, never values.
    [Tags]    id:ethereum.history.base-sepolia    p1    multi-chain    needs-funded    excludefromci
    [Timeout]    10 minutes
    [Setup]    Start Watching EVM History Address    ${BASE_SEPOLIA_RADIO}
    [Teardown]    Leave EVM Testnet
    Open EVM History And Check Detail    base    Base    ETH

EVM History And Detail On Arbitrum Sepolia
    [Documentation]    Read-only: watches ${EVM_HISTORY_ADDRESS} and reads structure, never values.
    [Tags]    id:ethereum.history.arbitrum-sepolia    p1    multi-chain    needs-funded    excludefromci
    [Timeout]    10 minutes
    [Setup]    Start Watching EVM History Address    ${ARBITRUM_SEPOLIA_RADIO}
    [Teardown]    Leave EVM Testnet
    Open EVM History And Check Detail    arbitrum    Arbitrum    ETH

EVM History And Detail On Polygon Amoy
    [Documentation]    Read-only: watches ${EVM_HISTORY_ADDRESS} and reads structure, never values.
    [Tags]    id:ethereum.history.polygon-amoy    p1    multi-chain    needs-funded    excludefromci
    [Timeout]    10 minutes
    [Setup]    Start Watching EVM History Address    ${POLYGON_AMOY_RADIO}
    [Teardown]    Leave EVM Testnet
    Open EVM History And Check Detail    polygon    Polygon    POL    ETH
