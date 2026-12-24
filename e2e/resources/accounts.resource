*** Settings ***
Library             Collections
Resource            app.resource
Resource            feature_flags.resource


*** Variables ***
${ACCOUNT_SELECTION_BUTTON}         tid=account_selection_button
${MORE_BUTTON}                      tid=more_button
${RECEIVE_BUTTON}                   tid=receive_button
${RECEIVE_COPY_ADDRESS_BUTTON}      tid=receive_copy_address_button

${MENU_SETTINGS_BUTTON}             tid=menu_settings_button
${MENU_STAKING_BUTTON}              tid=menu_staking_button
${MENU_CONTACTS_BUTTON}             tid=menu_contacts_button
${MENU_SCREEN}                      tid=menu_screen
${MENU_HELP_BUTTON}                 tid=menu_help_button
${MENU_GIFT_CARD_BUTTON}            tid=menu_gift_card_button
${MENU_RECEIVE_BUTTON}              tid=menu_receive_button
${WEBVIEW_CLOSE_BUTTON}             tid=webview_close_button
${GIFT_CARD_INTRO_BUY_BUTTON}       tid=bidali_intro_buy_button
${SETTINGS_SECURITY_ITEM}           tid=settings_item_security
${SETTINGS_DEVELOPER_ITEM}          tid=settings_item_developer_settings
${DEVELOPER_NODE_ITEM}              tid=developer_settings_node_item
${NODE_DEVELOPER_MODE_SWITCH}       tid=node_settings_developer_mode_switch
${NODE_TESTNET_RADIO}               tid=node_settings_algorand_testnet_radio

${ACCOUNT_MENU_ADD_BUTTON}          tid=account_menu_add_account_button
${ADD_ACCOUNT_IMPORT_BUTTON}        tid=add_account_import_button
${ADD_ACCOUNT_ADD_BUTTON}           tid=add_account_add_button
${ADD_ACCOUNT_MULTICHAIN_BUTTON}    tid=add_account_options_multichain_button
${ADD_ACCOUNT_SEE_OTHER_BUTTON}     tid=add_account_see_other_options_button
${ADD_ACCOUNT_WATCH_BUTTON}         tid=add_account_watch_button
${WATCH_ADDRESS_INPUT}              tid=watch_account_address_input
${WATCH_SUBMIT_BUTTON}              tid=watch_account_submit_button

${ACCOUNT_TYPE_INFO_BUTTON}         tid=account-type-info-button
# Every account's sheet has it; an account imported from an Ethereum key has no Algorand row.
${OPTIONS_NETWORKS_TITLE}           tid=account_networks_title
${OPTION_COPY_ADDRESS}              tid=account_network_algorand_copy
${OPTION_RENAME}                    tid=account_option_rename-account
${OPTION_REMOVE}                    tid=account_option_remove-account
${OPTION_VIEW_PASSPHRASE}           tid=account_option_view-passphrase
${RENAME_INPUT}                     tid=rename_account_input
${RENAME_SAVE_BUTTON}               tid=rename_account_save_button
${REMOVE_BACKUP_CONTINUE_BUTTON}    tid=remove_account_backup_continue_button
${REMOVE_CONFIRM_BUTTON}            tid=remove_account_confirm_button
${REMOVE_CANCEL_BUTTON}             tid=remove_account_cancel_button
${PASSPHRASE_ACK_REVEAL}            tid=passphrase_acknowledge_bottom_sheet_reveal
${PASSPHRASE_ACK_ROW_ID}            passphrase_acknowledge_bottom_sheet_row_
${REMOVE_NEXT_STEP}                 xpath=//*[@content-desc='remove_account_backup_continue_button' or @resource-id='remove_account_backup_continue_button' or @name='remove_account_backup_continue_button' or @content-desc='remove_account_confirm_button' or @resource-id='remove_account_confirm_button' or @name='remove_account_confirm_button']

${ACCOUNT_PORTFOLIO}                tid=account_portfolio
${ALGO_HOLDING_ROW}                 tid=asset_row_0
${PORTFOLIO_PRIMARY_VALUE}          tid=portfolio_primary_value

# Containers, icons and the drawer search trigger carry their testID without an accessibility
# label, so Android exposes it only as resource-id and iOS only as name.
${DRAWER_SEARCH_BUTTON}             tid=account_drawer_search_button
${ADD_ACCOUNT_CLOSE_BUTTON}         tid=add_account_close_button
${PASSPHRASE_GRID}                  tid=view_passphrase_bottom_sheet_grid
# The sheet around the grid. It is up while the phrase is still being fetched and while the sheet
# is showing its error box, neither of which carries a testID of its own.
${PASSPHRASE_SHEET}                 tid=view_passphrase_bottom_sheet
${NODE_CHAIN_NETWORKS}              tid=node_settings_chain_networks
${SWITCHER_ROWS}                    xpath=//*[starts-with(@content-desc, 'account_switcher_row_') or starts-with(@resource-id, 'account_switcher_row_') or starts-with(@name,'account_switcher_row_')]
${WATCH_INFO_CREATE_BUTTON}         tid=watch_info_create_button


${OPTION_ALGORAND_EXPAND}           tid=account_network_algorand_expand
# Rendered only for an account that is on Ethereum; a not-yet-added network shows _add instead.
${OPTION_ETHEREUM_COPY}             tid=account_network_ethereum_copy
${OPTION_ETHEREUM_ADD}              tid=account_network_ethereum_add
${OPTION_ETHEREUM_QR}               tid=account_network_ethereum_qr
${OPTION_ETHEREUM_ROW}              tid=account_network_ethereum
${OPTION_ALGORAND_QR}               tid=account_network_algorand_qr
${OPTION_ALGORAND_MIN_BALANCE}      tid=account_algorand_min_balance
${OPTION_REKEY}                     tid=account_option_rekey-account
${OPTION_ETHEREUM_EXPAND}           tid=account_network_ethereum_expand
${OPTION_TOKEN_APPROVALS}           tid=account_option_token-approvals
${TOKEN_APPROVALS_SCREEN}           tid=token_approvals_screen
${TOKEN_APPROVALS_RETRY}            tid=token_approvals_retry
# An account with no approvals shows the empty state; one with approvals, their spender rows.
${TOKEN_APPROVALS_LOADED}           xpath=//*[@text='No open approvals' or @label='No open approvals' or starts-with(@content-desc,'token_approval_spender_') or starts-with(@resource-id,'token_approval_spender_') or starts-with(@name,'token_approval_spender_') or @name='token_approvals_retry' or @resource-id='token_approvals_retry' or @content-desc='token_approvals_retry']
# Shown when approvals are switched off, not deployed or have no host in this build; the app does not say which.
${TOKEN_APPROVALS_UNAVAILABLE}      xpath=//*[contains(@text,'available on this network yet') or contains(@label,'available on this network yet')]
# On All, a coin held on several networks is one collapsed group row.
${ASSET_ROW_OR_GROUP}               xpath=//*[starts-with(@resource-id,'asset_row_') or starts-with(@name,'asset_row_') or starts-with(@content-desc,'asset_row_') or starts-with(@resource-id,'asset_group_row_') or starts-with(@name,'asset_group_row_') or starts-with(@content-desc,'asset_group_row_')]
${NETWORKS_TITLE}                   tid=account_networks_title
${ETHEREUM_OFFERED}                 ${None}
# Networks the account could be on but is not yet are folded behind this row.
${NETWORKS_SEE_ALL}                 tid=account_networks_see_all
${ETHEREUM_ROW_OR_SEE_ALL}          xpath=//*[@name='account_network_ethereum' or @resource-id='account_network_ethereum' or @content-desc='account_network_ethereum' or @name='account_networks_see_all' or @resource-id='account_networks_see_all' or @content-desc='account_networks_see_all']
${ACCOUNT_TYPE_INFO_LEARN_MORE}     tid=account-type-info-learn-more-button
# The toggle carries no testID.
${SEE_WALLET_STRUCTURE}             tid=account_info_card_toggle
${STRUCTURE_ROW_ANY}                xpath=//*[starts-with(@content-desc,'account_structure_row_') or starts-with(@resource-id,'account_structure_row_') or starts-with(@name,'account_structure_row_')]
${STRUCTURE_ETHEREUM_ICON}          tid=chain_icon_stack_ethereum

# Shown only for an account on two or more chains.
${ASSET_NETWORK_FILTER}             tid=asset_network_filter
${ASSET_NETWORK_FILTER_ALL}         tid=asset_network_filter_all
${ASSET_NETWORK_FILTER_ALGORAND}    tid=asset_network_filter_algorand
${ASSET_NETWORK_FILTER_ETHEREUM}    tid=asset_network_filter_ethereum
${ASSET_NETWORK_CHIP_PREFIX}        asset_network_filter_
# Every chain's native asset has the id `native`, so on a network chip this is that chain's own row.
${ASSET_NATIVE_ROW}                 tid=asset_row_native

# Same ids as ${NFTS_TAB} and ${FIRST_COLLECTIBLE} in assets.resource, which this file does not import.
${EVM_NFTS_TAB}                     tid=tab_nfts
# Each chip is this prefix with all or the chain id appended; the row only exists with two or more NFT networks.
${NFT_NETWORK_CHIP_PREFIX}          nft_network_filter_
${NFT_NETWORK_FILTER_ALL}           tid=nft_network_filter_all
${EVM_COLLECTIBLE_DETAIL_SCREEN}    tid=collectible_detail_screen
# The domain the collectible detail screen's "Show on" row shows for each chain, from the chain table's explorer.
&{EVM_EXPLORER_DOMAINS}             ethereum=etherscan.io    base=basescan.org    polygon=polygonscan.com    arbitrum=arbiscan.io
${ANY_COLLECTIBLE_ROW}              xpath=(//*[starts-with(@content-desc, 'collectible_row_') or starts-with(@resource-id, 'collectible_row_') or starts-with(@name,'collectible_row_')])[1]
# The watch screen's caption once a typed name has resolved: this, the name, then the address.
${NAME_RESOLVED_TEXT}              Resolved from


${OPTION_VIEW_PRIVATE_KEY}          tid=account_option_view-private-key
${REVEAL_KEY_SHEET}                 tid=reveal_private_key_bottom_sheet
${REVEAL_KEY_VALUE}                 tid=reveal_private_key_bottom_sheet_value

# The container's testID comes from the toolbar's prefix, which Home sets to account_screen; the rows
# live in a modal and exist only while it is open.
${HEADER_MENU}                      tid=account_screen_dropdown
${HEADER_MENU_ENTER_STEALTH}        tid=account_header_menu_enter_stealth
${HEADER_MENU_EXIT_STEALTH}         tid=account_header_menu_exit_stealth
${HEADER_MENU_SHOW_CHART}           tid=account_header_menu_show_chart
${HEADER_MENU_HIDE_CHART}           tid=account_header_menu_hide_chart
${HEADER_MENU_SEARCH}               tid=account_header_menu_search
${HEADER_MENU_ANY_ROW}              xpath=//*[starts-with(@content-desc,'account_header_menu_') or starts-with(@resource-id,'account_header_menu_') or starts-with(@name,'account_header_menu_')]
${SEARCH_INPUT}                     tid=search_input

${FIRST_HD_WALLET_ROW}              tid=select_hd_wallet_item_0
${NAMING_OR_WALLET_PICKER}          xpath=//*[@resource-id='name_account_finish_button' or @name='name_account_finish_button' or @resource-id='select_hd_wallet_item_0' or @name='select_hd_wallet_item_0']


*** Keywords ***
Open Account Switcher
    Wait Until Page Contains Element    ${ACCOUNT_SELECTION_BUTTON}    timeout=30s
    # Home re-renders after an account is added or removed, and a tap during that is lost.
    Wait Until Keyword Succeeds    20s    0.5s    Tap Until Switcher Open
    Wait Until Settled    ${ACCOUNT_MENU_ADD_BUTTON}

Tap Until Switcher Open
    # The sliver exists only while the drawer is open (Android keeps the closed panel's buttons in
    # the tree). An open drawer covers the selection button; tapping it again would hit the drawer.
    ${open}=    Run Keyword And Return Status    Page Should Contain Element    ${ACCOUNT_DRAWER_SLIVER}
    IF    ${open}    RETURN
    Tap    ${ACCOUNT_SELECTION_BUTTON}
    Wait Until Page Contains Element    ${ACCOUNT_DRAWER_SLIVER}    timeout=3s

Close Account Switcher
    [Documentation]    The switcher is a drawer with no close control; tapping the content it
    ...                slides aside dismisses it.
    Tap    ${ACCOUNT_DRAWER_SLIVER}
    Wait Until Switcher Closed

Wait Until Switcher Closed
    # The closed panel stays mounted, so its buttons do not leave the tree; the sliver does.
    Wait Until Page Does Not Contain Element    ${ACCOUNT_DRAWER_SLIVER}    timeout=10s

Switcher Row
    [Arguments]    ${address}
    RETURN    tid=account_switcher_row_${address}

Switcher Addresses
    [Documentation]    Addresses of the accounts listed in the open switcher, in list order.
    @{rows}=    Get WebElements    ${SWITCHER_ROWS}
    @{addresses}=    Create List
    FOR    ${row}    IN    @{rows}
        ${id}=    Get Test ID    ${row}
        Append To List    ${addresses}    ${id.replace('account_switcher_row_', '')}
    END
    RETURN    ${addresses}

Token Approvals Should Have Answered
    ${loaded}=    Run Keyword And Return Status    Page Should Contain Element    ${TOKEN_APPROVALS_LOADED}
    IF    not ${loaded}    Page Should Contain Element    ${TOKEN_APPROVALS_UNAVAILABLE}

Accounts In The Wallet
    [Documentation]    Leaves the app on Home.
    Go Home
    Open Account Switcher
    @{addresses}=    Switcher Addresses
    Go Home
    Should Not Be Empty    ${addresses}    The account switcher lists no account.
    RETURN    ${addresses}

Count Accounts
    [Documentation]    From Home; leaves the app on Home with the switcher closed.
    Open Account Switcher
    @{addresses}=    Switcher Addresses
    Go Home
    ${count}=    Get Length    ${addresses}
    RETURN    ${count}

Add Account To Wallet
    [Documentation]    Creates a key account in the current wallet; it becomes the selected one. The
    ...                multichain row derives from the HD wallet, or starts one when there is none.
    Open Account Switcher
    Tap    ${ACCOUNT_MENU_ADD_BUTTON}
    Wait Until Page Contains Element    ${ADD_ACCOUNT_IMPORT_BUTTON}    timeout=20s
    # The tap lands - Click Element reports success and the button is on screen and enabled - and
    # the screen simply stays. Waiting it out for a minute found nothing on the way; a second tap
    # opens it at once, and the cases that follow inherited the missing account as their own failure.
    Tap Until    ${ADD_ACCOUNT_ADD_BUTTON}    ${ADD_ACCOUNT_MULTICHAIN_BUTTON}    timeout=20s
    # With more than one Universal wallet the app first asks which one to derive from.
    Tap Until    ${ADD_ACCOUNT_MULTICHAIN_BUTTON}    ${NAMING_OR_WALLET_PICKER}    timeout=30s
    ${picker}=    Run Keyword And Return Status    Page Should Contain Element    ${FIRST_HD_WALLET_ROW}
    IF    ${picker}
        Wait Until Settled    ${FIRST_HD_WALLET_ROW}
        Tap    ${FIRST_HD_WALLET_ROW}
        Wait Until Page Contains Element    ${ACCOUNT_FINISH_BUTTON}    timeout=30s
    END
    # The name field takes focus and the keyboard lifts the button; a tap while it moves misses.
    Wait Until Settled    ${ACCOUNT_FINISH_BUTTON}
    Tap Until Gone    ${ACCOUNT_FINISH_BUTTON}    ${ACCOUNT_FINISH_BUTTON}
    Wait Until Page Contains Element    ${MORE_BUTTON}    timeout=60s
    # The PIN prompt and banners can come back after an account is added.
    Wait Clear Of Startup Prompts

Ensure Two Accounts
    ${count}=    Count Accounts
    IF    ${count} < 2    Add Account To Wallet

Open Account Options
    Wait Until Page Contains Element    ${MORE_BUTTON}    timeout=30s
    # While the overview loads (a new account, or Home just remounted), a skeleton overlay with no
    # testID covers the button panel and takes taps without effect, so tap until the sheet opens.
    Wait Until Keyword Succeeds    30s    0.5s    Tap More Until Options Open
    Wait Until Settled    ${OPTIONS_NETWORKS_TITLE}

Tap More Until Options Open
    # A sheet that opened late must not be tapped again: the tap would land on its backdrop.
    ${open}=    Run Keyword And Return Status    Page Should Contain Element    ${OPTIONS_NETWORKS_TITLE}
    IF    ${open}    RETURN
    Tap    ${MORE_BUTTON}
    Wait Until Page Contains Element    ${OPTIONS_NETWORKS_TITLE}    timeout=3s

Open Account Option
    [Arguments]    ${option}
    Open Account Options
    Scroll Until Tappable    ${option}
    Tap    ${option}

Open Algorand Account Option
    [Documentation]    Rekey and rekeyed-account scan sit in the Algorand network row, behind its chevron.
    ...                An account on Algorand alone opens that row expanded, where a tap would fold it.
    [Arguments]    ${option}
    Open Account Options
    # The option itself can sit below the fold, out of Android's tree; the row's first child cannot.
    ${expanded}=    Run Keyword And Return Status    Page Should Contain Element    ${OPTION_ALGORAND_MIN_BALANCE}
    IF    not ${expanded}
        Scroll Until Tappable    ${OPTION_ALGORAND_EXPAND}
        Tap    ${OPTION_ALGORAND_EXPAND}
    END
    Scroll Until Tappable    ${option}
    Tap    ${option}

Start Account Removal
    [Documentation]    Stops on the final confirmation. An account not backed up warns first.
    Open Account Option    ${OPTION_REMOVE}
    Wait Until Page Contains Element    ${REMOVE_NEXT_STEP}    timeout=15s
    ${warned}=    Run Keyword And Return Status    Page Should Contain Element    ${REMOVE_BACKUP_CONTINUE_BUTTON}
    IF    ${warned}
        Wait Until Settled    ${REMOVE_BACKUP_CONTINUE_BUTTON}
        Tap    ${REMOVE_BACKUP_CONTINUE_BUTTON}
    END
    Wait Until Settled    ${REMOVE_CONFIRM_BUTTON}

Account Name Should Be
    [Documentation]    The account-options sheet is titled with the selected account's name.
    [Arguments]    ${name}
    Open Account Options
    Wait Until Page Contains    ${name}    timeout=10s

Skip If Ethereum Known Absent
    [Documentation]    Skips once an earlier case in this run has found the build offers no Ethereum,
    ...                so a case can skip before slow setup such as a seed import.
    Skip If    $ETHEREUM_OFFERED is False
    ...    The account cannot be put on Ethereum: this build is not multichain (CHAINS without ethereum).

Ensure Account On Ethereum
    [Documentation]    Leaves the account options open with the selected account on Ethereum, adding
    ...                the network when the build offers it and skipping when it does not. What a
    ...                multichain screen lacks cannot tell a build without Ethereum from a broken
    ...                screen; this sheet can.
    Skip If Ethereum Known Absent
    Open Account Options
    # The passphrase action sits in the sheet's top row, which the scroll below takes out of
    # Android's tree, so it is read first.
    ${keyed}=    Run Keyword And Return Status    Page Should Contain Element    ${OPTION_VIEW_PASSPHRASE}
    # Android lists only what is on screen, so the row is scrolled to before its absence counts.
    ${offered}=    Run Keyword And Return Status    Scroll Until Present    ${ETHEREUM_ROW_OR_SEE_ALL}
    # Scrolling the whole sheet to find nothing is slow, and a build does not change mid-run, so
    # the answer is kept. A keyless account offers no Ethereum on any build, so a "no" is kept
    # only when the sheet proves the account has a key, and fails loudly otherwise.
    IF    ${offered}
        Set Global Variable    ${ETHEREUM_OFFERED}    ${True}
    ELSE
        Should Be True    ${keyed}
        ...    The selected account offers no Ethereum and no passphrase: a case left a keyless account selected.
        Set Global Variable    ${ETHEREUM_OFFERED}    ${False}
    END
    Skip If    not ${offered}
    ...    The account cannot be put on Ethereum: this build is not multichain (CHAINS without ethereum).
    ${folded}=    Run Keyword And Return Status    Page Should Contain Element    ${NETWORKS_SEE_ALL}
    IF    ${folded}
        Scroll Until Tappable    ${NETWORKS_SEE_ALL}
        Tap    ${NETWORKS_SEE_ALL}
        Wait Until Page Contains Element    ${OPTION_ETHEREUM_ROW}    timeout=10s
    END
    ${addable}=    Run Keyword And Return Status    Page Should Contain Element    ${OPTION_ETHEREUM_ADD}
    IF    ${addable}
        Scroll Until Tappable    ${OPTION_ETHEREUM_ADD}
        Tap    ${OPTION_ETHEREUM_ADD}
        # Deriving the Ethereum key can ask for the PIN.
        Unlock With Known Pins
    END
    Wait Until Page Contains Element    ${OPTION_ETHEREUM_COPY}    timeout=60s

Options Should Offer No Key Actions
    [Documentation]    With the account options open: nothing to reveal, rekey or derive Ethereum from.
    Page Should Not Contain Element    ${OPTION_ETHEREUM_ROW}
    Page Should Not Contain Element    ${NETWORKS_SEE_ALL}
    Page Should Not Contain Element    ${OPTION_VIEW_PASSPHRASE}
    Page Should Not Contain Element    ${OPTION_REKEY}

Select Another Account Than
    [Documentation]    From Home, selects the first account in the switcher that is not ${address}.
    [Arguments]    ${address}
    Open Account Switcher
    @{addresses}=    Switcher Addresses
    FOR    ${candidate}    IN    @{addresses}
        IF    $candidate.lower() != $address.lower()
            ${row}=    Switcher Row    ${candidate}
            Tap    ${row}
            Wait Until Switcher Closed
            RETURN
        END
    END
    Go Home

Ensure EVM Watch Account Selected
    [Documentation]    Selects a watch account for a public 0x address and leaves the app on Home with its
    ...                asset list up. Skips on a build without Ethereum, which cannot watch a 0x address.
    ...                Adding the account probes each EVM chain for activity, and only the chains where
    ...                the address has some get a network chip.
    [Arguments]    ${address}
    Ensure Account On Ethereum
    # Balances and prices on a testnet are not the ones this reads, so the network is pinned.
    Load Fixture    mainnet
    Go Home
    Select Watch Account    ${address}
    Go Home
    Wait Until Page Contains Element    ${ASSET_NETWORK_FILTER}    timeout=90s

Network Chip Ids
    [Documentation]    The chain id of every network chip in the asset list's tree, All left out. Android
    ...                lists only what is on screen, so a chip scrolled out of the row is not returned;
    ...                Reveal Network Chip is what reaches a chip that is known by id.
    ${chips}=    Rows With Prefix    ${ASSET_NETWORK_CHIP_PREFIX}
    @{elements}=    Get WebElements    ${chips}
    @{ids}=    Create List
    FOR    ${element}    IN    @{elements}
        ${test_id}=    Get Test ID    ${element}
        ${chain}=    Evaluate    $test_id.removeprefix($ASSET_NETWORK_CHIP_PREFIX) if $test_id else ''
        IF    $chain and $chain != 'all' and $chain not in $ids
            Append To List    ${ids}    ${chain}
        END
    END
    RETURN    ${ids}

Select Network Chip
    [Documentation]    From Home, narrows the asset list to one network.
    [Arguments]    ${chain_id}
    Reveal Network Chip    ${chain_id}
    Tap    tid=${ASSET_NETWORK_CHIP_PREFIX}${chain_id}
    # The previous list's native row stays mounted until the new one renders, and ETH reads the same on
    # every chain, so the chip being selected is what says the list on screen is this chain's.
    Wait Until Keyword Succeeds    15s    1s    Network Chip Should Be Selected    ${chain_id}

Reveal Network Chip
    [Documentation]    Swipes the chip row until the chip's centre is inside the window, the same way on both
    ...                platforms. Android leaves a chip that is scrolled out of the row out of the tree and
    ...                iOS keeps it with an off-screen position, so presence alone says nothing on iOS. The row
    ...                is swiped toward its end first and back toward its start after that.
    [Arguments]    ${chain_id}
    ${chip}=    Set Variable    tid=${ASSET_NETWORK_CHIP_PREFIX}${chain_id}
    Wait Until Page Contains Element    ${ASSET_NETWORK_FILTER}    timeout=30s
    ${width}=    Get Window Width
    FOR    ${i}    IN RANGE    16
        ${present}=    Run Keyword And Return Status    Page Should Contain Element    ${chip}
        ${toward}=    Set Variable    ${{ 'end' if $i < 8 else 'start' }}
        IF    ${present}
            ${location}=    Get Element Location    ${chip}
            ${size}=    Get Element Size    ${chip}
            ${x}=    Evaluate    $location['x'] + $size['width'] / 2
            IF    0 < $x < $width and $size['width'] > 0    RETURN
            ${toward}=    Set Variable If    $x <= 0    start    end
        END
        ${row}=    Get Element Location    ${ASSET_NETWORK_FILTER}
        ${row_size}=    Get Element Size    ${ASSET_NETWORK_FILTER}
        ${y}=    Evaluate    int($row['y'] + $row_size['height'] / 2)
        ${near}=    Evaluate    int($width * 0.8)
        ${far}=    Evaluate    int($width * 0.2)
        IF    $toward == 'start'
            Swipe    start_x=${far}    start_y=${y}    end_x=${near}    end_y=${y}    duration=600ms
        ELSE
            Swipe    start_x=${near}    start_y=${y}    end_x=${far}    end_y=${y}    duration=600ms
        END
    END
    Fail    The ${chain_id} chip never scrolled into view.

Network Chip Should Be Selected
    [Arguments]    ${chain_id}
    ${selected}=    Get Element Attribute    tid=${ASSET_NETWORK_CHIP_PREFIX}${chain_id}    selected
    Should Be True    str($selected).lower() in ('true', '1')    msg=The ${chain_id} chip is not selected after its tap.

Native Row Should Not Show A Placeholder
    [Documentation]    The price regression alone: a chain's native row, if it is listed, has no `---` where
    ...                a value should be. A chain where the address holds little or nothing may list no
    ...                native row at all, which is fine. The caller retries it for the price to load.
    [Arguments]    ${chain_id}
    ${listed}=    Run Keyword And Return Status    Scroll Until Present    ${ASSET_NATIVE_ROW}
    IF    not ${listed}    RETURN
    ${text}=    Text Under    ${ASSET_NATIVE_ROW}
    Should Not Contain    ${text}    ---    msg=The ${chain_id} native row shows a placeholder instead of a value: "${text}".

Native Row Should Show Balance And Fiat Value
    [Documentation]    The narrowed list's native row has to print a non-zero amount of the coin and a
    ...                non-zero value in the preferred currency (USD unless the device changed it). Both
    ...                come from live data, so only their shape is read. The caller retries it: the value
    ...                shows once the price has loaded.
    [Arguments]    ${chain_id}
    Scroll Until Present    ${ASSET_NATIVE_ROW}
    ${text}=    Text Under    ${ASSET_NATIVE_ROW}
    ${fiat}=    Evaluate    ''.join(__import__('re').findall(r'[$€£¥][ ]?[0-9][0-9,.]*', $text)[:1])
    ${balance}=    Evaluate    $text.replace($fiat, '') if $fiat else $text
    Should Not Contain    ${text}    ---    msg=The ${chain_id} native row shows a placeholder instead of a value: "${text}".
    Should Not Be Empty    ${fiat}    msg=The ${chain_id} native row shows no fiat value: "${text}".
    Should Match Regexp    ${fiat}    [1-9]    msg=The ${chain_id} native row values the holding at zero: "${text}".
    Should Match Regexp    ${balance}    [1-9]    msg=The ${chain_id} native row shows no balance: "${text}".

Account Total Should Show A Value
    [Documentation]    The home total is a number, not the `---` shown while the fiat values are missing.
    ${text}=    Text Under    ${PORTFOLIO_PRIMARY_VALUE}
    Should Not Contain    ${text}    ---    msg=The account total is a placeholder: "${text}".
    Should Match Regexp    ${text}    [1-9]    msg=The account total shows no value: "${text}".

Receive Should Show Address
    [Documentation]    The receive screen prints the selected account's full address.
    [Arguments]    ${address}
    Tap    ${RECEIVE_BUTTON}
    Choose Algorand If Asked    receive    ${RECEIVE_COPY_ADDRESS_BUTTON}
    Wait Until Page Contains    ${address}    timeout=10s

Choose Algorand If Asked
    [Documentation]    Send and Receive open on a network picker when the account could use more
    ...                than one chain, as on a multichain build. Algorand is picked by chain id, not
    ...                as the first row: these flows assert Algorand behaviour.
    [Arguments]    ${flow}    ${next}
    ${row}=    Set Variable    ${flow}_chain_row_algorand
    ${next_id}=    Bare Test Id    ${next}
    Wait Until Page Contains Element
    ...    xpath=//*[@name='${row}' or @resource-id='${row}' or @content-desc='${row}' or @name='${next_id}' or @resource-id='${next_id}' or @content-desc='${next_id}']
    ...    timeout=20s
    ${asked}=    Run Keyword And Return Status    Page Should Contain Element    tid=${row}
    IF    ${asked}
        Wait Until Settled    tid=${row}
        Tap Until    tid=${row}    ${next}    timeout=20s
    END

Open Menu
    Wait Until Page Contains Element    ${MENU_TAB}    timeout=30s
    Tap    ${MENU_TAB}
    Wait Until Page Contains Element    ${MENU_SETTINGS_BUTTON}    timeout=30s

Switch To Testnet
    [Documentation]    Testnet is listed only with Developer Mode on; both settings persist.
    Open Menu
    Tap    ${MENU_SETTINGS_BUTTON}
    Wait Until Page Contains Element    ${SETTINGS_SECURITY_ITEM}    timeout=20s
    Scroll Until Tappable    ${SETTINGS_DEVELOPER_ITEM}
    Tap    ${SETTINGS_DEVELOPER_ITEM}
    Wait Until Page Contains Element    ${DEVELOPER_NODE_ITEM}    timeout=20s
    Tap    ${DEVELOPER_NODE_ITEM}
    Wait Until Page Contains Element    ${NODE_DEVELOPER_MODE_SWITCH}    timeout=20s
    ${listed}=    Run Keyword And Return Status    Page Should Contain Element    ${NODE_CHAIN_NETWORKS}
    IF    not ${listed}    Tap    ${NODE_DEVELOPER_MODE_SWITCH}
    # Algorand's radio heads a list that, on a multichain build, runs several screens down: a
    # scroll that starts before the list renders passes it and never comes back.
    Wait Until Page Contains Element    ${NODE_TESTNET_RADIO}    timeout=15s
    Scroll Until Tappable    ${NODE_TESTNET_RADIO}    start
    Tap    ${NODE_TESTNET_RADIO}
    Go Home

Select Watch Account
    [Documentation]    Selects the watch account for ${address}, adding it first if the wallet
    ...                does not have it yet.
    [Arguments]    ${address}
    ${row}=    Switcher Row    ${address}
    Open Account Switcher
    ${listed}=    Tap If Present    ${row}
    IF    ${listed}
        Wait Until Switcher Closed
        RETURN
    END
    Add Watch Account    ${address}
    Go Home
    Open Account Switcher
    Tap    ${row}
    Wait Until Switcher Closed

Add Watch Account
    [Documentation]    From the open switcher, adds a watch account typing ${input}, an address or a name. A
    ...                name has to be resolved first: pass the text its caption shows as ${resolved_text}.
    [Arguments]    ${input}    ${resolved_text}=${EMPTY}
    Tap    ${ACCOUNT_MENU_ADD_BUTTON}
    Wait Until Page Contains Element    ${ADD_ACCOUNT_IMPORT_BUTTON}    timeout=20s
    Tap If Present    ${ADD_ACCOUNT_SEE_OTHER_BUTTON}
    Wait Until Page Contains Element    ${ADD_ACCOUNT_WATCH_BUTTON}    timeout=10s
    Tap    ${ADD_ACCOUNT_WATCH_BUTTON}
    Wait Until Page Contains Element    ${WATCH_INFO_CREATE_BUTTON}    timeout=20s
    Tap    ${WATCH_INFO_CREATE_BUTTON}
    Wait Until Page Contains Element    ${WATCH_ADDRESS_INPUT}    timeout=20s
    Type Exactly    ${WATCH_ADDRESS_INPUT}    ${input}
    Dismiss Keyboard
    # The backend answers a name search a moment after the typing settles; the button stays disabled until it does.
    IF    $resolved_text
        Wait Until Page Contains    ${resolved_text}    timeout=45s
    END
    Tap Until    ${WATCH_SUBMIT_BUTTON}    ${ACCOUNT_FINISH_BUTTON}
    Wait Until Settled    ${ACCOUNT_FINISH_BUTTON}
    Tap Until Gone    ${ACCOUNT_FINISH_BUTTON}    ${ACCOUNT_FINISH_BUTTON}
    Wait Until Page Contains Element    ${MORE_BUTTON}    timeout=60s
    Wait Clear Of Startup Prompts

Watch Account By Name
    [Documentation]    Adds a watch account by typing an ENS name and leaves the app on Home. Skips on a build
    ...                without Ethereum, which cannot resolve names. The network is pinned to mainnet, where
    ...                the name lives.
    [Arguments]    ${name}
    Ensure Account On Ethereum
    Load Fixture    mainnet
    Go Home
    Open Account Switcher
    Add Watch Account    ${name}    ${NAME_RESOLVED_TEXT} ${name}
    Go Home

Account Should Be Listed
    [Documentation]    The switcher lists a row for ${address}, compared ignoring case so a constant that is not
    ...                the checksummed form still matches the one the app stores.
    [Arguments]    ${address}
    Open Account Switcher
    @{listed}=    Switcher Addresses
    ${lowered}=    Evaluate    [a.lower() for a in $listed]
    Go Home
    Should Contain    ${lowered}    ${address.lower()}
    ...    msg=The wallet does not list ${address}; its accounts are ${listed}.

Watched Account Should List NFTs On
    [Documentation]    Watches ${address} on mainnet, checks its NFTs tab lists at least one NFT and that the first
    ...                one is on ${chain}. Skips on a build without Ethereum. With two or more NFT networks the tab
    ...                has a chip per network, which is tapped. Either way the first collectible is opened and its
    ...                detail screen has to link to ${chain}'s explorer, since the row list alone does not say which
    ...                chain its rows belong to when there is no chip row.
    [Arguments]    ${address}    ${chain}
    Ensure Account On Ethereum
    Load Fixture    mainnet
    Go Home
    Select Watch Account    ${address}
    Go Home
    Wait Until Page Contains Element    ${EVM_NFTS_TAB}    timeout=60s
    ...    error=The watch account of ${address} has no NFTs tab, so no network it is on serves NFTs.
    Tap    ${EVM_NFTS_TAB}
    ${has_chips}=    Run Keyword And Return Status
    ...    Wait Until Page Contains Element    ${NFT_NETWORK_FILTER_ALL}    timeout=30s
    IF    ${has_chips}    Select NFT Network Chip    ${chain}    ${address}
    Wait Until Page Contains Element    ${ANY_COLLECTIBLE_ROW}    timeout=60s
    ...    error=The NFTs tab of ${address} lists no NFT on ${chain}.
    Tap    ${ANY_COLLECTIBLE_ROW}
    Wait Until Page Contains Element    ${EVM_COLLECTIBLE_DETAIL_SCREEN}    timeout=20s
    ...    error=The first NFT of ${address} did not open its detail screen.
    Collectible Detail Should Be On    ${chain}    ${address}

Collectible Detail Should Be On
    [Documentation]    The detail screen has no chain name. Its "Show on" row shows the explorer's domain, which is
    ...                the chain's, so that row is what says the NFT is on ${chain}.
    [Arguments]    ${chain}    ${address}
    ${known}=    Run Keyword And Return Status    Dictionary Should Contain Key    ${EVM_EXPLORER_DOMAINS}    ${chain}
    IF    not ${known}
        Fail    The e2e has no explorer domain for ${chain}, so it cannot tell that its NFTs are on it.
    END
    ${domain}=    Get From Dictionary    ${EVM_EXPLORER_DOMAINS}    ${chain}
    # iOS folds the row into one element labelled "Show on, <domain>"; the leading space keeps
    # etherscan.io from matching optimistic.etherscan.io or sepolia.etherscan.io.
    ${row}=    Set Variable    xpath=//*[@text='${domain}' or contains(concat(' ', @label), ' ${domain}') or contains(concat(' ', @name), ' ${domain}')]
    Run Keyword And Ignore Error    Scroll Until Present    ${row}
    Wait Until Page Contains Element    ${row}    timeout=5s
    ...    error=The first NFT of ${address} does not link to ${domain}, so it is not on ${chain}.

Select NFT Network Chip
    [Documentation]    Taps the chip of ${chain}, swiping the chip row first when it is past the screen's edge.
    ...                Android lists only what is on screen, and the chips follow the chain order.
    [Arguments]    ${chain}    ${address}
    ${chip}=    Set Variable    tid=${NFT_NETWORK_CHIP_PREFIX}${chain}
    ${location}=    Get Element Location    ${NFT_NETWORK_FILTER_ALL}
    ${height}=    Get Window Height
    ${row_percent}=    Evaluate    int($location['y'] * 100 / $height) + 2
    FOR    ${attempt}    IN RANGE    5
        ${present}=    Run Keyword And Return Status    Page Should Contain Element    ${chip}
        IF    ${present}    BREAK
        Swipe By Percent    80    ${row_percent}    20    ${row_percent}    duration=400ms
    END
    Wait Until Page Contains Element    ${chip}    timeout=5s
    ...    error=The NFTs tab of ${address} has no ${chain} chip.
    Tap    ${chip}
    # The All list's rows stay mounted until the narrowed one renders, so the chip being selected is
    # what says the rows below are this chain's.
    Wait Until Keyword Succeeds    15s    1s    NFT Network Chip Should Be Selected    ${chain}

NFT Network Chip Should Be Selected
    [Arguments]    ${chain}
    ${selected}=    Get Element Attribute    tid=${NFT_NETWORK_CHIP_PREFIX}${chain}    selected
    Should Be True    str($selected).lower() in ('true', '1')    msg=The ${chain} NFT chip is not selected after its tap.

Leave EVM Watch Account
    [Documentation]    Teardown: the cases after this one act on the selected account and need one with a key.
    [Arguments]    ${address}
    Run Keywords    Capture Failure Screenshot    AND    Go Home
    ...    AND    Select Another Account Than    ${address}

Passphrase Ack Row
    [Documentation]    The acknowledgement row at this index. A bare prefix variable cannot be
    ...                concatenated into an xpath, so the index is applied here instead.
    [Arguments]    ${index}
    RETURN    tid=${PASSPHRASE_ACK_ROW_ID}${index}

Acknowledge And Reveal Passphrase
    [Documentation]    Checks the four acknowledgement rows and opens the passphrase behind them.
    ...
    ...                Reveal is disabled until every row is checked, and the tap that followed the
    ...                fourth row went out before React had re-rendered it: it landed on a disabled
    ...                button, reported success, and the sheet stayed. "The grid did not appear in
    ...                20 seconds" was the only thing that said so - and in the accounts suite the
    ...                two cases after it then failed on the account this one never got to make.
    ...
    ...                So wait for the app's own gate instead. If that times out, a row's tap is
    ...                what went missing, and the failure says that rather than naming the grid.
    Wait Until Settled    ${PASSPHRASE_ACK_REVEAL}
    FOR    ${index}    IN RANGE    4
        ${row}=    Passphrase Ack Row    ${index}
        Tap    ${row}
    END
    Wait Until Keyword Succeeds    10s    0.5s
    ...    Element Should Be Enabled    ${PASSPHRASE_ACK_REVEAL}
    Reveal The Passphrase

Reveal The Passphrase
    [Documentation]    Taps Reveal, and says which of three things went wrong when no grid follows.
    ...
    ...                The sheet holding the phrase renders three ways and only one of them is
    ...                addressable: the grid. While the mnemonic is being fetched it draws a
    ...                spinner, and when that fails it draws an error box - neither carries a
    ...                testID. So "the grid did not appear in 20 seconds" covered the flow never
    ...                opening, the flow opening and failing to produce the phrase, and the tap
    ...                doing nothing: three bugs in three different places, reported identically.
    ...
    ...                The container does carry a testID, which separates them. The grid itself
    ...                arrives in half a second or not at all - 32 passing runs, none above 0.5s -
    ...                so a wait that expires is never a slow render, and raising it would only
    ...                make the wrong answer take longer.
    FOR    ${attempt}    IN RANGE    3
        Tap    ${PASSPHRASE_ACK_REVEAL}
        ${shown}=    Run Keyword And Return Status
        ...    Wait Until Page Contains Element    ${PASSPHRASE_GRID}    timeout=20s
        IF    ${shown}    RETURN
        ${sheet_up}=    Run Keyword And Return Status
        ...    Page Should Contain Element    ${PASSPHRASE_SHEET}
        IF    ${sheet_up}
            Fail    The passphrase sheet opened and showed no words in 20s: the app is still fetching the mnemonic, or has drawn its error box.
        END
        ${still_offered}=    Run Keyword And Return Status
        ...    Page Should Contain Element    ${PASSPHRASE_ACK_REVEAL}
        IF    not ${still_offered}
            Fail    Reveal was acted on - the acknowledgement sheet is gone - but no passphrase sheet followed it.
        END
        Log    Reveal did not open the passphrase sheet; tapping it again.    level=WARN
    END
    Fail    Reveal did not open the passphrase sheet over three taps.

Confirm Removal Until The Sheet Goes
    [Documentation]    Taps Remove until the confirmation sheet leaves.
    ...
    ...                A single tap was swallowed on a run where the screenshot showed the sheet
    ...                still open with both buttons on it, so the tap never reached the button
    ...                rather than removal being slow. Cancel is never tapped, so a retry cannot
    ...                undo a removal that did start.
    FOR    ${attempt}    IN RANGE    4
        Run Keyword And Ignore Error    Tap    ${REMOVE_CONFIRM_BUTTON}
        ${gone}=    Run Keyword And Return Status
        ...    Wait Until Page Does Not Contain Element    ${REMOVE_CONFIRM_BUTTON}    timeout=10s
        IF    ${gone}    RETURN
    END
    ${cancel}=    Run Keyword And Return Status
    ...    Page Should Contain Element    ${REMOVE_CANCEL_BUTTON}
    Fail    The remove-account sheet is still up after four taps on Remove (its Cancel is ${cancel} present), so the taps are not reaching the button.

Open Header Menu
    Wait Until Settled    ${HEADER_MENU}
    Tap    ${HEADER_MENU}
    Wait Until Page Contains Element    ${HEADER_MENU_ANY_ROW}    timeout=10s
    ...    error=The header menu opened no rows.

Header Menu Should Offer
    [Arguments]    ${row}
    Page Should Contain Element    ${row}
    ...    message=The header menu does not offer ${row}.

Choose Header Menu Row
    [Documentation]    Picking a row closes the menu.
    [Arguments]    ${row}
    Tap    ${row}
    Wait Until Page Does Not Contain Element    ${HEADER_MENU_ANY_ROW}    timeout=10s

Header Menu Row Should Flip
    [Documentation]    Picks whichever of the two rows the menu offers, expects the other one next, picks
    ...                that to put the setting back, and expects the first again. Go Home at the end
    ...                closes the menu the last check left open.
    [Arguments]    ${one}    ${other}
    Open Header Menu
    ${one_up}=    Run Keyword And Return Status    Page Should Contain Element    ${one}
    ${before}=    Set Variable If    ${one_up}    ${one}    ${other}
    ${after}=    Set Variable If    ${one_up}    ${other}    ${one}
    Choose Header Menu Row    ${before}
    Open Header Menu
    Header Menu Should Offer    ${after}
    Choose Header Menu Row    ${after}
    Open Header Menu
    Header Menu Should Offer    ${before}
    Go Home

Restore Chart Hidden
    [Documentation]    Hidden is the app's default, so that is what a case that failed halfway puts back.
    Go Home
    Open Header Menu
    ${shown}=    Run Keyword And Return Status    Page Should Contain Element    ${HEADER_MENU_HIDE_CHART}
    IF    ${shown}
        Choose Header Menu Row    ${HEADER_MENU_HIDE_CHART}
    ELSE
        Go Home
    END

Restore Stealth Mode Off
    [Documentation]    Stealth mode hides every amount in the app, so a case that fails halfway must not
    ...                leave it on for the next one.
    Go Home
    Open Header Menu
    ${on}=    Run Keyword And Return Status    Page Should Contain Element    ${HEADER_MENU_EXIT_STEALTH}
    IF    ${on}
        Choose Header Menu Row    ${HEADER_MENU_EXIT_STEALTH}
    ELSE
        Go Home
    END
