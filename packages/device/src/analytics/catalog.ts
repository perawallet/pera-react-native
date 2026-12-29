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

import { CHAIN_IDS } from '@perawallet/wallet-core-chain-contract'
import type { Maybe } from '@perawallet/wallet-core-shared'
import { SCREEN_NAMES } from './screens'

export const MAX_DURATION_SECONDS = 3600

/**
 * What a property may carry: one value of a list, a flag, or a number of
 * seconds. There is no free-text kind on purpose: an address, a name or a link
 * passed by mistake then has no property that can carry it. A number of seconds
 * is the one value not taken from a list, so never pass an amount or an id there.
 */
export type PropertySpec = readonly string[] | 'boolean' | 'seconds'

const ENTRY_POINTS = [
    'tab',
    'home',
    'empty_network',
    'no_funds',
    'asset_detail',
    'claim_asset',
    'card',
    'card_add_funds',
    'account_switcher',
    'add_account',
    'menu',
    'deeplink',
    'qr',
    'paste',
    'notification',
    'banner',
    'web_page',
    'resume',
    'unknown',
] as const

export type EntryPoint = (typeof ENTRY_POINTS)[number]

const VALUE_BUCKETS = [
    'under_10',
    '10_100',
    '100_1k',
    '1k_10k',
    'over_10k',
    'unknown',
] as const

export type ValueBucket = (typeof VALUE_BUCKETS)[number]

const ASSET_KINDS = ['native', 'stablecoin', 'other'] as const

export type AssetKind = (typeof ASSET_KINDS)[number]

// Widened to string: the router names providers and may add one at any time.
const PROVIDERS: readonly string[] = [
    'tinyman',
    'tinyman_v2',
    'tinyman_swap_router',
    'vestige',
    'vestige_v3',
    'vestige_v4',
    'folks',
    'folks_router',
    'haystack',
    'deflex',
    'exodus',
    'xo',
    'xo_v4',
    'meld',
    'banxa',
    'transak',
    'moonpay',
    'sardine',
    'stripe',
    'mercuryo',
    'coinbasepay',
    'akoya',
    'alchemypay',
    'authorizenet',
    'bilira',
    'binanceconnect',
    'binancepay',
    'blockchaindotcom',
    'boomfi',
    'braintree',
    'brale',
    'btcdirect',
    'checkout',
    'circle',
    'coinflow',
    'eldorado',
    'finicity',
    'fonbnk',
    'guardarian',
    'harbour',
    'koywe',
    'kryptonim',
    'mesh',
    'meso',
    'moov',
    'mx',
    'nmi',
    'noah',
    'onmeta',
    'onrampmoney',
    'paybis',
    'paypal',
    'plaid',
    'ramp',
    'revolut',
    'robinhood',
    'saltedge',
    'saltedgepartners',
    'shift4',
    'simplex',
    'square',
    'swapped',
    'topper',
    'transfi',
    'tremendous',
    'unlimit',
    'wyre',
    'xanpool',
    'yellowcard',
    'yodlee',
]

const ACCOUNT_METHODS = [
    'create',
    'create_quantum',
    'import_phrase',
    'import_private_key',
    'import_backup',
    'import_web',
    'import_shared',
    'import_rekeyed',
    'create_shared',
    'cloud_restore',
    'watch',
    'hardware',
] as const

const SWAP_STEPS = [
    'open',
    'amount',
    'quote',
    'review',
    'confirm',
    'sign',
] as const

const FUND_STEPS = ['open', 'quote', 'submit'] as const

const CARD_STEPS = [
    'intro',
    'email',
    'email_verify',
    'password',
    'phone',
    'phone_verify',
    'personal_details',
    'address',
    'mailing_address',
    'additional_details',
    'verification',
    'tax_id',
    'signing',
] as const

const DEPOSIT_METHODS = ['direct', 'swap'] as const

const FAILURE_REASONS = [
    'cancelled',
    'rejected',
    'invalid',
    'duplicate',
    'insufficient_balance',
    'network',
    'server',
    'unconfirmed',
    'unknown',
] as const

const OUTCOMES = ['approved', 'rejected', 'failed'] as const

const common = { entry_point: ENTRY_POINTS, chain_id: CHAIN_IDS } as const

const swapOffer = {
    ...common,
    value_bucket: VALUE_BUCKETS,
    asset_in_kind: ASSET_KINDS,
    asset_out_kind: ASSET_KINDS,
    provider: PROVIDERS,
} as const

const swapResult = {
    ...swapOffer,
    duration_s: 'seconds',
    is_delayed: 'boolean',
} as const

const fundOffer = {
    ...common,
    provider: PROVIDERS,
    value_bucket: VALUE_BUCKETS,
} as const

/** Every product event and the properties it may carry. */
export const EVENTS = {
    screen_view: {
        screen_name: SCREEN_NAMES,
        previous_screen: SCREEN_NAMES,
    },
    app_entry: {
        entry_point: ['deeplink', 'qr', 'paste', 'notification', 'banner'],
        target: [
            'swap',
            'fund',
            'card',
            'gift_card',
            'staking',
            'discover',
            'send',
            'receive',
            'asset',
            'account',
            'dapp_connect',
            'web_link',
            'none',
        ],
    },
    onboarding_start: { method: ACCOUNT_METHODS },
    onboarding_fail: { method: ACCOUNT_METHODS, reason: FAILURE_REASONS },
    account_add: {
        method: ACCOUNT_METHODS,
        chain_id: CHAIN_IDS,
        is_first: 'boolean',
    },
    backup_complete: {},
    wallet_funded: { chain_id: CHAIN_IDS, method: ACCOUNT_METHODS },

    swap_open: common,
    swap_amount_enter: {
        ...common,
        method: ['typed', 'max', 'percent', 'minimum'],
    },
    swap_quote: {
        ...common,
        to_chain_id: CHAIN_IDS,
        route_kind: ['single_chain', 'cross_chain'],
        duration_s: 'seconds',
    },
    swap_blocked: {
        ...common,
        reason: [
            'amount_too_low',
            'amount_too_high',
            'invalid_amount',
            'no_route',
            'unsupported',
            'restricted',
            'network_unavailable',
            'unavailable',
            'unavailable_on_device',
            'insufficient_balance',
        ],
    },
    swap_review: swapOffer,
    swap_confirm: swapOffer,
    swap_sign: swapOffer,
    swap_pending: {
        ...common,
        reason: ['cosign', 'cross_chain', 'payout', 'unconfirmed'],
    },
    swap_complete: swapResult,
    swap_fail: {
        ...swapResult,
        stage: ['prepare', 'signing', 'submission', 'settlement'],
        reason: [
            'asset_frozen',
            'insufficient_native_balance',
            'prepare_failed',
            'no_signable_steps',
            'unsupported_steps',
            'quote_mismatch',
            'simulation_refused',
            'below_minimum',
            'quantum_blocked',
            'device_proof_failed',
            'signing_failed',
            'submission_failed',
            'partly_sent',
            'reverted',
            'refunded',
            'expired',
            'declined',
            'unknown',
        ],
    },
    swap_abandon: {
        ...common,
        last_step: SWAP_STEPS,
        reason: ['left', 'cancelled', 'rejected', 'quote_expired'],
    },

    fund_open: common,
    fund_quote: { ...common, duration_s: 'seconds' },
    fund_blocked: {
        ...common,
        reason: [
            'amount_too_low',
            'amount_too_high',
            'no_quotes',
            'unavailable',
            'quote_expired',
            'attestation',
            'sponsor_unavailable',
            'shared_account_unfunded',
            'opt_in_failed',
            'cancelled',
            'unknown',
        ],
    },
    fund_submit: fundOffer,
    fund_handoff: fundOffer,
    fund_complete: { ...fundOffer, is_delayed: 'boolean' },
    fund_fail: {
        ...fundOffer,
        is_delayed: 'boolean',
        reason: [
            'order_failed',
            'failed',
            'expired',
            'cancelled',
            'refunded',
            'unknown',
        ],
    },
    fund_abandon: { ...common, last_step: FUND_STEPS },

    card_open: { entry_point: ENTRY_POINTS },
    card_step: { step: CARD_STEPS },
    card_onboarding_fail: { step: CARD_STEPS, reason: FAILURE_REASONS },
    card_kyc_result: { result: ['verified', 'pending'] },
    card_created: { funding_type: ['auto', 'manual'] },
    card_active: { is_delayed: 'boolean' },
    card_deposit_start: {
        method: DEPOSIT_METHODS,
        value_bucket: VALUE_BUCKETS,
    },
    card_deposit_complete: { method: DEPOSIT_METHODS },
    card_deposit_fail: { method: DEPOSIT_METHODS, reason: FAILURE_REASONS },

    gift_card_open: { entry_point: ENTRY_POINTS },
    gift_card_confirm: { chain_id: CHAIN_IDS },
    gift_card_complete: { chain_id: CHAIN_IDS },
    gift_card_fail: { reason: FAILURE_REASONS },
    staking_open: common,
    staking_project_open: { chain_id: CHAIN_IDS },

    dapp_open: {
        opened_from: ['featured', 'favorite', 'search', 'typed', 'web_page'],
    },
    dapp_connect: { result: OUTCOMES, chain_id: CHAIN_IDS },
    dapp_sign: { result: OUTCOMES, chain_id: CHAIN_IDS },
    // On EVM chains this means broadcast: a later revert is not reported.
    send_complete: { chain_id: CHAIN_IDS, asset_in_kind: ASSET_KINDS },
    send_fail: { chain_id: CHAIN_IDS, reason: FAILURE_REASONS },
    receive_open: { chain_id: CHAIN_IDS },
} as const satisfies Record<string, Record<string, PropertySpec>>

export type AnalyticsEvent = keyof typeof EVENTS

type Hyphenated<T extends string> = T extends `${infer Head}_${infer Tail}`
    ? `${Head}-${Hyphenated<Tail>}`
    : T

type PropertyValue<Spec extends PropertySpec> = Spec extends 'boolean'
    ? boolean
    : Spec extends 'seconds'
      ? number
      : Spec extends readonly (infer Value extends string)[]
        ? Value | Hyphenated<Value>
        : never

/**
 * A property must always be named; null or undefined says it is not known, and
 * it is then left out.
 */
export type EventProperties<Event extends AnalyticsEvent> = {
    [
        Key in keyof (typeof EVENTS)[Event]
    ]: (typeof EVENTS)[Event][Key] extends PropertySpec
        ? Maybe<PropertyValue<(typeof EVENTS)[Event][Key]>>
        : never
}

export type EventValue<
    Event extends AnalyticsEvent,
    Key extends keyof EventProperties<Event>,
> = NonNullable<EventProperties<Event>[Key]>
