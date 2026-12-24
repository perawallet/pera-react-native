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

import { z } from 'zod'
import {
    CHAIN_CAPABILITIES,
    CHAIN_IDS,
    EVM_CHAIN_NETWORKS,
    type ChainId,
    type ChainSetupConfig,
    type EvmChainId,
    type NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import {
    ONE_DAY,
    ONE_HOUR,
    ONE_MINUTE,
    ONE_SECOND,
    TEN_SECONDS,
    THIRTY_SECONDS,
} from './constants'

import { generatedEnv } from './generated-env'
import type { PeraService } from './network-config'

const csv = (value: string): string[] =>
    value
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)

/** The Pera services an EVM scope can list; the rest are Algorand-only. */
export const EVM_PERA_SERVICES = [
    'prices',
    'assets',
    'history',
    'blockFollowing',
    'nfts',
    'contracts',
    'simulations',
    'approvals',
    'tokenSearch',
] as const satisfies readonly PeraService[]

// The build bakes the list as one flat string; a missing or empty list means
// the backend serves nothing for that scope.
const evmPeraServicesSchema = z.preprocess(
    value => (typeof value === 'string' ? csv(value) : value),
    z.array(z.enum(EVM_PERA_SERVICES)),
)

// The build bakes the list as one comma string: the main node, then at most one
// public fallback. Empty means the build ships no endpoint for the network.
const evmRpcUrlsSchema = z.preprocess(
    value => (typeof value === 'string' ? csv(value) : value),
    z.array(z.url()).max(2),
)

export type ScopeConfigKeys<C extends ChainId = ChainId> = {
    rpcUrl: `${C}${string}RpcUrl`
    peraServices: `${C}${string}PeraServices`
    rpcUrlEnv: string
    peraServicesEnv: string
}

type EvmRpcUrlConfigKey = ScopeConfigKeys<EvmChainId>['rpcUrl']
type EvmPeraServicesConfigKey = ScopeConfigKeys<EvmChainId>['peraServices']

const pascalCase = (id: string): string =>
    id
        .split('-')
        .map(part => part.charAt(0).toUpperCase() + part.slice(1))
        .join('')

/**
 * Must follow the naming tools/dev/chain-packages.cjs gives a chain package's
 * per-network fields, which the config generator and the browser allowlist
 * read; generate-config.spec pins both.
 */
export const scopeConfigKeys = <C extends ChainId>(
    chainId: C,
    networkId: NetworkId,
): ScopeConfigKeys<C> => {
    const key = `${chainId}${pascalCase(networkId)}`
    const env = `${chainId}_${networkId}`.toUpperCase().replaceAll('-', '_')
    return {
        rpcUrl: `${key}RpcUrl` as ScopeConfigKeys<C>['rpcUrl'],
        peraServices:
            `${key}PeraServices` as ScopeConfigKeys<C>['peraServices'],
        rpcUrlEnv: `${env}_RPC_URL`,
        peraServicesEnv: `${env}_PERA_SERVICES`,
    }
}

const EVM_CHAIN_IDS = Object.keys(EVM_CHAIN_NETWORKS) as EvmChainId[]

const EVM_SCOPE_CONFIG_KEYS: readonly ScopeConfigKeys<EvmChainId>[] =
    EVM_CHAIN_IDS.flatMap(chainId =>
        EVM_CHAIN_NETWORKS[chainId].networks.map(network =>
            scopeConfigKeys(chainId, network.id),
        ),
    )

// JSON-RPC endpoints: the main node, which may carry its provider's API key in
// its URL, then a public fallback. Empty in builds that
// don't ship the chain; generate-config.sh refuses a build whose CHAINS lists
// a chain without every one of its networks' URLs.
const evmConfigShape = Object.fromEntries(
    EVM_SCOPE_CONFIG_KEYS.flatMap(keys => [
        [keys.rpcUrl, evmRpcUrlsSchema],
        [keys.peraServices, evmPeraServicesSchema],
    ]),
) as Record<EvmRpcUrlConfigKey, typeof evmRpcUrlsSchema> &
    Record<EvmPeraServicesConfigKey, typeof evmPeraServicesSchema>

const chainSetupSchema = z.object({
    enabled: z.array(z.enum(CHAIN_IDS)).min(1),
    capabilities: z.partialRecord(
        z.enum(CHAIN_IDS),
        z.array(z.enum(CHAIN_CAPABILITIES)),
    ),
}) satisfies z.ZodType<ChainSetupConfig>

/**
 * First-party hosts only. Third-party sandboxes legitimately keep a staging
 * host in a production build — `testnetBidaliBaseUrl` pairs testnet with the
 * vendor's sandbox — so the production staging guard below ignores them.
 */
const isFirstPartyUrl = (url: string): boolean => url.includes('perawallet.app')

/**
 * Excludes `discoverBaseUrl` and `integrityCheckOrigin`: getConfig derives
 * both from appEnvironment structurally, so there is nothing to override.
 */
const hasEnvOverride = (field: string): boolean =>
    field in overrideEnvironmentMap

export const configSchema = z
    .object({
        mainnetBackendUrl: z.url(),
        testnetBackendUrl: z.url(),
        mainnetAlgodUrl: z.url(),
        testnetAlgodUrl: z.url(),
        mainnetIndexerUrl: z.url(),
        testnetIndexerUrl: z.url(),
        backendAPIKey: z.string(),
        algodApiKey: z.string(),
        indexerApiKey: z.string(),
        mainnetGenesisHash: z.string(),
        testnetGenesisHash: z.string(),

        mainnetExplorerUrl: z.url(),
        testnetExplorerUrl: z.url(),

        // Networks without a Pera backend. Chain endpoints only — their Pera
        // service traffic has no Pera backend and fails typed (see createPeraClient).
        betanetAlgodUrl: z.url(),
        betanetIndexerUrl: z.url(),
        betanetGenesisHash: z.string(),
        betanetExplorerUrl: z.url(),
        /** Per-network faucet. Empty for MainNet, which has none. */
        mainnetDispenserUrl: z.string(),

        appStoreAppID: z.string(),
        playIntegrityCloudProjectNumber: z.string(),

        // Google's iOS OAuth client id for the Drive credential store. A public
        // identifier; empty means the Drive button reports it isn't set up on
        // iOS. Android authorizes against the client registered for its package
        // and signing key, so it needs none.
        googleIosClientId: z.string(),

        // Firebase Web SDK config (browser extension Remote Config). Not secret —
        // a Firebase web apiKey only identifies the project; access is governed
        // by Firebase Security Rules, not this value. Still build-time-injected
        // (not hardcoded) to keep infra config out of source-tree churn.
        firebaseApiKey: z.string(),
        firebaseAuthDomain: z.string(),
        firebaseDatabaseUrl: z.string(),
        firebaseProjectId: z.string(),
        firebaseStorageBucket: z.string(),
        firebaseMessagingSenderId: z.string(),
        firebaseAppId: z.string(),
        firebaseMeasurementId: z.string(),

        // Firebase Console > Cloud Messaging > Web Push certificates. Public
        // key; Chrome's push service rejects the SDK's built-in default.
        firebaseVapidKey: z.string(),

        // GA4 Measurement Protocol API secret (GA4 Admin > Data Streams > your
        // web stream > Measurement Protocol API secrets) — distinct from
        // firebaseApiKey. Empty until generated; ChromeAnalyticsService no-ops
        // until both this and firebaseMeasurementId are set.
        gaMeasurementApiSecret: z.string(),

        // Sentry DSN for the browser extension's crash/error reporting. Empty
        // until a Sentry project exists; ChromeCrashReportingService no-ops
        // until set.
        sentryDsn: z.string(),

        // The WalletConnect v2 relay rejects clients with no Reown Cloud
        // project id. Empty in open-source builds, where v2 is unavailable;
        // a production build without one fails in tools/dev/generate-config.sh.
        reownProjectId: z.string(),

        ...evmConfigShape,

        notificationRefreshTime: z.number().int(),
        remoteConfigRefreshTime: z.number().int(),

        /** Per-chain ceilings (ms) for node reads and for submitting a transaction. */
        chainRequestTimeouts: z.record(
            z.enum(CHAIN_IDS),
            z.object({
                readMs: z.number().int().positive(),
                submitMs: z.number().int().positive(),
            }),
        ),
        /** Bounded ceiling (ms) for the signing machine's `transporting` state. */
        signingTransportTimeout: z.number().int(),

        reactQueryDefaultGCTime: z.number().int(),
        reactQueryDefaultStaleTime: z.number().int(),
        reactQueryShortLivedGCTime: z.number().int(),
        reactQueryShortLivedStaleTime: z.number().int(),
        reactQueryLongLivedGCTime: z.number().int(),
        reactQueryLongLivedStaleTime: z.number().int(),
        reactQueryPersistenceAge: z.number().int(),

        discoverBaseUrl: z.url(),
        integrityCheckOrigin: z.url(),
        /** XO Swap support inbox for onramp order help (bare address, no `mailto:`). */
        onrampSupportEmail: z.email(),
        /** Baanx support inbox for card transaction reports (bare address, no `mailto:`). */
        cardSupportEmail: z.email(),
        backupBaseUrl: z.url(),
        supportBaseUrl: z.url(),
        termsOfServiceUrl: z.url(),
        privacyPolicyUrl: z.url(),
        peraDemoDappUrl: z.url(),
        dispenserUrl: z.url(),

        sendFundsFaqUrl: z.url(),
        assetInboxSupportUrl: z.url(),
        swapSupportUrl: z.url(),
        multisigSupportUrl: z.url(),
        algorandDefiUrl: z.url(),
        asaVerificationUrl: z.url(),
        accountTypeSupportUrl: z.url(),
        quantumAccountSupportUrl: z.url(),
        ledgerAccountSupportUrl: z.url(),
        recoveryPassphraseSupportUrl: z.url(),
        watchAccountSupportUrl: z.url(),
        rekeyToStandardSupportUrl: z.url(),
        rekeyToSharedSupportUrl: z.url(),
        rekeyToLedgerSupportUrl: z.url(),
        undoRekeySupportUrl: z.url(),
        peraCardLearnMoreUrl: z.url(),

        debugEnabled: z.boolean(),
        webIntegrityMintEnabled: z.boolean(),
        webIntegrityBearerEnabled: z.boolean(),
        webIntegrityEnrolEnabled: z.boolean(),
        profilingEnabled: z.boolean(),
        pollingEnabled: z.boolean(),

        // Escape hatch for e2e automation, whose tooling can't drive a
        // FLAG_SECURE surface. Build env only, never a runtime signal, and
        // defaults false so capture protection can't be weakened post-release.
        disableScreenCapturePrevention: z.boolean().default(false),

        mainnetBidaliApiKey: z.string(),
        testnetBidaliApiKey: z.string(),
        mainnetBidaliBaseUrl: z.url(),
        testnetBidaliBaseUrl: z.url(),

        // Baanx card integration. Per-environment base URL + PUBLIC client key
        // (x-client-key). The Baanx x-secret-key is server-only and MUST NEVER be
        // added here — secret-key calls are proxied through Pera's backend.
        mainnetBaanxBaseUrl: z.url(),
        testnetBaanxBaseUrl: z.url(),
        mainnetBaanxClientKey: z.string(),
        testnetBaanxClientKey: z.string(),
        // Baanx tenant id sent in the consent payload (POST /v2/consent/onboarding).
        mainnetBaanxTenantId: z.string(),
        testnetBaanxTenantId: z.string(),

        // On-chain ids the AutoDraw LogicSig template is rendered against.
        // `z.string()` not `z.url()`/numeric, so the empty defaults validate
        // before values arrive.
        mainnetCardW3CardAppId: z.string(),
        testnetCardW3CardAppId: z.string(),
        mainnetCardKillswitchAppId: z.string(),
        testnetCardKillswitchAppId: z.string(),
        // Lowercase hex SHA-256 of the compiled AutoDraw program, pinned per
        // network beside the app ids it is derived from. Build-time only —
        // never remote config.
        mainnetCardAutoDrawProgramHash: z.string(),
        testnetCardAutoDrawProgramHash: z.string(),
        // Lowercase hex SHA-256 of the AutoDraw TEAL template's UTF-8 bytes. One
        // value for every network: the template is hashed before app ids are
        // rendered in. Build-time only, never remote config.
        cardAutoDrawTemplateHash: z.string(),
        mainnetCardUsdcAssetId: z.string(),
        testnetCardUsdcAssetId: z.string(),

        chains: chainSetupSchema,

        /** The chain the wallet's currency and totals are read on; `chains.enabled` must include it. */
        homeChainId: z.enum(CHAIN_IDS),

        arc59: z.object({
            testnet: z.object({
                appId: z.bigint(),
                appAddress: z.string(),
            }),
            mainnet: z.object({
                appId: z.bigint(),
                appAddress: z.string(),
            }),
        }),

        /**
         * Deliberately NOT every Algorand network id: `custom` has no baked chain
         * config, so no build-time value could make it valid — and defaulting to
         * it would leave every endpoint `''` on first launch.
         */
        defaultNetwork: z
            .enum(['mainnet', 'testnet', 'betanet'])
            .default('mainnet'),

        /** Build channel. Sourced from APP_ENV; defaults to development when unset. */
        appEnvironment: z
            .enum(['development', 'staging', 'production'])
            .default('development'),

        /**
         * Baked from BITRISE_GIT_TAG so QA can see the exact prerelease. Empty
         * for local builds, where the display falls back to the store version.
         */
        releaseTag: z.string().default(''),

        /**
         * Baked from BITRISE_BUILD_NUMBER, empty locally. Feeds the user-agent so
         * backend/Cloudflare rules can key off it as they do on mobile.
         */
        appBuildNumber: z.string().default(''),
    })
    .check(ctx => {
        // Committed defaults point first-party URLs at staging, safe for
        // open-source builds; production overrides them via env. This is the last
        // line of defence behind generate-config.sh, matched by VALUE rather than
        // a hand-kept field list so a future staging default can't slip past.
        if (ctx.value.appEnvironment !== 'production') return
        for (const [field, value] of Object.entries(ctx.value)) {
            if (typeof value !== 'string') continue
            if (!value.includes('staging') || !isFirstPartyUrl(value)) continue
            if (!hasEnvOverride(field)) continue
            ctx.issues.push({
                code: 'custom',
                message: `${field} points at staging in a production build — set ${overrideEnvironmentMap[field as keyof Config]}`,
                path: [field],
                input: value,
            })
        }
    })
    .check(ctx => {
        const { homeChainId, chains } = ctx.value
        if (chains.enabled.includes(homeChainId)) return
        ctx.issues.push({
            code: 'custom',
            message: `homeChainId is "${homeChainId}", which CHAINS does not list`,
            path: ['homeChainId'],
            input: homeChainId,
        })
    })

// zod drops the generated EVM fields from its inferred type: their keys are
// template patterns, which only a mapped type keeps.
type EvmScopeConfigFields = {
    [Field in EvmRpcUrlConfigKey]: string[]
} & {
    [Field in EvmPeraServicesConfigKey]: (typeof EVM_PERA_SERVICES)[number][]
}

export type Config = z.infer<typeof configSchema> & EvmScopeConfigFields

type ListField = EvmPeraServicesConfigKey | EvmRpcUrlConfigKey

// generate-config.sh bakes the list fields as flat strings the schema splits.
type ConfigOverrides = Partial<
    Omit<Config, 'discoverBaseUrl' | 'integrityCheckOrigin' | ListField> & {
        [Field in ListField]: Config[Field] | string
    }
>

const discoverBaseUrlByEnvironment: Record<Config['appEnvironment'], string> = {
    development: 'https://discover-mobile-staging.perawallet.app/',
    staging: 'https://discover-mobile-staging.perawallet.app/',
    production: 'https://discover-mobile.perawallet.app/',
}

// The backend of each environment only accepts solves from its own check page.
const integrityCheckOriginByEnvironment: Record<
    Config['appEnvironment'],
    string
> = {
    development: 'https://integrity-staging.perawallet.app',
    staging: 'https://integrity-staging.perawallet.app',
    production: 'https://integrity.perawallet.app',
}

/**
 * Production configuration with safe defaults for open source builds.
 */
const productionConfig: Omit<
    Config,
    'discoverBaseUrl' | 'integrityCheckOrigin'
> = {
    mainnetAlgodUrl: 'https://mainnet-api.algonode.cloud',
    testnetAlgodUrl: 'https://testnet-api.algonode.cloud',
    mainnetIndexerUrl: 'https://mainnet-idx.algonode.cloud',
    testnetIndexerUrl: 'https://testnet-idx.algonode.cloud',
    mainnetGenesisHash: 'wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=',
    testnetGenesisHash: 'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
    mainnetBackendUrl: 'https://mainnet.staging.api.perawallet.app',
    testnetBackendUrl: 'https://testnet.staging.api.perawallet.app',
    // Injected at build time from the BACKEND_API_KEY env var via
    // tools/dev/generate-config.sh (bitrise secrets in CI, .env locally). Empty
    // here so no key literal ships in the open-source source tree.
    backendAPIKey: '',
    algodApiKey: '',
    indexerApiKey: '',

    appStoreAppID: '',
    playIntegrityCloudProjectNumber: '',

    googleIosClientId: '',

    // Defaults to a distinct non-sensitive Firebase project, safe to ship in
    // source; the real one is injected at build time via FIREBASE_* env. A web
    // apiKey only identifies a project and isn't a secret, but keeping it
    // overridable lets official builds repoint without a source change.
    firebaseApiKey: 'AIzaSyA49zDfujF8SCdxQrfC38bM2TdzSFPtIJA',
    firebaseAuthDomain: 'pera-wallet-public.firebaseapp.com',
    // This project has no Realtime Database provisioned; Remote Config
    // doesn't need one. Left empty — override via FIREBASE_DATABASE_URL only
    // if a future project requires it.
    firebaseDatabaseUrl: '',
    firebaseProjectId: 'pera-wallet-public',
    firebaseStorageBucket: 'pera-wallet-public.firebasestorage.app',
    firebaseMessagingSenderId: '537717066676',
    firebaseAppId: '1:537717066676:web:6bb1d3cbae6b949172c0e1',

    // Analytics identifiers — never bake a default. Injected only for
    // staging/production via FIREBASE_MEASUREMENT_ID + GA_MEASUREMENT_API_SECRET.
    // ChromeAnalyticsService no-ops while either is empty, so open-source and
    // local builds send no analytics.
    firebaseMeasurementId: '',
    gaMeasurementApiSecret: '',
    firebaseVapidKey: '',
    sentryDsn: '',
    reownProjectId: '',
    ...(Object.fromEntries(
        EVM_SCOPE_CONFIG_KEYS.flatMap(keys => [
            [keys.rpcUrl, []],
            [keys.peraServices, []],
        ]),
    ) as Record<EvmRpcUrlConfigKey, string[]> &
        Record<EvmPeraServicesConfigKey, (typeof EVM_PERA_SERVICES)[number][]>),

    mainnetExplorerUrl: 'https://explorer.perawallet.app',
    testnetExplorerUrl: 'https://testnet.explorer.perawallet.app',
    betanetAlgodUrl: 'https://betanet-api.algonode.cloud',
    betanetIndexerUrl: 'https://betanet-idx.algonode.cloud',
    betanetGenesisHash: 'mFgazF+2uRS1tMiL9dsj01hJGySEmPN28B/TjjvpVW0=',
    betanetExplorerUrl: 'https://lora.algokit.io/betanet',
    mainnetDispenserUrl: '',
    onrampSupportEmail: 'support@xoswap.com',
    cardSupportEmail: 'support@baanx.com',
    backupBaseUrl: 'https://staging.backup.perawallet.app/',
    supportBaseUrl: 'https://support.perawallet.app/',
    termsOfServiceUrl: 'https://perawallet.app/terms-and-services/',
    privacyPolicyUrl: 'https://perawallet.app/privacy-policy/',
    peraDemoDappUrl: 'https://perawallet.github.io/pera-demo-dapp/',
    sendFundsFaqUrl:
        'https://support.perawallet.app/en/category/transactions-1tq8s9h/',
    assetInboxSupportUrl:
        'https://support.perawallet.app/en/article/transacting-with-asset-inbox-1fbh60y/',
    swapSupportUrl:
        'https://support.perawallet.app/en/article/pera-swap-swapping-with-pera-1ep84ky/',
    multisigSupportUrl:
        'https://support.perawallet.app/en/article/introduction-to-joint-accounts-1j0dt2g/',
    dispenserUrl: 'https://lora.algokit.io/testnet/fund/',
    algorandDefiUrl: 'https://algorand.co/ecosystem/overview#defioverview',
    asaVerificationUrl: 'https://explorer.perawallet.app/asa-verification/',
    accountTypeSupportUrl:
        'https://support.perawallet.app/en/article/create-a-new-algorand-account-on-pera-wallet-1ehbj11/',
    quantumAccountSupportUrl:
        'https://support.perawallet.app/en/article/create-or-upgrade-to-a-quantum-account-on-pera-wallet-19d53rn/',
    ledgerAccountSupportUrl:
        'https://support.perawallet.app/en/article/how-to-rekey-an-algorand-account-with-pera-mobile-13ykjxs/',
    recoveryPassphraseSupportUrl:
        'https://support.perawallet.app/en/article/recover-or-import-an-algorand-account-with-recovery-passphrase-11gdh1y/',
    watchAccountSupportUrl: 'https://perawallet.app/support/watch-accounts/',
    rekeyToStandardSupportUrl:
        'https://support.perawallet.app/en/article/how-to-rekey-an-algorand-account-with-pera-mobile-13ykjxs/',
    rekeyToSharedSupportUrl:
        'https://support.perawallet.app/en/article/how-to-rekey-an-algorand-account-with-pera-mobile-13ykjxs/',
    rekeyToLedgerSupportUrl:
        'https://support.perawallet.app/en/article/how-to-rekey-an-algorand-account-with-pera-mobile-13ykjxs/',
    undoRekeySupportUrl:
        'https://support.perawallet.app/en/article/how-to-rekey-an-algorand-account-with-pera-mobile-13ykjxs/',
    // TODO(card): replace with the final Pera Card learn-more URL
    peraCardLearnMoreUrl: 'https://perawallet.app/pera-card/',

    notificationRefreshTime: THIRTY_SECONDS,
    remoteConfigRefreshTime: ONE_HOUR,
    chainRequestTimeouts: {
        algorand: { readMs: TEN_SECONDS, submitMs: THIRTY_SECONDS },
        // One request carries a JSON-RPC batch of up to 100 calls, so reads get
        // more room than a single algod GET.
        ...(Object.fromEntries(
            EVM_CHAIN_IDS.map(chainId => [
                chainId,
                { readMs: 15 * ONE_SECOND, submitMs: THIRTY_SECONDS },
            ]),
        ) as Record<EvmChainId, { readMs: number; submitMs: number }>),
    },
    // Leaves room for the largest submitMs plus submitAndAutoRefresh's landing checks, but not for
    // their worst case (about 212 s with every read near its limit). If it fires first, the outcome
    // is reported as unknown, even for a transaction that landed.
    signingTransportTimeout: 2 * ONE_MINUTE,
    reactQueryDefaultGCTime: ONE_HOUR,
    reactQueryDefaultStaleTime: ONE_MINUTE,
    reactQueryShortLivedGCTime: 60 * ONE_DAY,
    reactQueryShortLivedStaleTime: 30 * ONE_SECOND,
    // Capped under setTimeout's 32-bit signed int limit (~24.8 days). Going
    // higher causes Node's setTimeout to clamp the value to 1ms, which would
    // make React Query GC immediately.
    reactQueryLongLivedGCTime: 21 * ONE_DAY,
    reactQueryLongLivedStaleTime: 7 * ONE_DAY,
    reactQueryPersistenceAge: 60 * ONE_DAY,

    debugEnabled: false,
    // Web app-integrity rollout: every flag defaults off so a build is
    // unaffected until an env var opts in. See docs/BROWSER_ARCHITECTURE.md,
    // section 3.4.
    webIntegrityMintEnabled: false,
    webIntegrityBearerEnabled: false,
    webIntegrityEnrolEnabled: false,
    profilingEnabled: false,
    pollingEnabled: true,
    disableScreenCapturePrevention: false,

    mainnetBidaliApiKey: '',
    testnetBidaliApiKey: '',
    mainnetBidaliBaseUrl: 'https://commerce.bidali.com/dapp',
    testnetBidaliBaseUrl: 'https://commerce.staging.bidali.com/dapp',

    mainnetBaanxBaseUrl: 'https://api.baanx.com',
    testnetBaanxBaseUrl: 'https://dev.api.baanx.com',
    // PUBLIC client keys (x-client-key) are injected at build time from env
    // vars (bitrise secrets in CI, .env locally) via tools/dev/generate-config.sh.
    mainnetBaanxClientKey: '',
    testnetBaanxClientKey: '',
    mainnetBaanxTenantId: '',
    testnetBaanxTenantId: 'perawallet',

    // Card chain ids, injected at build time from env. Empty defaults fail
    // closed: AutoDraw refuses to compile until every id is present. USDC ids
    // default to the public network assets.
    mainnetCardW3CardAppId: '',
    testnetCardW3CardAppId: '',
    mainnetCardKillswitchAppId: '',
    testnetCardKillswitchAppId: '',
    // Empty until the program is pinned per network; an empty pin fails closed.
    mainnetCardAutoDrawProgramHash: '',
    testnetCardAutoDrawProgramHash: '',
    cardAutoDrawTemplateHash: '',
    mainnetCardUsdcAssetId: '31566704',
    testnetCardUsdcAssetId: '10458941',

    chains: { enabled: ['algorand'], capabilities: {} },
    homeChainId: 'algorand',

    arc59: {
        testnet: {
            appId: 643_020_148n,
            appAddress:
                'YIIC6GF4DUJYZTYTZ5UEOAXONUUKZRDFOTV4EKSGD5E7BYE6EE3IVPYEDQ',
        },
        mainnet: {
            appId: 2_449_590_623n,
            appAddress:
                'EZRVNZFJGOUZC67FUMEC7ZMVP232TPICFTQCVZ6EQEIRRT3TIHSKZULRNI',
        },
    },

    defaultNetwork: 'mainnet',
    appEnvironment: 'development',
    releaseTag: '',
    appBuildNumber: '',
}

// A map of which environment variable (if any) to read config overrides from
export const overrideEnvironmentMap: Partial<Record<keyof Config, string>> = {
    mainnetAlgodUrl: 'MAINNET_ALGOD_URL',
    testnetAlgodUrl: 'TESTNET_ALGOD_URL',
    mainnetIndexerUrl: 'MAINNET_INDEXER_URL',
    testnetIndexerUrl: 'TESTNET_INDEXER_URL',
    mainnetGenesisHash: 'MAINNET_GENESIS_HASH',
    testnetGenesisHash: 'TESTNET_GENESIS_HASH',
    mainnetBackendUrl: 'MAINNET_BACKEND_URL',
    testnetBackendUrl: 'TESTNET_BACKEND_URL',

    backendAPIKey: 'BACKEND_API_KEY',
    algodApiKey: 'ALGOD_API_KEY',
    indexerApiKey: 'INDEXER_API_KEY',

    signingTransportTimeout: 'SIGNING_TRANSPORT_TIMEOUT',

    appStoreAppID: 'APP_STORE_APPLE_ID',
    playIntegrityCloudProjectNumber: 'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER',

    googleIosClientId: 'GOOGLE_IOS_CLIENT_ID',

    firebaseApiKey: 'FIREBASE_API_KEY',
    firebaseAuthDomain: 'FIREBASE_AUTH_DOMAIN',
    firebaseDatabaseUrl: 'FIREBASE_DATABASE_URL',
    firebaseProjectId: 'FIREBASE_PROJECT_ID',
    firebaseStorageBucket: 'FIREBASE_STORAGE_BUCKET',
    firebaseMessagingSenderId: 'FIREBASE_MESSAGING_SENDER_ID',
    firebaseAppId: 'FIREBASE_APP_ID',
    firebaseMeasurementId: 'FIREBASE_MEASUREMENT_ID',
    firebaseVapidKey: 'FIREBASE_VAPID_KEY',

    gaMeasurementApiSecret: 'GA_MEASUREMENT_API_SECRET',
    sentryDsn: 'SENTRY_DSN',
    reownProjectId: 'REOWN_PROJECT_ID',
    ...Object.fromEntries(
        EVM_SCOPE_CONFIG_KEYS.flatMap(keys => [
            [keys.rpcUrl, keys.rpcUrlEnv],
            [keys.peraServices, keys.peraServicesEnv],
        ]),
    ),

    mainnetExplorerUrl: 'MAINNET_EXPLORER_URL',
    testnetExplorerUrl: 'TESTNET_EXPLORER_URL',
    betanetAlgodUrl: 'BETANET_ALGOD_URL',
    betanetIndexerUrl: 'BETANET_INDEXER_URL',
    betanetGenesisHash: 'BETANET_GENESIS_HASH',
    betanetExplorerUrl: 'BETANET_EXPLORER_URL',
    mainnetDispenserUrl: 'MAINNET_DISPENSER_URL',
    onrampSupportEmail: 'ONRAMP_SUPPORT_EMAIL',
    cardSupportEmail: 'CARD_SUPPORT_EMAIL',
    backupBaseUrl: 'BACKUP_BASE_URL',
    supportBaseUrl: 'SUPPORT_BASE_URL',
    termsOfServiceUrl: 'TERMS_OF_SERVICE_URL',
    privacyPolicyUrl: 'PRIVACY_POLICY_URL',
    peraDemoDappUrl: 'PERA_DEMO_DAPP_URL',
    sendFundsFaqUrl: 'SEND_FUNDS_FAQ_URL',
    assetInboxSupportUrl: 'ASSET_INBOX_SUPPORT_URL',
    swapSupportUrl: 'SWAP_SUPPORT_URL',
    multisigSupportUrl: 'MULTISIG_SUPPORT_URL',
    algorandDefiUrl: 'ALGORAND_DEFI_URL',
    asaVerificationUrl: 'ASA_VERIFICATION_URL',
    accountTypeSupportUrl: 'ACCOUNT_TYPE_SUPPORT_URL',
    quantumAccountSupportUrl: 'QUANTUM_ACCOUNT_SUPPORT_URL',
    ledgerAccountSupportUrl: 'LEDGER_ACCOUNT_SUPPORT_URL',
    recoveryPassphraseSupportUrl: 'RECOVERY_PASSPHRASE_SUPPORT_URL',
    watchAccountSupportUrl: 'WATCH_ACCOUNT_SUPPORT_URL',
    rekeyToStandardSupportUrl: 'REKEY_TO_STANDARD_SUPPORT_URL',
    rekeyToSharedSupportUrl: 'REKEY_TO_SHARED_SUPPORT_URL',
    rekeyToLedgerSupportUrl: 'REKEY_TO_LEDGER_SUPPORT_URL',
    undoRekeySupportUrl: 'UNDO_REKEY_SUPPORT_URL',
    peraCardLearnMoreUrl: 'PERA_CARD_LEARN_MORE_URL',
    dispenserUrl: 'DISPENSER_URL',

    debugEnabled: 'DEBUG_ENABLED',
    webIntegrityMintEnabled: 'WEB_INTEGRITY_MINT_ENABLED',
    webIntegrityBearerEnabled: 'WEB_INTEGRITY_BEARER_ENABLED',
    webIntegrityEnrolEnabled: 'WEB_INTEGRITY_ENROL_ENABLED',
    profilingEnabled: 'PROFILING_ENABLED',
    pollingEnabled: 'POLLING_ENABLED',
    disableScreenCapturePrevention: 'DISABLE_SCREEN_CAPTURE_PREVENTION',

    mainnetBidaliApiKey: 'MAINNET_BIDALI_API_KEY',
    testnetBidaliApiKey: 'TESTNET_BIDALI_API_KEY',
    mainnetBidaliBaseUrl: 'MAINNET_BIDALI_BASE_URL',
    testnetBidaliBaseUrl: 'BIDALI_BASE_URL',

    mainnetBaanxBaseUrl: 'MAINNET_BAANX_BASE_URL',
    testnetBaanxBaseUrl: 'TESTNET_BAANX_BASE_URL',
    mainnetBaanxClientKey: 'MAINNET_BAANX_CLIENT_KEY',
    testnetBaanxClientKey: 'TESTNET_BAANX_CLIENT_KEY',
    mainnetBaanxTenantId: 'MAINNET_BAANX_TENANT_ID',
    testnetBaanxTenantId: 'TESTNET_BAANX_TENANT_ID',

    mainnetCardW3CardAppId: 'MAINNET_CARD_W3CARD_APP_ID',
    testnetCardW3CardAppId: 'TESTNET_CARD_W3CARD_APP_ID',
    mainnetCardKillswitchAppId: 'MAINNET_CARD_KILLSWITCH_APP_ID',
    testnetCardKillswitchAppId: 'TESTNET_CARD_KILLSWITCH_APP_ID',
    mainnetCardAutoDrawProgramHash: 'MAINNET_CARD_AUTODRAW_PROGRAM_HASH',
    testnetCardAutoDrawProgramHash: 'TESTNET_CARD_AUTODRAW_PROGRAM_HASH',
    cardAutoDrawTemplateHash: 'CARD_AUTODRAW_TEMPLATE_HASH',
    mainnetCardUsdcAssetId: 'MAINNET_CARD_USDC_ASSET_ID',
    testnetCardUsdcAssetId: 'TESTNET_CARD_USDC_ASSET_ID',

    defaultNetwork: 'DEFAULT_NETWORK',
    appEnvironment: 'APP_ENV',
    releaseTag: 'BITRISE_GIT_TAG',
    appBuildNumber: 'BITRISE_BUILD_NUMBER',
}

type ChainCapabilitiesEnvKey = `chain${Capitalize<ChainId>}Capabilities`

/** Comma lists from `CHAINS` and `CHAIN_<ID>_CAPABILITIES`, which generate-config.sh can only emit flat. */
type ChainEnv = { chainIds?: string } & Partial<
    Record<ChainCapabilitiesEnvKey, string>
>

const chainCapabilitiesEnvKey = (chainId: ChainId): ChainCapabilitiesEnvKey =>
    `chain${chainId.charAt(0).toUpperCase()}${chainId.slice(1)}Capabilities` as ChainCapabilitiesEnvKey

// Left unvalidated here: configSchema.parse rejects an unknown chain id or
// capability, so a typo fails at import rather than shipping.
const chainsFromEnv = (
    env: ChainEnv,
    fallback: Config['chains'],
): Config['chains'] => ({
    enabled: (env.chainIds ? csv(env.chainIds) : fallback.enabled) as ChainId[],
    capabilities: {
        ...fallback.capabilities,
        ...Object.fromEntries(
            CHAIN_IDS.flatMap(chainId => {
                const listed = env[chainCapabilitiesEnvKey(chainId)]
                return listed === undefined ? [] : [[chainId, csv(listed)]]
            }),
        ),
    },
})

const withoutChainEnv = (
    overrides: ConfigOverrides & ChainEnv,
): ConfigOverrides => {
    const rest: Record<string, unknown> = { ...overrides }
    delete rest.chainIds
    for (const chainId of CHAIN_IDS) {
        delete rest[chainCapabilitiesEnvKey(chainId)]
    }
    return rest as ConfigOverrides
}

/** Merges the safe production defaults with the generated env configuration. */
export function getConfig(
    overrides: ConfigOverrides & ChainEnv = generatedEnv,
): Config {
    const mergedConfig = {
        ...productionConfig,
        ...withoutChainEnv(overrides),
    }
    mergedConfig.chains = chainsFromEnv(overrides, mergedConfig.chains)

    return configSchema.parse({
        ...mergedConfig,
        discoverBaseUrl:
            discoverBaseUrlByEnvironment[mergedConfig.appEnvironment],
        integrityCheckOrigin:
            integrityCheckOriginByEnvironment[mergedConfig.appEnvironment],
    })
}

export const config = getConfig()
Object.freeze(config)
