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

export const RemoteConfigKeys = {
    fee_warning_standard_fee: 'fee_warning_standard_fee',
    fee_warning_usd_threshold: 'fee_warning_usd_threshold',
    staking_projects_i18n: 'staking_projects_i18n',
    swap_price_impact_low_threshold: 'swap_price_impact_low_threshold',
    swap_price_impact_high_threshold: 'swap_price_impact_high_threshold',
    enable_motion_lock: 'enable_motion_lock',
    enable_duress_pin: 'enable_duress_pin',
    enable_cloud_backup: 'enable_cloud_backup',
    enable_backup_credentials_cloud_storage:
        'enable_backup_credentials_cloud_storage',
    pera_7_migration: 'pera_7_migration',
    pera_7_legacy_wipe: 'pera_7_legacy_wipe',
    force_platform_age_gate: 'force_platform_age_gate',
    onramp_currency_decimals: 'onramp_currency_decimals',
    enable_pera_card: 'enable_pera_card',
    enable_card_auto_funding: 'enable_card_auto_funding',
    enable_card_push_provisioning: 'enable_card_push_provisioning',
    enable_ssl_pinning_pera_api: 'enable_ssl_pinning_pera_api',
    enable_language_selection: 'enable_language_selection',
    enable_gift_cards: 'enable_gift_cards',
    enable_password_manager: 'enable_password_manager',
    active_locales: 'active_locales',
    terms_version: 'terms_version',
    network_reachability_url: 'network_reachability_url',
    enable_device_registration_v4: 'enable_device_registration_v4',
    enable_listed_address_hard_block: 'enable_listed_address_hard_block',
    account_list_first_read_wait_ms: 'account_list_first_read_wait_ms',
    history_type_filter_scan_pages: 'history_type_filter_scan_pages',
    evm_history_page_budget: 'evm_history_page_budget',
} as const

export type RemoteConfigKey =
    (typeof RemoteConfigKeys)[keyof typeof RemoteConfigKeys]

export type RemoteConfigValue = string | boolean | number

/** Platform-owned keys only; other packages declare theirs through `remoteConfigDefaultsRegistry`. */
export const RemoteConfigDefaults: Readonly<
    Record<RemoteConfigKey, RemoteConfigValue>
> = {
    fee_warning_standard_fee: 0.001,
    fee_warning_usd_threshold: 0.01,
    staking_projects_i18n: '',
    swap_price_impact_low_threshold: 1,
    swap_price_impact_high_threshold: 5,
    enable_motion_lock: false,
    enable_duress_pin: false,
    enable_cloud_backup: false,
    // iCloud and Google Drive as destinations for the backup encryption key.
    // The two degrade differently: a build without GOOGLE_*_CLIENT_ID drops the
    // Drive row before this flag is consulted, while one without
    // IOS_ICLOUD_CONTAINER_ID shows the iCloud row and fails it at write time.
    enable_backup_credentials_cloud_storage: false,
    pera_7_migration: false,
    // Remote kill switch: the Pera 6 store is the only fallback copy of a key
    // the import missed, and deleting it cannot be undone.
    pera_7_legacy_wipe: false,
    force_platform_age_gate: false,
    // JSON map of source-currency symbol -> max fraction digits, extending the
    // built-in onramp defaults. Empty string = no overrides.
    onramp_currency_decimals: '',
    enable_pera_card: false,
    // Off in prod; `readBooleanFlagBuildDefault` keeps it on in dev/staging.
    // Gates the auto-funding UI only; prod is stopped from signing an unpinned
    // program by verifyDelegationProgram, not by this flag.
    enable_card_auto_funding: false,
    // Native Add to Apple/Google Wallet push provisioning. Kill switch only —
    // the OS-level gates (Apple entitlement, Google TapAndPay allowlisting)
    // keep the flow dormant regardless until Pera is accredited, so the flag
    // can stay on in dev/staging via `readBooleanFlagBuildDefault`.
    enable_card_push_provisioning: false,
    // SSL public-key pinning for perawallet.app API hosts. getBooleanValue only
    // trusts genuinely fetched values, so pinning stays OFF until Firebase has
    // delivered an explicit true at least once (fetched values persist across
    // launches) — and flipping the flag off in the console is the remote kill
    // switch: Firebase's own hosts are never pinned, so a broken pin set cannot
    // lock the app out of receiving the disable.
    enable_ssl_pinning_pera_api: false,
    // Dark-launched: the Settings language picker exists but stays hidden
    // until Remote Config explicitly turns it on. Off everywhere — no
    // dev/staging carve-out — because the backend hasn't populated
    // active_locales yet, regardless of which bundles the client ships.
    enable_language_selection: false,
    // CSV of locale tags the backend has finished internationalizing (e.g.
    // "es,de"). Only consulted when enable_language_selection is true —
    // shipping a translation bundle (client-ready) and the backend
    // supporting that language (server-ready) are independent signals, and
    // this is where both have to agree before a locale becomes reachable.
    // Empty until the backend team populates it per locale.
    active_locales: '',
    // Bidali gift-card availability switch. Hidden everywhere — no dev/staging
    // carve-out — until Firebase explicitly enables it, because the provider
    // itself is currently unavailable; testers force it on via the
    // developer-settings flag overrides.
    enable_gift_cards: false,
    // Password manager proof of concept. Off everywhere — no dev/staging
    // carve-out — because logins are keystore-only and unrecoverable if the
    // device is lost; testers force it on via the developer-settings flag
    // overrides. routeCapabilities.passwordManager still keeps it off where
    // there is no OS credential provider to fill into (web).
    enable_password_manager: false,
    // Bump to re-prompt every user for Terms & Conditions acceptance. The app
    // compares this against the last version the user accepted (stored on disk).
    terms_version: '2',
    // Endpoint used to actively probe internet reachability. MUST return HTTP
    // 204 with an empty body (a captive portal answering 200 + HTML is thereby
    // detected as unreachable). Overridable via Remote Config without a
    // redeploy; defaults to Google's generate_204 interim.
    network_reachability_url: 'https://clients3.google.com/generate_204',
    // Registers through the devices API's v4 route, which carries every chain.
    // While off, registration stays on v3, which takes only the accounts of
    // chains a v3 registration carried. Non-production variants default on via
    // `readBooleanFlagBuildDefault`; the production variant, debug bundles
    // included, stays off until Remote Config turns it on.
    enable_device_registration_v4: false,
    // Kill switch for the hard block on a scam-listed address in a dApp request.
    // The lists come from external sources, so turning it off falls back to
    // acknowledge-to-continue when a source wrongly lists a popular contract.
    enable_listed_address_hard_block: true,
    // Milliseconds an account's asset or NFT list waits on a chain's first
    // read before showing what is stored; a later read fills the list in.
    account_list_first_read_wait_ms: 3000,
    // Backend history pages a History type filter reads, across every network,
    // before it asks to search older. Each page costs 5–6 Etherscan calls
    // against a per-device limit of 60 per 10 minutes.
    history_type_filter_scan_pages: 4,
    // EVM history pages the app sends per epoch-aligned 10 minutes, every
    // caller and chain together. Keep it under the backend's per-device limit
    // of Etherscan-bound history requests (60), with room for clock skew.
    evm_history_page_budget: 55,
}

export interface RemoteConfigService {
    // Async on every implementation (both fetch-and-activate against a remote
    // backend), and both platform extensions await it in their `initialize()`.
    // Resolving does not guarantee this launch's fetch has activated: an
    // implementation may stop waiting on a slow refetch once an earlier launch
    // activated values, so reads can serve those until the fetch lands.
    initializeRemoteConfig(): Promise<void>
    getStringValue(key: string, fallback?: string): string
    getBooleanValue(key: string, fallback?: boolean): boolean
    getNumberValue(key: string, fallback?: number): number
    /**
     * Calls `listener` after each fetch that completed, including one
     * that lands after `initializeRemoteConfig` stopped waiting. Returns the
     * unsubscribe.
     */
    addActivationListener(listener: () => void): () => void
}
