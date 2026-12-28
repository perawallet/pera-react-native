*** Settings ***
Documentation       Accounts on Android and iOS from one suite: the account home, switcher, add-account
...                 entry, account options (rename, remove, passphrase), receive and the Menu tab.
...                 Every case starts from Home with a fresh back stack, so it runs or fails alone.
Resource            ../resources/accounts.resource

Suite Setup         Start Pera With Wallet
Suite Teardown      Run Keywords    Reset To Fresh Wallet    AND    Close Pera
Test Setup          Go Home
Test Teardown       Capture Failure Screenshot
Test Timeout        ${E2E_TEST_TIMEOUT}
Test Tags           accounts


*** Variables ***
${FUNDED_ADDRESS}       %{E2E_FUNDED_ADDRESS=}
# A public address with no key on the device; watching it needs no funds or secrets.
${WATCH_ONLY_ADDRESS}   UUZB34HTTJ6GM2XB44YSL333AWASFH7K3HSAK7R2AOJ4POGUXQSZIUM5XM
# Public mainnet accounts that hold NFTs. Only the presence of a row is read, never a count or a name.
# Ethereum: long-lived collectibles, confirmed on a public indexer. Polygon and Arbitrum: the watch accounts QA
# reported as holding NFTs in a retest of the NFT service, not confirmed from a public source.
${NFT_WATCH_ETHEREUM}   0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045
${NFT_WATCH_POLYGON}    0x58BdBef274690222A88Ae4743d64E9E5320fAfcE
${NFT_WATCH_ARBITRUM}   0x684eD31b306899395fb6BA18eddBC7b7de1c0336
# ens.eth is the ENS DAO's own name and points at its treasury; the ENS registry and resolver answer this
# address for it on Ethereum mainnet. Not the NFT address above: a duplicate cannot be watched twice.
${ENS_WATCH_NAME}       ens.eth
${ENS_WATCH_ADDRESS}    0xFe89cc7aBB2C4183683ab71653C4cdc9B02D44b7
# A public address that holds ETH on several EVM chains, so watching it gives a network chip for each
# without funds or secrets. It is a live mainnet account: the cases read the shape of what it shows.
${EVM_WATCH_ADDRESS}    0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045
# The chains whose chip must be there and whose native holdings are known. Any further chip the address
# earns, as it does from airdrops, is checked for the price placeholder only: its balance is not ours.
@{EVM_REQUIRED_CHIPS}   ethereum    base


*** Test Cases ***
Account Home Shows Selector And Actions
    [Tags]    id:accounts.home.panel    p0    rc    smoke-core
    Page Should Contain Element    ${ACCOUNT_SELECTION_BUTTON}
    Page Should Contain Element    ${RECEIVE_BUTTON}
    Page Should Contain Element    ${MORE_BUTTON}

Menu Tab Lists Core Entries
    [Tags]    id:accounts.menu.entries    p0    rc    smoke-core
    Open Menu
    Page Should Contain Element    ${MENU_STAKING_BUTTON}
    Page Should Contain Element    ${MENU_CONTACTS_BUTTON}

Get Help Opens In A Webview
    [Tags]    id:accounts.menu.help    p2
    Open Menu
    Tap    ${MENU_HELP_BUTTON}
    Wait Until Page Contains Element    ${WEBVIEW_CLOSE_BUTTON}    timeout=30s
    Tap    ${WEBVIEW_CLOSE_BUTTON}
    Wait Until Page Contains Element    ${MENU_SCREEN}    timeout=15s

Gift Cards Open Their Intro From The Menu
    [Documentation]    The Menu entry stays hidden until remote config turns gift cards on, so the case
    ...                overrides the flag and puts it back.
    [Tags]    id:accounts.menu.gift-cards    p2
    [Teardown]    Run Keywords    Capture Failure Screenshot    AND    Clear Feature Flag Override    enable_gift_cards
    Turn On Feature Flag    enable_gift_cards
    Go Home
    Open Menu
    Wait Until Page Contains Element    ${MENU_GIFT_CARD_BUTTON}    timeout=15s
    Tap    ${MENU_GIFT_CARD_BUTTON}
    Wait Until Page Contains Element    ${GIFT_CARD_INTRO_BUY_BUTTON}    timeout=20s

Menu Opens Settings
    [Tags]    id:accounts.menu.settings    p1
    Open Settings

Account Switcher Offers Add And Search
    [Tags]    id:accounts.switcher.controls    p1
    Open Account Switcher
    Page Should Contain Element    ${DRAWER_SEARCH_BUTTON}
    ${rows}=    Switcher Addresses
    Should Not Be Empty    ${rows}

Closing Account Switcher Returns Home
    [Tags]    id:accounts.switcher.close    p1
    Open Account Switcher
    Close Account Switcher
    Tap    ${MORE_BUTTON}
    Wait Until Settled    ${OPTION_COPY_ADDRESS}

Add Account Opens Account Types
    [Tags]    id:accounts.add.open    p1
    Open Account Switcher
    Tap    ${ACCOUNT_MENU_ADD_BUTTON}
    Wait Until Page Contains Element    ${ADD_ACCOUNT_IMPORT_BUTTON}    timeout=20s
    Page Should Contain Element    ${ADD_ACCOUNT_CLOSE_BUTTON}

Account Options Open From More
    [Tags]    id:accounts.options.open    p0    rc    smoke-core
    Open Account Options
    Page Should Contain Element    ${ACCOUNT_TYPE_INFO_BUTTON}
    Page Should Contain Element    ${OPTION_RENAME}

Home Assets Show The Network Filter On A Multichain Build
    [Tags]    id:accounts.home.network-filter    p1
    Ensure Account On Ethereum
    Go Home
    Wait Until Page Contains Element    ${ASSET_NETWORK_FILTER}    timeout=30s
    Page Should Contain Element    ${ASSET_NETWORK_FILTER_ALL}
    Page Should Contain Element    ${ASSET_NETWORK_FILTER_ALGORAND}
    Page Should Contain Element    ${ASSET_NETWORK_FILTER_ETHEREUM}

Account On Ethereum Offers Copy And QR For Both Networks
    [Documentation]    Skips on a build without Ethereum. Once Ethereum is added its row trades the
    ...                add button for the same actions the Algorand row has.
    [Tags]    id:accounts.networks.ethereum-added    p1
    Ensure Account On Ethereum
    # Adding the network can leave the sheet scrolled, and Android lists only what is on screen.
    Go Home
    Open Account Options
    Page Should Contain Element    ${NETWORKS_TITLE}
    Page Should Contain Element    ${OPTION_ALGORAND_QR}
    Scroll Until Present    ${OPTION_ETHEREUM_QR}
    Page Should Contain Element    ${OPTION_ETHEREUM_COPY}
    Page Should Not Contain Element    ${OPTION_ETHEREUM_ADD}
    # The actions being there says nothing about what they act on; the row has to print an address.
    ${row}=    Text Under    ${OPTION_ETHEREUM_ROW}
    Should Match Regexp    ${row}    0x[0-9a-fA-F]{4}    msg=The Ethereum row shows no address: "${row}".

Algorand Row Expands To Its Minimum Balance And Rekey
    [Documentation]    An account on Algorand alone opens that row expanded, where a tap would fold it.
    [Tags]    id:accounts.networks.algorand-expanded    p2
    Open Account Options
    ${expanded}=    Run Keyword And Return Status
    ...    Page Should Contain Element    ${OPTION_ALGORAND_MIN_BALANCE}
    IF    not ${expanded}
        Scroll Until Tappable    ${OPTION_ALGORAND_EXPAND}
        Tap    ${OPTION_ALGORAND_EXPAND}
    END
    Wait Until Page Contains Element    ${OPTION_ALGORAND_MIN_BALANCE}    timeout=15s
    Scroll Until Present    ${OPTION_REKEY}

Account Type Info Opens Its Explanation
    [Tags]    id:accounts.type-info.sheet    p2
    Open Account Options
    Tap    ${ACCOUNT_TYPE_INFO_BUTTON}
    Wait Until Page Contains Element    ${ACCOUNT_TYPE_INFO_LEARN_MORE}    timeout=15s
    Tap Until    ${ACCOUNT_TYPE_INFO_LEARN_MORE}    ${WEBVIEW_CLOSE_BUTTON}

Wallet Structure Shows The Ethereum Icon For An Account On Ethereum
    [Documentation]    Skips on a build without Ethereum.
    [Tags]    id:accounts.structure.chain-icons    p2
    Ensure Account On Ethereum
    # Adding the network can leave the sheet scrolled past the toggle, which sits above the networks.
    Go Home
    Open Account Options
    Scroll Until Tappable    ${SEE_WALLET_STRUCTURE}
    Tap    ${SEE_WALLET_STRUCTURE}
    Wait Until Page Contains Element    ${STRUCTURE_ROW_ANY}    timeout=15s
    Page Should Contain Element    ${STRUCTURE_ETHEREUM_ICON}

Cancelling Removal Keeps The Account
    [Tags]    id:accounts.remove.cancel    p1    smoke-secrets
    ${before}=    Count Accounts
    Start Account Removal
    Tap    ${REMOVE_CANCEL_BUTTON}
    Wait Until Page Does Not Contain Element    ${REMOVE_CONFIRM_BUTTON}    timeout=10s
    ${after}=    Count Accounts
    Should Be Equal As Integers    ${after}    ${before}

Rename Saves The New Name
    [Tags]    id:accounts.rename.saves    p1
    # A fixed name could already be there from an earlier run and pass without a save.
    ${name}=    Evaluate    f"E2E {random.randint(10000, 99999)}"    modules=random
    Open Account Option    ${OPTION_RENAME}
    Wait Until Settled    ${RENAME_SAVE_BUTTON}
    Clear Text    ${RENAME_INPUT}
    Type Exactly    ${RENAME_INPUT}    ${name}
    Tap Until Gone    ${RENAME_SAVE_BUTTON}    ${RENAME_INPUT}
    Wait Until Page Does Not Contain Element    ${RENAME_INPUT}    timeout=10s
    Go Home
    Account Name Should Be    ${name}

View Passphrase Reveals The Words
    [Tags]    id:accounts.passphrase.reveal    p0    smoke-secrets
    Open Account Option    ${OPTION_VIEW_PASSPHRASE}
    Acknowledge And Reveal Passphrase

Stealth Mode Toggles From The Header Menu
    [Documentation]    The row names the opposite action once the mode flips, which is the only on-screen
    ...                proof that the setting changed, since the hidden amounts depend on a balance.
    [Tags]    id:accounts.header-menu.stealth    p1
    [Teardown]    Run Keywords    Capture Failure Screenshot    AND    Restore Stealth Mode Off
    Header Menu Row Should Flip    ${HEADER_MENU_ENTER_STEALTH}    ${HEADER_MENU_EXIT_STEALTH}

Chart Toggle Flips From The Header Menu
    [Tags]    id:accounts.header-menu.chart-toggle    p2
    [Teardown]    Run Keywords    Capture Failure Screenshot    AND    Restore Chart Hidden
    Header Menu Row Should Flip    ${HEADER_MENU_SHOW_CHART}    ${HEADER_MENU_HIDE_CHART}

Global Search Opens From The Header Menu
    [Documentation]    Skips on a build whose chains offer no asset search, where the row is not listed.
    [Tags]    id:accounts.header-menu.search    p2
    Open Header Menu
    ${offered}=    Run Keyword And Return Status    Page Should Contain Element    ${HEADER_MENU_SEARCH}
    Skip If    not ${offered}    This build offers no asset search, so the header menu has no Search row.
    Choose Header Menu Row    ${HEADER_MENU_SEARCH}
    Wait Until Page Contains Element    ${SEARCH_INPUT}    timeout=20s

Switcher Row Selects That Account
    [Tags]    id:accounts.switcher.select    p1    smoke-core
    Ensure Two Accounts
    Open Account Switcher
    @{addresses}=    Switcher Addresses
    FOR    ${address}    IN    @{addresses}[:2]
        Go Home
        Open Account Switcher
        ${row}=    Switcher Row    ${address}
        Tap    ${row}
        Wait Until Switcher Closed
        Receive Should Show Address    ${address}
    END

Confirmed Removal Drops The Account
    [Tags]    id:accounts.remove.confirm    p1
    # Removes the account it adds, so the wallet is never left empty.
    Add Account To Wallet
    ${before}=    Count Accounts
    Start Account Removal
    # Home stays in the tree under the sheet; the sheet leaving is what proves removal finished.
    Confirm Removal Until The Sheet Goes
    ${after}=    Count Accounts
    Should Be Equal As Integers    ${after}    ${before - 1}

Token Approvals Open From The Ethereum Row
    [Documentation]    Skips without Ethereum, or where the app reports approvals as unavailable. Only
    ...                reads the list: revoking signs a transaction.
    [Tags]    id:accounts.ethereum.token-approvals    p1
    Ensure Account On Ethereum
    # Options appear under a network's chevron, which is offered only when the chain has some.
    ${expandable}=    Run Keyword And Return Status    Scroll Until Present    ${OPTION_ETHEREUM_EXPAND}
    Skip If    not ${expandable}    Token approvals are switched off for Ethereum on this build.
    ${expanded}=    Run Keyword And Return Status    Page Should Contain Element    ${OPTION_TOKEN_APPROVALS}
    IF    not ${expanded}
        Scroll Until Tappable    ${OPTION_ETHEREUM_EXPAND}
        Tap    ${OPTION_ETHEREUM_EXPAND}
    END
    Scroll Until Tappable    ${OPTION_TOKEN_APPROVALS}
    Tap    ${OPTION_TOKEN_APPROVALS}
    Wait Until Page Contains Element    ${TOKEN_APPROVALS_SCREEN}    timeout=30s
    Wait Until Keyword Succeeds    30s    1s    Token Approvals Should Have Answered
    ${unavailable}=    Run Keyword And Return Status    Page Should Contain Element    ${TOKEN_APPROVALS_UNAVAILABLE}
    Skip If    ${unavailable}    The app reports token approvals as unavailable for Ethereum: switched off, not deployed, or no host in this build.
    Page Should Not Contain Element    ${TOKEN_APPROVALS_RETRY}
    ...    message=The approvals list failed to load.

Watch Account Lists Algorand Alone And Offers No Key Actions
    [Documentation]    A watch account holds no key: nothing to reveal, rekey or derive Ethereum from.
    [Tags]    id:accounts.networks.watch-account    p1
    # The cases that follow act on the selected account and need one with a key.
    [Teardown]    Run Keywords    Capture Failure Screenshot    AND    Go Home
    ...    AND    Select Another Account Than    ${WATCH_ONLY_ADDRESS}
    Select Watch Account    ${WATCH_ONLY_ADDRESS}
    Open Account Options
    Options Should Offer No Key Actions
    # An absence only counts once every row has been on screen, and the sheet outgrows it.
    Repeat Keyword    3 times    Swipe By Percent    50    75    50    30    duration=400ms
    Options Should Offer No Key Actions

Ethereum Watch Account Lists Its NFTs In The Gallery
    [Documentation]    Skips on a build without Ethereum.
    [Tags]    id:accounts.nfts.evm.ethereum    p1
    [Teardown]    Leave EVM Watch Account    ${NFT_WATCH_ETHEREUM}
    Watched Account Should List NFTs On    ${NFT_WATCH_ETHEREUM}    ethereum

Polygon Watch Account Lists Its NFTs In The Gallery
    [Documentation]    Skips on a build without Ethereum. Red while Polygon serves no NFTs to the app, so it stays out of the nightly.
    [Tags]    id:accounts.nfts.evm.polygon    p1    excludefromci
    [Teardown]    Leave EVM Watch Account    ${NFT_WATCH_POLYGON}
    Watched Account Should List NFTs On    ${NFT_WATCH_POLYGON}    polygon

Arbitrum Watch Account Lists Its NFTs In The Gallery
    [Documentation]    Skips on a build without Ethereum. Red while Arbitrum serves no NFTs to the app, so it stays out of the nightly.
    [Tags]    id:accounts.nfts.evm.arbitrum    p1    excludefromci
    [Teardown]    Leave EVM Watch Account    ${NFT_WATCH_ARBITRUM}
    Watched Account Should List NFTs On    ${NFT_WATCH_ARBITRUM}    arbitrum

Watching An ENS Name Adds The Address It Resolves To
    [Documentation]    The name is typed instead of an address; the account has to be the one the name points at.
    ...                Skips on a build without Ethereum.
    [Tags]    id:accounts.watch.ens-name    p1
    [Teardown]    Leave EVM Watch Account    ${ENS_WATCH_ADDRESS}
    Watch Account By Name    ${ENS_WATCH_NAME}
    Account Should Be Listed    ${ENS_WATCH_ADDRESS}

Every Network Chip Of An EVM Watch Account Lists Its Balance And Price
    [Documentation]    Each required chain's asset list has to show the native coin with an amount and a
    ...                dollar value, the part that went missing on Base. Any other chip only has to be free
    ...                of the `---` placeholder, since the address's holdings there are live data we don't
    ...                control. Skips on a build without Ethereum.
    [Tags]    id:accounts.network-chips.balances-and-prices    p1
    [Teardown]    Leave EVM Watch Account    ${EVM_WATCH_ADDRESS}
    Ensure EVM Watch Account Selected    ${EVM_WATCH_ADDRESS}
    ${extra}=    Wait Until Keyword Succeeds    60s    3s    Required Network Chips Are Listed
    FOR    ${chain}    IN    @{EVM_REQUIRED_CHIPS}
        Run Keyword And Continue On Failure    Network Chip Should List Balance And Price    ${chain}
    END
    FOR    ${chain}    IN    @{extra}
        Run Keyword And Continue On Failure    Network Chip Should Not Show A Placeholder    ${chain}
    END

All Networks Of An EVM Watch Account Show A Total And Rows
    [Documentation]    The All chip lists rows and the account total is a value, not the placeholder it
    ...                showed when only Ethereum was priced.
    [Tags]    id:accounts.network-chips.all-and-total    p1
    [Teardown]    Leave EVM Watch Account    ${EVM_WATCH_ADDRESS}
    Ensure EVM Watch Account Selected    ${EVM_WATCH_ADDRESS}
    Tap    ${ASSET_NETWORK_FILTER_ALL}
    Wait Until Keyword Succeeds    60s    3s    Account Total Should Show A Value
    Wait Until Page Contains Element    ${ASSET_ROW_OR_GROUP}    timeout=30s

Funded Account Shows Portfolio And ALGO Holding
    [Tags]    id:accounts.portfolio.funded    p0    needs-funded    excludefromci    testnet-exec
    Skip If    not $FUNDED_ADDRESS    E2E_FUNDED_ADDRESS is not set.
    Switch To Testnet
    Select Watch Account    ${FUNDED_ADDRESS}
    Wait Until Page Contains Element    ${ACCOUNT_PORTFOLIO}    timeout=40s
    # A zero-balance account shows the deposit empty state instead of an ALGO row.
    Wait Until Page Contains Element    ${ALGO_HOLDING_ROW}    timeout=30s
    # Test funds never count toward a fiat total, so the TestNet header shows no fiat value.
    Page Should Not Contain Element    ${PORTFOLIO_PRIMARY_VALUE}


*** Keywords ***
Required Network Chips Are Listed
    [Documentation]    Fails until every required chip can be reached, then returns the other chips found.
    FOR    ${chain}    IN    @{EVM_REQUIRED_CHIPS}
        Reveal Network Chip    ${chain}
    END
    ${found}=    Network Chip Ids
    ${extra}=    Evaluate    [c for c in $found if c not in $EVM_REQUIRED_CHIPS]
    RETURN    ${extra}

Network Chip Should List Balance And Price
    [Arguments]    ${chain}
    # A fresh Home puts the chips back in reach after the last list scrolled them away.
    Go Home
    Wait Until Page Contains Element    ${ASSET_NETWORK_FILTER}    timeout=30s
    Select Network Chip    ${chain}
    Wait Until Keyword Succeeds    45s    3s    Native Row Should Show Balance And Fiat Value    ${chain}

Network Chip Should Not Show A Placeholder
    [Arguments]    ${chain}
    Go Home
    Wait Until Page Contains Element    ${ASSET_NETWORK_FILTER}    timeout=30s
    Select Network Chip    ${chain}
    Wait Until Keyword Succeeds    45s    3s    Native Row Should Not Show A Placeholder    ${chain}
