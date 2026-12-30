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

import { vi } from 'vitest'
import { create } from 'zustand'
import type { Decimal } from 'decimal.js'
import {
    i18nKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'

// Mock @perawallet/wallet-core-projects
vi.mock('@perawallet/wallet-core-projects', async () => ({
    useProjectByUrlQuery: vi.fn(() => ({
        data: null,
        isLoading: false,
        isError: false,
        error: null,
    })),
    useApplicationQuery: vi.fn(() => ({
        data: null,
        isLoading: false,
        isError: false,
        error: null,
    })),
    projectQueryKeys: (
        await vi.importActual<
            typeof import('@packages/projects/src/hooks/querykeys')
        >('@packages/projects/src/hooks/querykeys')
    ).projectQueryKeys,
    useDiscoverProjectsQuery: vi.fn(() => ({
        data: undefined,
        isLoading: false,
        isError: false,
        refetch: vi.fn(async () => undefined),
    })),
}))

vi.mock('@perawallet/wallet-core-discover', () => ({
    useDiscoverNewsQuery: vi.fn(() => ({
        data: undefined,
        isLoading: false,
        isError: false,
        refetch: vi.fn(async () => undefined),
    })),
    useDiscoverNewsDetailQuery: vi.fn(() => ({
        data: undefined,
        isLoading: false,
        isError: false,
        isFetching: false,
        refetch: vi.fn(async () => undefined),
    })),
}))

// The real check reads SQLite and loads megabytes of bundled lists; specs that
// exercise it unmock this.
vi.mock('@perawallet/wallet-core-site-safety', async () => ({
    // Pure leaves the app needs for real, loaded by path like the others here.
    ...(await vi.importActual<
        typeof import('@packages/site-safety/src/verdict')
    >('@packages/site-safety/src/verdict')),
    isSiteOfDapp: (
        await vi.importActual<
            typeof import('@packages/site-safety/src/wellKnownDapps')
        >('@packages/site-safety/src/wellKnownDapps')
    ).isSiteOfDapp,
    toSiteHost: (
        await vi.importActual<typeof import('@packages/site-safety/src/host')>(
            '@packages/site-safety/src/host',
        )
    ).toSiteHost,
    useSiteSafetyQuery: vi.fn(() => ({
        verdict: { kind: 'clear' },
        isChecking: false,
    })),
    assessSiteSafety: vi.fn(async () => ({ kind: 'clear' })),
    useListedAddressesQuery: vi.fn(() => ({
        isListed: () => false,
        isChecking: false,
    })),
    startPhishingListRefresh: vi.fn(() => () => {}),
    PHISHING_LIST_STORE_NAME: 'site-safety-phishing-lists-store',
    usePhishingListStore: { persist: { rehydrate: vi.fn() } },
}))

vi.mock('@perawallet/wallet-core-walletconnect', async () => {
    // The deep-link parser is a pure leaf the app needs for real. Loaded by path:
    // the package barrel registers stores at module-eval, which every spec's
    // minimal shared mock would then have to satisfy.
    const {
        isWalletConnectFocusHint,
        isWalletConnectScheme,
        parseWalletConnectUri,
    } = await vi.importActual<
        typeof import('@packages/walletconnect/src/shared/deeplink')
    >('@packages/walletconnect/src/shared/deeplink')
    const { MAX_PEER_DESCRIPTION_LENGTH } = await vi.importActual<
        typeof import('@packages/walletconnect/src/shared/peer')
    >('@packages/walletconnect/src/shared/peer')
    return {
        MAX_PEER_DESCRIPTION_LENGTH,
        isWalletConnectFocusHint,
        isWalletConnectScheme,
        parseWalletConnectUri,
        AlgorandWalletConnectChainId: {
            MainNet: 'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k',
            TestNet: 'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe',
        },
        AlgorandPermission: {
            TX_PERMISSION: 'algo_signTxn',
            DATA_PERMISSION: 'algo_signData',
        },
    }
})

vi.mock('@perawallet/wallet-core-swaps', async () => {
    // Pure quote helpers stay real, by path: the barrel pulls in stores.
    const { formatSwapRate, swapRate, quoteForAssetOut, quoteOutUsdPrice } =
        await vi.importActual<
            typeof import('@packages/swaps/src/utils/swapQuoteHelpers')
        >('@packages/swaps/src/utils/swapQuoteHelpers')
    const { peraAssetFromSwapAsset, swapAssetTierOf, withSwapAssetLogo } =
        await vi.importActual<
            typeof import('@packages/swaps/src/utils/swapAssetMetadata')
        >('@packages/swaps/src/utils/swapAssetMetadata')
    const {
        swapFeeOf,
        swapNetworkFeeUsd,
        swapNetworkFeeSharePercent,
        HIGH_NETWORK_FEE_SHARE_PERCENT,
    } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/swapFees')
    >('@packages/swaps/src/utils/swapFees')
    const { isSwapOrderSettled } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/swapOrderSettlement')
    >('@packages/swaps/src/utils/swapOrderSettlement')
    const { swapQuoteFailureOf, isSwapQuoteGoneError } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/routerErrors')
    >('@packages/swaps/src/utils/routerErrors')
    const { resolveRouterErrorBody } = await vi.importActual<
        typeof import('@packages/swaps/src/api/router-error')
    >('@packages/swaps/src/api/router-error')
    const { canSwapCrossChain, swapPayoutAddressOn } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/crossChainEligibility')
    >('@packages/swaps/src/utils/crossChainEligibility')
    // Chain adapters subclass it at load, so it must exist before any spec runs.
    const { SwapDestinationChainError, SwapQuoteMismatchError } =
        await vi.importActual<typeof import('@packages/swaps/src/errors')>(
            '@packages/swaps/src/errors',
        )
    const { isRouterSlippage } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/swapSlippage')
    >('@packages/swaps/src/utils/swapSlippage')
    const { readSwapPriceImpactThresholds } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/swapPriceImpactThresholds')
    >('@packages/swaps/src/utils/swapPriceImpactThresholds')
    const {
        hasHighPriceImpact,
        priceImpactWarningOf,
        isPriceImpactWarningCovered,
    } = await vi.importActual<
        typeof import('@packages/swaps/src/utils/priceImpact')
    >('@packages/swaps/src/utils/priceImpact')
    const swapsState = { accountId: null, setAccountId: vi.fn() }
    return {
        useSwaps: vi.fn(),
        readSwapPriceImpactThresholds,
        hasHighPriceImpact,
        priceImpactWarningOf,
        isPriceImpactWarningCovered,
        isSwapQuoteOrdered: vi.fn(() => false),
        markSwapQuoteOrdered: vi.fn(),
        isRouterSlippage,
        useSwapAccount: vi.fn(() => null),
        useSwapAccountFollowsSelection: vi.fn(),
        isSwappableAsset: vi.fn(() => true),
        swapQuoteFailureOf,
        isSwapQuoteGoneError,
        resolveRouterErrorBody,
        SwapDestinationChainError,
        SwapQuoteMismatchError,
        formatSwapRate,
        swapRate,
        quoteForAssetOut,
        quoteOutUsdPrice,
        peraAssetFromSwapAsset,
        swapAssetTierOf,
        withSwapAssetLogo,
        swapFeeOf,
        swapNetworkFeeUsd,
        swapNetworkFeeSharePercent,
        HIGH_NETWORK_FEE_SHARE_PERCENT,
        isSwapOrderSettled,
        canSwapCrossChain,
        swapPayoutAddressOn: vi.fn(swapPayoutAddressOn),
        scopeOfSwapAsset: ({
            chainId,
            networkId,
        }: {
            chainId: string
            networkId: string
        }) => ({ chainId, networkId }),
        useSwapHistoryInvalidator: vi.fn(() => ({ invalidate: vi.fn() })),
        // An account on Algorand swaps there, as it does at the build defaults.
        useSwapScope: vi.fn(
            (account: { chains?: { algorand?: unknown } } | null) =>
                account?.chains?.algorand
                    ? { chainId: 'algorand', networkId: 'mainnet' }
                    : null,
        ),
        useSwapSourceScope: vi.fn(
            (account: { chains?: { algorand?: unknown } } | null) =>
                account?.chains?.algorand
                    ? { chainId: 'algorand', networkId: 'mainnet' }
                    : null,
        ),
        useSwapSourceCostQuery: vi.fn(() => ({
            sourceCost: null,
            isLoading: false,
        })),
        useEnsureSwapDestination: vi.fn(() => ({
            ensureReceivable: vi.fn(async () => true),
        })),
        useSwapChainResolver: vi.fn(
            () => (account: { chains?: { algorand?: unknown } }) =>
                account.chains?.algorand ? 'algorand' : undefined,
        ),
        useSwapSigningAccounts: vi.fn(() => []),
        isSwapChain: vi.fn((chainId: string) =>
            ['algorand', 'ethereum'].includes(chainId),
        ),
        // Specs that load the real chain packages register their adapters here.
        swapChainAdapters: { register: vi.fn(), has: vi.fn(() => false) },
        useSwapsStore: vi.fn(
            (selector?: (state: typeof swapsState) => unknown) =>
                selector ? selector(swapsState) : swapsState,
        ),
        useSwapTrackingStore: vi.fn(
            (selector?: (state: { orders: object }) => unknown) =>
                selector ? selector({ orders: {} }) : { orders: {} },
        ),
        useSwapOrderTracker: vi.fn(),
    }
})

vi.mock('@perawallet/wallet-core-background', () => ({
    createSyncStorePorts: vi.fn(() => ({})),
    initializeSyncService: vi.fn(() => ({
        start: vi.fn(),
        stop: vi.fn(),
        isRunning: vi.fn(() => false),
    })),
    getSyncService: vi.fn(() => ({
        start: vi.fn(),
        stop: vi.fn(),
        isRunning: vi.fn(() => false),
    })),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    InvalidMnemonicError: class InvalidMnemonicError extends Error {},
    // Default useKMS stub: provides every shape consumers destructure
    // (seedIdOf, sign helpers, etc.) so tests that don't care about the
    // KMS layer can render without rewiring. Suite-specific tests
    // override via their own vi.mock call.
    useKMS: vi.fn(() => ({
        keys: new Map(),
        seedIdOf: vi.fn(() => undefined),
        deleteKey: vi.fn(async () => {}),
        getKey: vi.fn(() => null),
        getKeyOrThrow: vi.fn(() => {
            throw new Error('Key not found (default mock)')
        }),
        createAlgo25Key: vi.fn(),
        createHDWalletKey: vi.fn(),
        persistHDMasterKey: vi.fn(),
        removeKeyAndChildren: vi.fn(async () => {}),
        keyStore: {},
        withExportedKey: vi.fn(),
        signTransactionsWithKey: vi.fn(async () => []),
        signDataWithKey: vi.fn(async () => []),
        executeWithMnemonic: vi.fn(),
        restoreHDEntropy: vi.fn(async () => {}),
    })),
    useKMSService: vi.fn(() => ({
        commitSecret: vi.fn(async () => {}),
        withSecret: vi.fn(async () => null),
        hasSecret: vi.fn(() => false),
        removeSecret: vi.fn(async () => {}),
    })),
    commitSecret: vi.fn(async () => {}),
    withSecret: vi.fn(async () => null),
    hasSecret: vi.fn(() => false),
    removeSecret: vi.fn(async () => {}),
    generatePasskeyMainKey: vi.fn(),
    uniformIntBelow: (max: number) =>
        max <= 0 ? 0 : Math.floor(Math.random() * max),
    pickDistinctIndexes: (count: number, poolSize: number) => {
        const effective = Math.min(Math.max(count, 0), poolSize)
        const pool = Array.from({ length: poolSize }, (_, i) => i)
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1))
            ;[pool[i], pool[j]] = [pool[j], pool[i]]
        }
        return pool.slice(0, effective)
    },
    zeroBytes: (...buffers: Array<Uint8Array | null | undefined>) => {
        for (const buf of buffers) {
            if (buf) buf.fill(0)
        }
    },
    // ASB key entry needs the BIP-39 wordlist to validate user input. Tests
    // don't exercise the full 2048-word list — a small placeholder is enough
    // to satisfy `new Set(MNEMONIC_WORDLIST)` at import time without dragging
    // the real wordlist into the test bundle.
    MNEMONIC_WORDLIST: ['abandon', 'ability', 'able', 'about'],
    // The real helpers map against the 2048-word list. Tests only need a
    // stable, injective index <-> word pair, so synthesize one rather than
    // pulling the full wordlist in alongside the placeholder above.
    mnemonicIndexToWord: (index: number) => `word-${index}`,
    // Mirrors the real contract: null when a token isn't a wordlist word.
    mnemonicWordsToIndices: (words: string[]) => {
        const indices = new Uint16Array(words.length)
        for (let i = 0; i < words.length; i++) {
            const synthesized = /^word-(\d+)$/.exec(words[i])
            const index = synthesized
                ? Number(synthesized[1])
                : ['abandon', 'ability', 'able', 'about'].indexOf(words[i])
            if (index < 0) return null
            indices[i] = index
        }
        return indices
    },
    // Seed-access origins consumed at import time by the signing pipeline and
    // the backup flow (SIGNING_KEY_DOMAIN, useMnemonicForAddress). kms is fully
    // stubbed here, so both the constant and its consumers read these values —
    // they stay self-consistent without the real module.
    SIGNING_ACCESS_DOMAIN: 'pera.accounts',
    BACKUP_ACCESS_DOMAIN: 'backup-flow',
    SeedScheme: { Bip39: 'bip39', Algo25: 'algo25', Quantum: 'quantum' },
    // Real classes, not stubs: app code branches on `instanceof`, which throws
    // against an undefined export.
    MissingEntropyError: class MissingEntropyError extends Error {
        constructor(seedKeyId?: string) {
            super(`HD seed ${seedKeyId ?? ''} is missing its entropy secret`)
            this.name = 'MissingEntropyError'
        }
    },
    PassphraseMismatchError: class PassphraseMismatchError extends Error {
        constructor() {
            super('The passphrase does not match this wallet')
            this.name = 'PassphraseMismatchError'
        }
    },
}))

// Mock @perawallet/wallet-core-assets
// One instance, as the real adapter returns: consumers compare it by identity.
const nativeAsset = vi.hoisted(() => ({
    assetId: '0',
    name: 'Algo',
    unitName: 'ALGO',
    decimals: 6,
    totalSupply: '10000000000000000',
    creator: { address: '' },
    peraMetadata: {
        isDeleted: false,
        verificationTier: 'verified',
        type: 'algo',
    },
}))

// Distinct per chain, so a spec resolving the wrong chain gets the wrong asset.
const ethereumNativeAsset = vi.hoisted(() => ({
    assetId: 'native',
    name: 'Ether',
    unitName: 'ETH',
    decimals: 18,
    totalSupply: '0',
    creator: { address: '' },
    peraMetadata: { isDeleted: false, verificationTier: 'verified' },
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    // Chain modules register into it at bootstrap; nothing here reads it back.
    assetsChainAdapters: {
        register: vi.fn(),
        get: vi.fn(),
        has: vi.fn(() => false),
        reset: vi.fn(),
    },
    toWholeUnits: (
        value: Decimal | number | bigint,
        asset: { decimals: number },
    ) =>
        new (require('decimal.js').Decimal)(value.toString()).div(
            10 ** asset.decimals,
        ),
    isCollectible: (asset: { peraMetadata?: { type?: string } }) =>
        asset.peraMetadata?.type === 'collectible',
    isUniqueCollectible: (asset: {
        peraMetadata?: { type?: string; isUnique?: boolean }
    }) =>
        asset.peraMetadata?.type === 'collectible' &&
        asset.peraMetadata.isUnique === true,
    KNOWN_ASSET_IDS: {
        USDC: new Map([
            ['algorand/mainnet', '31566704'],
            ['algorand/testnet', '10458941'],
            ['algorand/betanet', null],
        ]),
    },
    // `null`, not `''`, off the Pera-backed lane — mirroring the real
    // getKnownAssetId. An empty string is falsy but not null, so it routes
    // straight PAST every `=== null` guard the consumers now carry instead of
    // exercising it.
    getKnownAssetId: vi.fn((key: string, scope: { networkId: string }) => {
        const ids: Record<string, Record<string, string>> = {
            USDC: { mainnet: '31566704', testnet: '10458941' },
        }
        return ids[key]?.[scope.networkId] ?? null
    }),
    useNativeAsset: (scope?: { chainId: string }) =>
        scope?.chainId === 'ethereum' ? ethereumNativeAsset : nativeAsset,
    formatAssetAmount: (
        amount: Decimal,
        asset: { decimals?: number; unitName?: string },
    ) =>
        `${amount.div(10 ** (asset.decimals ?? 0)).toFixed(2)} ${asset.unitName ?? ''}`.trim(),
    nativeAssetFor: () => nativeAsset,
    findNativeAsset: vi.fn((chainId: string) =>
        chainId === 'algorand'
            ? nativeAsset
            : chainId === 'ethereum'
              ? ethereumNativeAsset
              : undefined,
    ),
    isNativeAssetId: (chainId: string, assetId: string) =>
        assetId ===
        (chainId === 'ethereum' ? ethereumNativeAsset : nativeAsset).assetId,
    useIsNativeAssetId: () => (assetId: string | null | undefined) =>
        assetId === nativeAsset.assetId,
    displayCurrencyToAssetId: (code: string) =>
        code === 'ALGO' ? nativeAsset.assetId : null,
    PeraAssetType: {
        algo: 'algo',
        standard_asset: 'standard_asset',
        dapp_asset: 'dapp_asset',
        collectible: 'collectible',
    },
    PeraAssetVerificationTier: {
        verified: 'verified',
        unverified: 'unverified',
        suspicious: 'suspicious',
    },
    DEFAULT_ASSET_METADATA: {
        isDeleted: false,
        verificationTier: 'unverified',
        isFavorited: false,
        isPriceAlertEnabled: false,
    },
    useAssetPriceHistoryQuery: vi.fn(() => ({ data: [], isPending: false })),
    // The real hook resolves to a Map keyed by asset id, not an array.
    useAssetsQuery: vi.fn(() => ({ data: new Map(), isPending: false })),
    useStoredAssetsAcrossScopesQuery: vi.fn(() => ({
        assets: new Map(),
        unstoredVerdicts: new Map(),
        readIds: new Map(),
    })),
    isSpamAssetText: vi.fn(() => false),
    useAssetPricesQuery: vi.fn(() => ({
        data: new Map(),
        isPending: false,
    })),
    useSingleAssetDetailsQuery: vi.fn(() => ({ data: null, isPending: false })),
    useAssetOnChainSupplyQuery: vi.fn(() => ({ totalSupply: null })),
    // The Ethereum reviewer reads an NFT's stored row to label it.
    getAssetById: vi.fn(async () => null),
    useInvalidateAssetPrices: vi.fn(() => ({ invalidate: vi.fn() })),
    useIsAssetTrackable: vi.fn(() => true),
    useToggleAssetFavoriteMutation: vi.fn(() => ({
        toggleAssetFavorite: vi.fn(),
        isLoading: false,
        isError: false,
        error: null,
        isSuccess: false,
    })),
    useToggleAssetPriceAlertMutation: vi.fn(() => ({
        toggleAssetPriceAlert: vi.fn(),
        isLoading: false,
        isError: false,
        error: null,
        isSuccess: false,
    })),
    useAssetSearchAcrossScopesQuery: vi.fn(() => ({
        results: [],
        resultPages: [],
        isLoading: false,
        isError: false,
        error: null,
        isUnavailable: false,
        unavailableReasons: [],
        isPaused: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        fetchNextPage: vi.fn(),
        isIncomplete: false,
    })),
    // The mocked search never fails, so nothing reaches this.
    isAssetSearchUnavailableError: () => false,
    AssetSortModes: {
        balanceDesc: 'balanceDesc',
        balanceAsc: 'balanceAsc',
        alphabeticalAsc: 'alphabeticalAsc',
        alphabeticalDesc: 'alphabeticalDesc',
    },
    useAssetPreferencesStore: vi.fn((selector: (s: any) => any) =>
        selector({
            assetSortMode: 'balanceDesc',
            hideZeroBalance: false,
            displayNfts: true,
            displayOptedInNfts: true,
            setAssetSortMode: vi.fn(),
            setHideZeroBalance: vi.fn(),
            setDisplayNfts: vi.fn(),
            setDisplayOptedInNfts: vi.fn(),
            resetState: vi.fn(),
        }),
    ),
    useCollectiblePreferencesStore: vi.fn((selector: (s: any) => any) =>
        selector({
            collectibleSortMode: 'newestFirst',
            showOptedIn: false,
            showSuspicious: false,
            showHidden: false,
            setCollectibleSortMode: vi.fn(),
            setShowOptedIn: vi.fn(),
            setShowSuspicious: vi.fn(),
            setShowHidden: vi.fn(),
            resetState: vi.fn(),
        }),
    ),
}))

// Mock @perawallet/wallet-core-settings
vi.mock('@perawallet/wallet-core-settings', () => {
    return {
        useSettings: vi.fn(() => ({
            theme: 'light',
            privacyMode: false,
            confirmationMode: 'slide',
            setPrivacyMode: vi.fn(),
            setTheme: vi.fn(),
            setConfirmationMode: vi.fn(),
        })),
        usePreferences: vi.fn(() => ({
            getPreference: vi.fn(),
            setPreference: vi.fn(),
        })),
        useSettingsStore: {
            getState: () => ({ getPreference: vi.fn() }),
        },
        useNotificationPreferences: vi.fn(() => ({
            disabledAccounts: [],
            setAccountEnabled: vi.fn(),
            isAccountEnabled: vi.fn(() => true),
        })),
    }
})

// Mock @perawallet/wallet-core-accounts
vi.mock('@perawallet/wallet-core-accounts', () => {
    // Light stand-ins, not the real modules: those load the provider and the
    // persisted-store helpers, which a spec with a minimal shared mock lacks.
    // Their own specs cover the real ones.
    const receivesUnaskedAssets = (chainId: string) => chainId === 'ethereum'
    const canHideHolding = (chainId: string, assetId: string) =>
        receivesUnaskedAssets(chainId) && assetId !== 'native'
    const hiddenScopeKey = (scope: ChainScope) =>
        `${scope.chainId}/${scope.networkId}`
    const hiddenAssetIdsOf = (
        hiddenTokens: Record<string, Record<string, string[]>>,
        address: string,
        scope: ChainScope,
    ): readonly string[] => hiddenTokens[hiddenScopeKey(scope)]?.[address] ?? []
    const useHiddenTokensStore = create<{
        hiddenTokens: Record<string, Record<string, string[]>>
        setTokenHidden: (params: {
            address: string
            scope: ChainScope
            assetId: string
            isHidden: boolean
        }) => void
        replaceHiddenTokens: (
            hiddenTokens: Record<string, Record<string, string[]>>,
        ) => void
        resetState: () => void
    }>(set => ({
        hiddenTokens: {},
        setTokenHidden: ({ address, scope, assetId, isHidden }) =>
            set(state => {
                const key = hiddenScopeKey(scope)
                const held = state.hiddenTokens[key]?.[address] ?? []
                const next = isHidden
                    ? [...new Set([...held, assetId])].sort()
                    : held.filter(id => id !== assetId)
                return {
                    hiddenTokens: {
                        ...state.hiddenTokens,
                        [key]: { ...state.hiddenTokens[key], [address]: next },
                    },
                }
            }),
        replaceHiddenTokens: hiddenTokens => set({ hiddenTokens }),
        resetState: () => set({ hiddenTokens: {} }),
    }))
    const keptAssetIdsOf = hiddenAssetIdsOf
    const assetIdsIn = hiddenAssetIdsOf
    const useHeldListedTokensStore = create<{
        heldListedTokens: Record<string, Record<string, string[]>>
        addHeldListedTokens: (params: {
            address: string
            scope: ChainScope
            assetIds: readonly string[]
        }) => void
        resetState: () => void
    }>(set => ({
        heldListedTokens: {},
        addHeldListedTokens: ({ address, scope, assetIds }) =>
            set(state => {
                const key = hiddenScopeKey(scope)
                const held = state.heldListedTokens[key]?.[address] ?? []
                const next = [...new Set([...held, ...assetIds])].sort()
                if (next.length === held.length) return state
                return {
                    heldListedTokens: {
                        ...state.heldListedTokens,
                        [key]: {
                            ...state.heldListedTokens[key],
                            [address]: next,
                        },
                    },
                }
            }),
        resetState: () => set({ heldListedTokens: {} }),
    }))
    const useKeptTokensStore = create<{
        keptTokens: Record<string, Record<string, string[]>>
        setTokenKept: (params: {
            address: string
            scope: ChainScope
            assetId: string
            isKept: boolean
        }) => void
        keepTokens: (params: {
            address: string
            scope: ChainScope
            assetIds: readonly string[]
        }) => void
        replaceKeptTokens: (
            keptTokens: Record<string, Record<string, string[]>>,
        ) => void
        mergeKeptTokens: (
            keptTokens: Record<string, Record<string, string[]>>,
        ) => void
        resetState: () => void
    }>(set => {
        const update = (
            address: string,
            scope: ChainScope,
            assetIds: readonly string[],
            isKept: boolean,
        ) =>
            set(state => {
                const key = hiddenScopeKey(scope)
                const held = state.keptTokens[key]?.[address] ?? []
                const next = isKept
                    ? [...new Set([...held, ...assetIds])].sort()
                    : held.filter(id => !assetIds.includes(id))
                return {
                    keptTokens: {
                        ...state.keptTokens,
                        [key]: { ...state.keptTokens[key], [address]: next },
                    },
                }
            })
        return {
            keptTokens: {},
            setTokenKept: ({ address, scope, assetId, isKept }) =>
                update(address, scope, [assetId], isKept),
            keepTokens: ({ address, scope, assetIds }) =>
                update(address, scope, assetIds, true),
            replaceKeptTokens: keptTokens => set({ keptTokens }),
            mergeKeptTokens: incoming =>
                set(state => {
                    const keptTokens = { ...state.keptTokens }
                    for (const [key, byAddress] of Object.entries(incoming)) {
                        for (const [address, ids] of Object.entries(
                            byAddress,
                        )) {
                            const held = keptTokens[key]?.[address] ?? []
                            keptTokens[key] = {
                                ...keptTokens[key],
                                [address]: [
                                    ...new Set([...held, ...ids]),
                                ].sort(),
                            }
                        }
                    }
                    return { keptTokens }
                }),
            resetState: () => set({ keptTokens: {} }),
        }
    })
    const isUnapprovedHolding = (
        holding: {
            address: string
            scope: ChainScope
            assetId: string
            asset?: {
                peraMetadata?: { verificationTier?: string; type?: string }
            } | null
        },
        keptTokens: Record<string, Record<string, string[]>>,
    ) => {
        if (!canHideHolding(holding.scope.chainId, holding.assetId))
            return false
        if (
            keptAssetIdsOf(keptTokens, holding.address, holding.scope).includes(
                holding.assetId,
            )
        ) {
            return false
        }
        const metadata = holding.asset?.peraMetadata
        return metadata?.type === 'collectible'
            ? metadata.verificationTier === 'suspicious'
            : metadata?.verificationTier !== 'verified'
    }
    // Pure re-implementations of the accessors: an account is its custody and
    // its per-chain entries.
    const entriesOf = (account: any): any[] =>
        Object.values(account?.chains ?? {}).filter(Boolean)
    const chainAccountOf = (account: any, chainId: string) =>
        account?.chains?.[chainId]
    const hasSigningKeys = (account: any): boolean =>
        entriesOf(account).some(entry => !!entry.keyPairId)
    const kindOf = (account: any): string | undefined => account?.custody?.kind
    const findAccountByAddressOn = (
        accounts: any[] = [],
        chainId: string,
        address: string,
    ) => accounts.find(a => chainAccountOf(a, chainId)?.address === address)
    const findInAnyChain = (accounts: any[] = [], address: string) =>
        accounts.find(a =>
            entriesOf(a).some(entry => entry.address === address),
        )
    // The one source every rekey answer below derives from; a spec seeds a
    // rekeyed account with `vi.mocked(authorityOf).mockImplementation(...)`.
    const authorityOf = vi.fn(
        (_account: any, _scope?: any): string | null => null,
    )
    // Registry order, like the real resolver, so a record holding several chains
    // resolves the same way in specs as in the app.
    const REGISTRY_ORDER = ['algorand', 'ethereum']
    const accountChainIdOf = (account: any): string => {
        const firstHeld = REGISTRY_ORDER.find(
            chainId => account?.chains?.[chainId],
        )
        if (firstHeld === undefined) {
            return Object.keys(account?.chains ?? {})[0] ?? 'algorand'
        }
        if (account.chains[firstHeld].enabledBy !== 'created') return firstHeld
        return (
            REGISTRY_ORDER.find(
                chainId => account.chains[chainId]?.enabledBy === 'discovery',
            ) ?? firstHeld
        )
    }
    const secondaryChainIdsOf = (account: any): string[] => {
        const held = REGISTRY_ORDER.filter(
            chainId => account?.chains?.[chainId],
        )
        const own = accountChainIdOf(account)
        if (held.length === 0 || held[0] === own) return []
        const ownAddress = account.chains[own]?.address
        return held.filter(
            chainId => account.chains[chainId]?.address !== ownAddress,
        )
    }
    // One object per chain, so hooks that depend on the scope keep its identity.
    const scopes = new Map<string, { chainId: string; networkId: string }>()
    const scopeOf = (chainId: string) => {
        if (!scopes.has(chainId)) {
            scopes.set(chainId, { chainId, networkId: 'mainnet' })
        }
        return scopes.get(chainId)!
    }
    // One array per source set, so memoised consumers keep its identity.
    const sourceSets = new Map<string, { address: string; scope: any }[]>()
    const holdingSourcesOf = (account: any) => {
        const sources = REGISTRY_ORDER.flatMap(chainId => {
            const address = chainAccountOf(account, chainId)?.address
            return address ? [{ address, scope: scopeOf(chainId) }] : []
        })
        const key = sources
            .map(({ address, scope }) => `${scope.chainId}:${address}`)
            .join('|')
        if (!sourceSets.has(key)) sourceSets.set(key, sources)
        return sourceSets.get(key)!
    }
    const NO_UNREAD_CHAIN_IDS: ReadonlySet<string> = new Set()
    return {
        canHideHolding,
        receivesUnaskedAssets,
        hiddenAssetIdsOf,
        useHiddenTokensStore,
        keptAssetIdsOf,
        assetIdsIn,
        useHeldListedTokensStore,
        useKeptTokensStore,
        isUnapprovedHolding,
        useHiddenTokensInvalidation: vi.fn(),
        accountChainIdOf: vi.fn(accountChainIdOf),
        secondaryChainIdsOf: vi.fn(secondaryChainIdsOf),
        useAccountHoldingSources: vi.fn(holdingSourcesOf),
        useUnreadHoldingChainIds: vi.fn(() => NO_UNREAD_CHAIN_IDS),
        useFailedFirstReadChainIds: vi.fn(() => NO_UNREAD_CHAIN_IDS),
        useRegisteredChainIds: vi.fn(() => ['algorand']),
        canImportRawKey: vi.fn(() => false),
        preferDefaultChain: vi.fn((chainIds: string[]) => chainIds[0]),
        useAccountChainId: vi.fn((account: any) =>
            account ? accountChainIdOf(account) : 'algorand',
        ),
        useAccountScope: vi.fn((account: any) =>
            scopeOf(account ? accountChainIdOf(account) : 'algorand'),
        ),
        accountValueKey: vi.fn(
            (chainId: string, address: string) => `${chainId}|${address}`,
        ),
        accountValueOf: vi.fn(
            (account: any, chainId: string, values: Map<string, unknown>) => {
                const address = chainAccountOf(account, chainId)?.address
                return address ? values.get(`${chainId}|${address}`) : undefined
            },
        ),
        ownAddressOf: vi.fn(
            (account: any) =>
                chainAccountOf(account, accountChainIdOf(account))?.address,
        ),
        useSigningAccountsOnAnyChain: vi.fn(() => []),
        // Every capability on; a spec that switches one off wires the real hook.
        useAccountCapabilityScope: vi.fn(
            (account: any, _capability: string, chainId?: string) =>
                account ? scopeOf(chainId ?? accountChainIdOf(account)) : null,
        ),
        custodyOf: vi.fn((account: any) => account.custody),
        hasCustody: vi.fn(
            (account: any, kind: string) => kindOf(account) === kind,
        ),
        chainAccountOf: vi.fn(chainAccountOf),
        // Only the enabled chains: a spec that needs a not-enabled option mocks it.
        accountChainOptions: vi.fn(
            (account: any, isOn: (chainId: string) => boolean) =>
                REGISTRY_ORDER.filter(
                    chainId =>
                        chainAccountOf(account, chainId) && isOn(chainId),
                ).map(chainId => ({
                    chainId,
                    isEnabled: true,
                    address: chainAccountOf(account, chainId).address,
                })),
        ),
        addressOn: vi.fn(
            (account: any, scope: { chainId: string }) =>
                chainAccountOf(account, scope.chainId)?.address,
        ),
        signingKeyOn: vi.fn(
            (account: any, chainId: string) =>
                chainAccountOf(account, chainId)?.keyPairId,
        ),
        hdIndexOf: vi.fn((account: any) =>
            account?.custody?.kind === 'local' &&
            account.custody.seed === 'bip39'
                ? account.custody.hd
                : undefined,
        ),
        hdPathOn: vi.fn(() => undefined),
        hardwareDeviceOf: vi.fn((account: any) =>
            account?.custody?.kind === 'hardware'
                ? {
                      device: account.custody.device,
                      accountIndex: account.custody.accountIndex,
                  }
                : undefined,
        ),
        hardwareDeviceNameOf: vi.fn((account: any) => {
            const name =
                account?.custody?.kind === 'hardware'
                    ? account.custody.device.deviceName
                    : undefined
            return name && !name.startsWith('/dev/') ? name : null
        }),
        hardwareDetailsOf: vi.fn((account: any) =>
            account?.custody?.kind === 'hardware'
                ? {
                      ...account.custody.device,
                      accountIndex: account.custody.accountIndex,
                  }
                : undefined,
        ),
        hasRecoverySeed: vi.fn(
            (account: any) => account?.custody?.kind === 'local',
        ),
        seedOf: vi.fn(() => undefined),
        // Chain modules register into it at bootstrap; nothing here reads it back.
        accountsChainAdapters: {
            register: vi.fn(),
            get: vi.fn(),
            has: vi.fn(() => false),
            reset: vi.fn(),
        },
        accountPresentationChainAdapters: {
            register: vi.fn(),
            get: vi.fn(),
            has: vi.fn(() => false),
            reset: vi.fn(),
        },
        authorityOf,
        useAuthorityOf: vi.fn((account: any, scope?: any) =>
            account ? authorityOf(account, scope) : null,
        ),
        standaloneSecretOf: vi.fn((account: any) =>
            account?.custody?.kind === 'local' && account.custody.seed === null
                ? 'mnemonic'
                : undefined,
        ),
        findAccountByAddressOn: vi.fn(findAccountByAddressOn),
        findAddressHolder: vi.fn(
            (accounts: any[], scope: { chainId: string }, address: string) =>
                findAccountByAddressOn(accounts, scope.chainId, address),
        ),
        isSameAddress: vi.fn(
            (_chainId: string, a: string, b: string) => a === b,
        ),
        useAllAccounts: vi.fn(() => []),
        getAllAccounts: vi.fn(() => []),
        useAccountDiscovery: vi.fn(() => ({
            discoverDelegatedAccounts: vi.fn(),
        })),
        useAccountBalancesQuery: vi.fn(() => ({ data: [], isPending: false })),
        useAccountHoldingsAcrossChainsQuery: vi.fn(() => ({
            assetBalances: [],
            isPending: false,
            isError: false,
        })),
        useHoldingAcquisitionOrderQuery: vi.fn(() => ({
            acquisitionOrder: new Map(),
            isPending: false,
        })),
        HoldingRestrictions: { transferBlocked: 'transferBlocked' },
        useSelectedAccount: vi.fn(() => null),
        useSelectedAccountId: vi.fn(() => ({
            selectedAccountId: null,
            setSelectedAccountId: vi.fn(),
        })),
        useSetAccounts: vi.fn(() => ({
            setAccounts: vi.fn(),
        })),
        useAccountBalancesHistoryQuery: vi.fn(() => ({
            data: [],
            isPending: false,
        })),
        useAccountsAssetsBalanceHistoryQuery: vi.fn(() => ({
            data: [],
            isPending: false,
        })),
        getAccountDisplayName: vi.fn(a => a?.name || ''),
        setAccountNameTemplates: vi.fn(),
        isUnnamed: vi.fn((account: any) => !account?.name?.trim()),
        accountNameKindOf: vi.fn(() => 'account'),
        nextAccountName: vi.fn(
            (accounts: readonly unknown[]) => `Account #${accounts.length + 1}`,
        ),
        withAccountNames: vi.fn((accounts: any[]) =>
            accounts.map((account, index) =>
                account.name?.trim()
                    ? account
                    : { ...account, name: `Account #${index + 1}` },
            ),
        ),
        useAccountPresentation: vi.fn(() => null),
        authorityTransitionLabel: vi.fn(() => ({
            labelKey: i18nKey('account_info.type_rekeyed_signer'),
            signerKey: i18nKey('account_info.rekey_signer_standard'),
            descriptionKey: i18nKey(
                'account_type_info.rekeyed_standard_description',
            ),
        })),
        importFormatsFor: vi.fn(() => []),
        offeredLocalKeyKinds: vi.fn(() => []),
        keyKindOptionsOf: vi.fn(() => undefined),
        detectImportKind: vi.fn((_chainId: string, mnemonic: string) => ({
            success: false,
            wordCount: mnemonic.trim().split(/\s+/).length,
        })),
        useFindAlternateImportKinds: vi.fn(() => vi.fn(async () => [])),
        // Custody guards with actual implementations
        isHardwareWalletAccount: vi.fn(
            (account: any) => kindOf(account) === 'hardware',
        ),
        isLedgerAccount: vi.fn(
            (account: any) =>
                kindOf(account) === 'hardware' &&
                account?.custody?.device?.manufacturer === 'ledger',
        ),
        isDelegatedAccount: vi.fn(
            (account: any) => !!account && !!authorityOf(account),
        ),
        isWatchAccount: vi.fn((account: any) => kindOf(account) === 'watch'),
        isMultisigAccount: vi.fn(
            (account: any) => kindOf(account) === 'multisig',
        ),
        hasSigningKeys: vi.fn(hasSigningKeys),
        canSignWith: vi.fn((account: any) => hasSigningKeys(account)),
        signingAccountAddressesOn: vi.fn(() => []),
        canSignDirectly: vi.fn(
            (account: any) =>
                hasSigningKeys(account) || kindOf(account) === 'hardware',
        ),
        canSignArbitraryData: vi.fn(
            (account: any) =>
                hasSigningKeys(account) && kindOf(account) !== 'hardware',
        ),
        canSignProgram: vi.fn(
            (account: any) =>
                kindOf(account) !== 'hardware' &&
                !authorityOf(account) &&
                hasSigningKeys(account),
        ),
        isMultisigUnsignable: vi.fn(() => false),
        canSignForItself: vi.fn(() => true),
        isAuthorityDowngrade: vi.fn(() => false),
        getDelegatedAccount: vi.fn(() => null),
        getSignerFor: vi.fn(
            (address: string, accs: any[] = []) =>
                findInAnyChain(accs, address) ?? null,
        ),
        resolveSignerFor: vi.fn((address: string, accs: any[] = []) => {
            const signer = findInAnyChain(accs, address)
            return signer ? { kind: 'ok', signer } : { kind: 'accountNotFound' }
        }),
        resolveSignerForAccount: vi.fn((account: any) =>
            hasSigningKeys(account)
                ? { kind: 'ok', signer: account }
                : { kind: 'watch', account },
        ),
        multisigParametersOf: vi.fn(() => undefined),
        useCanSignWith: vi.fn((account: any) => hasSigningKeys(account)),
        useCanSignWithCheck: vi.fn(
            () => (account: any) => hasSigningKeys(account),
        ),
        useCanSignOnAnyChain: vi.fn((account: any) => hasSigningKeys(account)),
        useAccountChainOptionsResolver: vi.fn(() => () => []),
        useDelegatedAccount: vi.fn(() => null),
        useSignerFor: vi.fn(() => null),
        useAccountAssetBalanceQuery: vi.fn(() => ({
            data: null,
            isPending: false,
        })),
        useOnChainAccountStateQuery: vi.fn(() => ({
            data: undefined,
            isPending: false,
        })),
        getOnChainAccountStateQueryKey: vi.fn(
            (address: string, scope: ChainScope) => [
                'accounts',
                'on-chain-account-state',
                { address, scope },
            ],
        ),
        invalidateAccountQueriesForAddresses: vi.fn(),
        useFindAccountByAddress: vi.fn(() => null),
        reachesOtherChainFamilies: vi.fn(() => false),
        useLocalKeyTransactionSigner: vi.fn(() => ({
            signTransactions: vi.fn().mockResolvedValue([]),
        })),
        useArbitraryDataSigner: vi.fn(() => ({
            signArbitraryData: vi.fn().mockResolvedValue([]),
        })),
        AccountSortModes: {
            alphabeticalAsc: 'alphabeticalAsc',
            alphabeticalDesc: 'alphabeticalDesc',
            balanceAsc: 'balanceAsc',
            balanceDesc: 'balanceDesc',
            manual: 'manual',
        },
        findAccountByAnyChainAddress: vi.fn(findInAnyChain),
        chainIdOfAddress: vi.fn((account: any, address: string) =>
            Object.keys(account?.chains ?? {}).find(
                chainId =>
                    chainAccountOf(account, chainId)?.address === address,
            ),
        ),
        chainIdsOfAddress: vi.fn((account: any, address: string) =>
            Object.keys(account?.chains ?? {}).filter(
                chainId =>
                    chainAccountOf(account, chainId)?.address === address,
            ),
        ),
        importableCandidate: vi.fn((accounts: any[] = [], account: any) =>
            accounts.some(held =>
                Object.entries(account?.chains ?? {}).some(
                    ([chainId, entry]: [string, any]) =>
                        !!entry &&
                        chainAccountOf(held, chainId)?.address ===
                            entry.address,
                ),
            )
                ? undefined
                : account,
        ),
        useSyncCandidateAccounts: vi.fn(),
        useAccountValueTotalsQuery: vi.fn(() => ({
            accountValueTotals: new Map(),
        })),
        useAccountsStore: Object.assign(
            vi.fn((selector: (s: any) => any) =>
                selector({
                    accounts: [],
                    addAccount: vi.fn(),
                    removeAccount: vi.fn(),
                    resetState: vi.fn(),
                }),
            ),
            {
                subscribe: () => vi.fn(),
                persist: {
                    onFinishHydration: () => vi.fn(),
                    hasHydrated: vi.fn(() => true),
                },
            },
        ),
        getPasskeyAnchorSeedIds: vi.fn(() => new Set()),
        requirePasskeyAnchorSeedIds: vi.fn(() => new Set()),
        isAccountsStoreTrustedForDeletion: vi.fn(() => true),
        useWalletHoldingSources: vi.fn(() => []),
        useTokenInboxQuery: vi.fn(() => ({ holdings: [], isPending: false })),
        rehydrateAccountsStore: vi.fn(async () => {}),
        whenAccountsHydrationSettled: vi.fn(async () => {}),
        ensureAccountsWritable: vi.fn(async () => {}),
        consumePendingAccountRollback: vi.fn(async () => {}),
        isAccountsStoreWriteBlocked: vi.fn(() => false),
        // Subclassed at module load by chain packages' own account errors.
        AccountError: class AccountError extends Error {},
        AuthorityTargetCategories: {
            standard: 'standard',
            postQuantum: 'postQuantum',
            hardware: 'hardware',
            shared: 'shared',
        },
        useAuthorityTargetCategories: vi.fn(() => [
            'standard',
            'postQuantum',
            'hardware',
            'shared',
        ]),
        accountKindId: vi.fn((id: string) => id),
        LaunchAccountModes: {
            lastUsed: 'lastUsed',
            specific: 'specific',
        },
        buildAccount: vi.fn((input: any) => ({
            id: input.id ?? `account-${Math.random().toString(36).slice(2)}`,
            name: input.name ?? '',
            custody: input.custody,
            chains: input.chains,
        })),
        credentialScheme: vi.fn(() => null),
        useAccountStateQuery: vi.fn(() => ({
            data: undefined,
            isPending: false,
            isLoading: false,
            isSuccess: false,
        })),
        useRemoveAccount: vi.fn(() => vi.fn(async () => {})),
        useUpdateAccount: vi.fn(() => vi.fn()),
        useSigningAccounts: vi.fn(() => []),
        useDelegatedTransition: vi.fn(() => null),
        useMultisigDetailsBackfill: vi.fn(() => ({ isBackfilling: false })),
        useNetworkDependentsQuery: vi.fn(() => ({
            dependentCount: 0,
            isChecking: false,
            isUnverified: false,
        })),
        useHasAccounts: vi.fn(() => false),
        useHasNoAccounts: vi.fn(() => true),
        useFoundAccounts: vi.fn(() => ({
            foundAccounts: [],
            isOffered: false,
            restore: vi.fn(() => []),
            dismiss: vi.fn(),
        })),
        countKeylessAccounts: vi.fn(() => 0),
        isAccountKeyMissing: vi.fn(() => false),
        useIsAccountKeyMissing: vi.fn(() => false),
    }
})

// Mock @perawallet/wallet-core-contacts
vi.mock('@perawallet/wallet-core-contacts', () => {
    const state = {
        contacts: [] as unknown[],
        addContact: vi.fn(),
        editContact: vi.fn(),
        deleteContact: vi.fn(),
        selectedContact: null,
        setSelectedContact: vi.fn(),
        resetState: vi.fn(),
    }
    // Pure, so kept real: rows read a contact's addresses in family order.
    const contactAddressEntries = (
        addresses: Record<string, string | undefined>,
    ) =>
        ['algorand', 'evm'].flatMap(family => {
            const address = addresses[family]
            return address ? [{ family, address }] : []
        })
    // Shaped like the zustand store, not just its hook call: the backup sync
    // manager reads it through `getState`/`subscribe`.
    const useContactsStore = Object.assign(
        vi.fn((selector?: (s: any) => any) =>
            selector ? selector(state) : state,
        ),
        {
            getState: () => state,
            setState: vi.fn(),
            subscribe: vi.fn(() => () => undefined),
        },
    )

    return {
        useContacts: vi.fn(() => ({
            ...state,
            findContacts: vi.fn(() => []),
        })),
        useContactsStore,
        ContactNotFoundError: class ContactNotFoundError extends Error {},
        contactAddressEntries,
        findContactByAddress: (
            contacts: { addresses: Record<string, string | undefined> }[],
            address: string,
            family?: string,
        ) =>
            contacts.find(contact =>
                (family
                    ? [contact.addresses[family]]
                    : Object.values(contact.addresses)
                ).includes(address),
            ),
        primaryContactAddress: ({
            addresses,
        }: {
            addresses: Record<string, string | undefined>
        }) => contactAddressEntries(addresses)[0]?.address ?? '',
    }
})

// Mock @perawallet/wallet-core-staking (dist schema.d.ts uses z.infer<typeof ...> which
// cannot be parsed as JS; mock the whole package to avoid the SyntaxError)
vi.mock('@perawallet/wallet-core-staking', () => ({
    useStakingProjectsQuery: vi.fn(() => ({
        data: [],
        isLoading: false,
        isError: false,
        error: null,
        refetch: vi.fn(),
    })),
}))

// Mock @perawallet/wallet-core-currencies
vi.mock('@perawallet/wallet-core-currencies', async () => {
    const { Decimal } = await import('decimal.js')
    return {
        USD_CURRENCY_ID: 'USD',
        FIAT_DECIMAL_PLACES: 2,
        useCurrency: vi.fn(() => ({
            preferredCurrency: 'USD',
            fallbackCurrency: 'USD',
            setCurrencyPreference: vi.fn(),
            portfolioPreferredValue: '0',
            usdToPreferred: (usd: InstanceType<typeof Decimal>) => usd,
            isRateUnavailable: false,
            refetchRate: vi.fn(),
        })),
        useHistoricUsdToPreferred: vi.fn(() => ({
            usdToPreferredAt: (usd: InstanceType<typeof Decimal>) => usd,
            isPending: false,
        })),
        usePreferredCurrencyPriceQuery: vi.fn(() => ({
            data: { usdPrice: new Decimal(1) },
            isPending: false,
        })),
        imitatedCurrencyOf: vi.fn(() => null),
        imitatedNativeTickerOf: vi.fn(() => null),
        imitatedTickerOf: vi.fn(() => null),
    }
})

// Mock @perawallet/wallet-core-chain-algorand/blockchain
class MockAlgodError extends Error {
    constructor(
        public readonly code: string,
        public readonly params: Record<string, unknown> = {},
        public readonly originalError?: Error,
    ) {
        super(`[algod:${code}] ${originalError?.message ?? code}`)
        this.name = 'AlgodError'
    }
}

vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', async () => {
    // Real custom-network functions (backed by the real network store) so
    // subscribed hooks re-render on change. Imported by module path, not the
    // blockchain barrel, to keep utils/algorandClient's module-level side
    // effects out of every test in the suite.
    const {
        getCustomNetworkConfig,
        isCustomNetworkConfigured,
        setCustomNetwork,
        clearCustomNetwork,
    } = await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/store/custom-network')
    >('@packages/chain-algorand/src/blockchain/store/custom-network')
    // Real ARC-0001 module: `packages/connections` composes its request
    // schema from `arc0001SignTxnRequestSchema` at load, so a hand-written
    // stand-in would silently disarm the resolver's own refusals.
    const arc0001 = await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/arc0001')
    >('@packages/chain-algorand/src/blockchain/arc0001')

    const transactionView = await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/models/transaction-view')
    >('@packages/chain-algorand/src/blockchain/models/transaction-view')
    const warnings = await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/utils/warnings')
    >('@packages/chain-algorand/src/blockchain/utils/warnings')
    const { ALGOD_ERROR_MESSAGE_KEYS } = await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/errors/algodErrorCodes')
    >('@packages/chain-algorand/src/blockchain/errors/algodErrorCodes')

    return {
        ALGOD_ERROR_MESSAGE_KEYS,
        ...arc0001,
        ...transactionView,
        ...warnings,
        useAlgorandClient: vi.fn(),
        useSigningRequest: vi.fn(() => ({ addSignRequest: vi.fn() })),
        useTransactionEncoder: vi.fn(() => ({
            encodeSignedTransaction: vi.fn(),
        })),
        isValidAlgorandAddress: vi.fn(address => {
            if (!address) return false
            return new RegExp('^[0-9a-zA-Z]{58}$').test(address)
        }),
        encodeAlgorandAddress: vi.fn(() => 'MOCKADDRESS'),
        // Referenced eagerly by the chain-algorand signing adapter's member table.
        encodeTransactionRaw: vi.fn(),
        mapToDisplayableTransaction: vi.fn(),
        useMinimumFeeConfig: vi.fn(() => ({
            minTxnFee: 1000n,
            pqMultiplier: 3n,
            assetMbr: 100_000n,
            baseAccountMbr: 100_000n,
        })),
        // The Algorand planner adapter binds this member at module load.
        useFetchSuggestedMinFee: vi.fn(() => async () => 1000n),
        // Error-translation exports. Tests that need the real parser should use
        // `vi.importActual` in their own file (see the specs that mock this module).
        AlgodError: MockAlgodError,
        AlgodErrorCode: {
            OVERSPEND: 'overspend',
            BELOW_MIN_BALANCE: 'below_min_balance',
            MISSING_OPT_IN: 'missing_opt_in',
            DUPLICATE_TXN: 'duplicate_txn',
            EXPIRED_TXN: 'expired_txn',
            LOGIC_ERROR: 'logic_error',
            NETWORK_UNAVAILABLE: 'network_unavailable',
            UNKNOWN_NODE_ERROR: 'unknown_node_error',
        },
        toAlgodError: vi.fn(
            (err: unknown) =>
                new MockAlgodError(
                    'unknown_node_error',
                    { raw: err instanceof Error ? err.message : String(err) },
                    err instanceof Error ? err : undefined,
                ),
        ),
        getCustomNetworkConfig,
        isCustomNetworkConfigured,
        setCustomNetwork,
        clearCustomNetwork,
    }
})
