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

import { DeeplinkType } from './links'

/**
 * Whether server-chosen content (a push, an in-app notification or a banner
 * CTA) may fire a given deeplink.
 *
 * The URL comes from the notifications backend or the CMS (or whoever holds
 * their credentials), and its provenance is itself a trust cue, so
 * only navigation-shaped types are admitted. Anything that pre-fills a
 * transfer, signs, pairs, or writes wallet state is refused.
 *
 * Exhaustive `Record` for the same reason as `DEEPLINK_PAGE_POLICY`: a new
 * `DeeplinkType` fails to compile until it is classified here. The lookup takes
 * any string, so a type nothing here classifies is refused too.
 */
export const DEEPLINK_NOTIFICATION_POLICY: Record<DeeplinkType, boolean> = {
    [DeeplinkType.HOME]: true,
    [DeeplinkType.ACCOUNT_DETAIL]: true,
    [DeeplinkType.ASSET_DETAIL]: true,
    [DeeplinkType.NFT_DETAIL]: true,
    // Refused because a push's provenance is a trust cue: one that opens the
    // camera or a backup flow is the shape of a lure. Any app or site can still
    // open these through the URL scheme; that is acceptable because each lands
    // on the app's own flow, whose secret-handling steps ask for the PIN.
    [DeeplinkType.SCAN]: false,
    [DeeplinkType.CLOUD_BACKUP]: false,
    [DeeplinkType.PASSPHRASE_BACKUP]: false,
    // Both only open a Messages tab, which a push already lands on.
    [DeeplinkType.INBOX]: true,
    [DeeplinkType.NOTIFICATIONS]: true,
    // Home with a drawer open: nothing a push couldn't already reach.
    [DeeplinkType.PORTFOLIO]: true,
    // Navigation only; the screen reads the transaction from the account's own history.
    [DeeplinkType.TRANSACTION_DETAIL]: true,
    [DeeplinkType.ASSET_TRANSACTIONS]: true,
    [DeeplinkType.ASSET_INBOX]: true,
    // Fetched by id from the backend and reviewed in the sheet; the link
    // carries no transaction content of its own.
    [DeeplinkType.SIGN_REQUEST]: true,
    [DeeplinkType.CARDS]: true,
    [DeeplinkType.STAKING]: true,
    [DeeplinkType.DISCOVER_PATH]: true,
    // Scheme-gated by `isSafeBrowserUrl`; kept for campaign pushes.
    [DeeplinkType.DISCOVER_BROWSER]: true,
    [DeeplinkType.INTERNAL_BROWSER]: true,
    // The backend's opt-in-request push. The handler stops at a confirmation
    // sheet (asset, account, fee) before anything is signed.
    [DeeplinkType.ASSET_OPT_IN]: true,
    // Opens the on-ramp section; carries no address or amount.
    [DeeplinkType.BUY]: true,

    [DeeplinkType.TRANSFER]: false,
    [DeeplinkType.RECEIVER_ACCOUNT_SELECTION]: false,
    [DeeplinkType.CHAIN_ACTION]: false,
    [DeeplinkType.WALLET_CONNECT]: false,
    [DeeplinkType.LIQUID_AUTH]: false,
    [DeeplinkType.RECOVER_ADDRESS]: false,
    [DeeplinkType.PERA_WEB_IMPORT]: false,
    [DeeplinkType.SHARED_ACCOUNT_IMPORT]: false,
    [DeeplinkType.ADD_WATCH_ACCOUNT]: false,
    [DeeplinkType.ADD_CONTACT]: false,
    [DeeplinkType.EDIT_CONTACT]: false,
    [DeeplinkType.ADDRESS_ACTIONS]: false,
    [DeeplinkType.SWAP]: false,
    [DeeplinkType.SELL]: false,
}

const POLICY_BY_TYPE: Partial<Record<string, boolean>> =
    DEEPLINK_NOTIFICATION_POLICY

export const isNotificationAllowedDeeplinkType = (type: string): boolean =>
    POLICY_BY_TYPE[type] === true
