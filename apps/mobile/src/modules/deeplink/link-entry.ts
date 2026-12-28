/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

import type {
    EntryFlow,
    EntryPoint,
    EventValue,
} from '@perawallet/wallet-core-device'
import {
    DeeplinkType,
    type LinkSource,
} from '@perawallet/wallet-core-deeplinks'
import type { Optional } from '@perawallet/wallet-core-shared'

/**
 * What the user came in through. `LinkSource` is about trust, so it cannot tell
 * a pasted link from a scanned one, or a banner from a web page.
 */
export type LinkEntry = Extract<
    EntryPoint,
    'deeplink' | 'qr' | 'paste' | 'notification' | 'banner' | 'web_page'
>

const ENTRY_BY_SOURCE: Record<LinkSource, LinkEntry> = {
    deeplink: 'deeplink',
    qr: 'qr',
    notification: 'notification',
    'in-app': 'web_page',
}

export const linkEntryOf = (source: LinkSource): LinkEntry =>
    ENTRY_BY_SOURCE[source]

const FLOW_BY_TYPE: Partial<Record<DeeplinkType, EntryFlow>> = {
    [DeeplinkType.SWAP]: 'swap',
    [DeeplinkType.BUY]: 'fund',
    [DeeplinkType.CARDS]: 'card',
    [DeeplinkType.SELL]: 'gift_card',
    [DeeplinkType.STAKING]: 'staking',
}

export const entryFlowOf = (type: DeeplinkType): Optional<EntryFlow> =>
    FLOW_BY_TYPE[type]

const TARGET_BY_TYPE: Record<
    DeeplinkType,
    EventValue<'app_entry', 'target'>
> = {
    [DeeplinkType.SWAP]: 'swap',
    [DeeplinkType.BUY]: 'fund',
    [DeeplinkType.CARDS]: 'card',
    [DeeplinkType.SELL]: 'gift_card',
    [DeeplinkType.STAKING]: 'staking',
    [DeeplinkType.DISCOVER_PATH]: 'discover',
    [DeeplinkType.DISCOVER_BROWSER]: 'web_link',
    [DeeplinkType.INTERNAL_BROWSER]: 'web_link',
    [DeeplinkType.TRANSFER]: 'send',
    [DeeplinkType.RECEIVER_ACCOUNT_SELECTION]: 'send',
    [DeeplinkType.ASSET_OPT_IN]: 'asset',
    [DeeplinkType.ASSET_DETAIL]: 'asset',
    [DeeplinkType.ASSET_TRANSACTIONS]: 'asset',
    [DeeplinkType.ASSET_INBOX]: 'asset',
    [DeeplinkType.NFT_DETAIL]: 'asset',
    [DeeplinkType.INBOX]: 'account',
    [DeeplinkType.TRANSACTION_DETAIL]: 'account',
    [DeeplinkType.ACCOUNT_DETAIL]: 'account',
    [DeeplinkType.ADDRESS_ACTIONS]: 'account',
    [DeeplinkType.ADD_WATCH_ACCOUNT]: 'account',
    [DeeplinkType.RECOVER_ADDRESS]: 'account',
    [DeeplinkType.PERA_WEB_IMPORT]: 'account',
    [DeeplinkType.SHARED_ACCOUNT_IMPORT]: 'account',
    [DeeplinkType.SIGN_REQUEST]: 'account',
    [DeeplinkType.WALLET_CONNECT]: 'dapp_connect',
    [DeeplinkType.LIQUID_AUTH]: 'dapp_connect',
    [DeeplinkType.ADD_CONTACT]: 'none',
    [DeeplinkType.EDIT_CONTACT]: 'none',
    [DeeplinkType.CHAIN_ACTION]: 'none',
    [DeeplinkType.SCAN]: 'none',
    [DeeplinkType.CLOUD_BACKUP]: 'none',
    [DeeplinkType.PASSPHRASE_BACKUP]: 'none',
    [DeeplinkType.NOTIFICATIONS]: 'none',
    [DeeplinkType.PORTFOLIO]: 'none',
    [DeeplinkType.HOME]: 'none',
}

export const entryTargetOf = (
    type: DeeplinkType,
): EventValue<'app_entry', 'target'> => TARGET_BY_TYPE[type]
