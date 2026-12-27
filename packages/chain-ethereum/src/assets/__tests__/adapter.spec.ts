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

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { Decimal } from 'decimal.js'
import { getAddress, isAddressEqual } from 'viem'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type {
    AssetRef,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    getStaleOrMissingAssetIds,
    upsertAssets,
    upsertNodeAssets,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import { endDatabaseSessions } from '@perawallet/wallet-core-database'
import { isAssetSearchUnavailableError } from '@perawallet/wallet-core-assets'
import {
    isChainRefusedError,
    PeraServiceUnavailableError,
} from '@perawallet/wallet-core-shared'
import { createEthereumAssetsAdapter } from '../adapter'
import type { WhitelistRow } from '../api/transformers'
import {
    eip155IdOf,
    ETHEREUM,
    EVM_TEST_CHAINS,
    evmScopeOf,
} from '../../__tests__/evm-chains'

import { ASSETS_PATH, TOKEN_SEARCH_PATH } from '../api/endpoints'
import type { AssetItemResponse, WhitelistItemResponse } from '../api/schema'
import {
    evmNftItem,
    nativeWhitelistItem,
    peraEvmAssetHandlers,
    unknownAssetItem,
} from '../api/msw-handlers'
import {
    erc20CallResponder,
    EvmRpcErrorFixture,
    evmRpcHandlers,
    type Erc20Fixture,
} from '../../blockchain/msw-handlers'
import { MULTICALL3_ADDRESS } from '../../blockchain/utils/erc20'
import {
    TEST_PERA_URL,
    TEST_RPC_URL,
    testChainContext,
} from '../../__tests__/context'

const ETHEREUM_NATIVE_ASSET = ETHEREUM.nativeAsset

const repository = vi.hoisted(() => ({
    stale: (ids: string[]): string[] => ids,
    node: [] as PeraAsset[],
    full: [] as PeraAsset[],
    cached: null as PeraAsset | null,
    stored: [] as PeraAsset[],
    pera: [] as PeraAsset[],
}))

vi.mock('@perawallet/wallet-core-assets', async importOriginal => ({
    ...(await importOriginal<object>()),
    getAssetById: vi.fn(async () => repository.cached),
    getAssetsByIds: vi.fn(
        async ({
            assetIds,
            isUnvettedOnly,
        }: {
            assetIds: string[]
            isUnvettedOnly?: boolean
        }) =>
            repository.stored.filter(
                asset =>
                    assetIds.includes(asset.assetId) &&
                    (!isUnvettedOnly ||
                        [undefined, 'unverified'].includes(
                            asset.peraMetadata?.verificationTier,
                        )),
            ),
    ),
    upsertPeraAssets: vi.fn(async ({ items }: { items: PeraAsset[] }) => {
        repository.pera.push(...items)
    }),
    getStaleOrMissingAssetIds: vi.fn(
        async ({ assetIds }: { assetIds: string[] }) =>
            repository.stale(assetIds),
    ),
    upsertAssets: vi.fn(async ({ items }: { items: PeraAsset[] }) => {
        repository.full.push(...items)
    }),
    upsertNodeAssets: vi.fn(async ({ items }: { items: PeraAsset[] }) => {
        repository.node.push(...items)
    }),
}))

vi.mock('@perawallet/wallet-core-config', async importOriginal =>
    (await import('../../__tests__/pera-backend')).withEthereumPeraBackend(
        importOriginal,
        ['nfts', 'tokenSearch'],
    ),
)

const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const USDC_CAIP19 = `eip155:1/erc20:${USDC.toLowerCase()}`
const DAI_CAIP19 = `eip155:1/erc20:${DAI.toLowerCase()}`
const ZERO = '0x0000000000000000000000000000000000000000'
const ETH_CAIP19 = 'eip155:1/slip44:60'
const quarantinedDai: AssetItemResponse = {
    ...unknownAssetItem(DAI_CAIP19),
    verification_tier: 'suspicious',
}
const daiOnChain: Erc20Fixture = {
    name: 'Totally DAI',
    symbol: 'DAI',
    decimals: 18,
    totalSupply: 10n ** 24n,
}
const usdcOnChain: Erc20Fixture = {
    name: 'USD Coin',
    symbol: 'USDC',
    decimals: 6,
    totalSupply: 10n ** 12n,
}
const usdcFromPera: AssetItemResponse = {
    ...unknownAssetItem(USDC_CAIP19),
    type: 'erc20',
    name: 'Pera USD Coin',
    unit_name: 'pUSDC',
    // Wrong on purpose: the chain's decimals must win.
    fraction_decimals: 18,
    logo: 'https://pera.test/usdc.png',
    is_verified: true,
    verification_tier: 'verified',
}

const rpc = (tokens: Record<string, Erc20Fixture>) =>
    evmRpcHandlers({
        rpcUrl: TEST_RPC_URL,
        responses: { eth_call: erc20CallResponder(tokens) },
    })

const memoryPersistence = (stale: (ids: string[]) => string[] = ids => ids) => {
    repository.stale = stale
    return {
        persistence: {
            getStaleOrMissingAssetIds,
            upsertAssets,
            upsertNodeAssets,
        },
        node: repository.node,
        full: repository.full,
    }
}

const daiFromPera: AssetItemResponse = {
    ...unknownAssetItem(DAI_CAIP19),
    type: 'erc20',
    name: 'Dai',
    unit_name: 'DAI',
    fraction_decimals: 6,
    verification_tier: 'verified',
}

// Register after the RPC fixtures so it sees each request first; it lets
// every request through to them.
const recordEthCalls = (): string[][] => {
    const requests: string[][] = []
    server.use(
        http.post(TEST_RPC_URL, async ({ request }) => {
            const body: unknown = await request.clone().json()
            const items = (Array.isArray(body) ? body : [body]) as {
                method: string
                params: { to?: string }[]
            }[]
            requests.push(
                items
                    .filter(item => item.method === 'eth_call')
                    .map(item => String(item.params[0]?.to)),
            )
            return undefined
        }),
    )
    return requests
}

const ref = (assetId: string): AssetRef => ({ chainId: 'ethereum', assetId })

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(() => {
    repository.stale = ids => ids
    repository.node.length = 0
    repository.full.length = 0
    repository.cached = null
    repository.stored = []
    repository.pera = []
    vi.mocked(getStaleOrMissingAssetIds).mockClear()
    vi.mocked(upsertAssets).mockClear()
    vi.mocked(upsertNodeAssets).mockClear()
})
afterEach(() => {
    server.resetHandlers()
    server.events.removeAllListeners()
})
afterAll(() => server.close())

const recordRequests = (): string[] => {
    const urls: string[] = []
    server.events.on('request:start', ({ request }) => {
        urls.push(request.url)
    })
    return urls
}

describe('getAssetMetadata', () => {
    it("keeps the chain's name, symbol, decimals and supply over the backend's", async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: usdcFromPera },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const asset = await ops.getAssetMetadata(ref(USDC), SCOPE)

        expect(asset).toMatchObject({
            name: 'USD Coin',
            unitName: 'USDC',
            decimals: 6,
            peraMetadata: {
                verificationTier: 'verified',
                logo: 'https://pera.test/usdc.png',
            },
        })
        expect(asset.totalSupply.toFixed()).toBe('1000000000000')
        // Both halves: a node row alone reads as fresh for the TTL and would
        // keep the backend's logo and tier out of the store.
        expect(node).toEqual([])
        expect(full).toHaveLength(1)
        expect(full[0]).toMatchObject({
            assetId: USDC,
            peraMetadata: {
                verificationTier: 'verified',
                logo: 'https://pera.test/usdc.png',
            },
        })
    })

    it('falls back to the backend record when the chain read fails', async () => {
        server.use(
            ...rpc({}),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: usdcFromPera },
            }),
        )
        const { persistence } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.getAssetMetadata(ref(USDC), SCOPE),
        ).resolves.toMatchObject({
            unitName: 'pUSDC',
        })
        expect(persistence.upsertNodeAssets).not.toHaveBeenCalled()
    })

    it('rejects without persisting when every source fails', async () => {
        server.use(
            ...rpc({}),
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: 503 }),
        )
        const { persistence } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(USDC), SCOPE)).rejects.toThrow()
        expect(persistence.upsertNodeAssets).not.toHaveBeenCalled()
    })

    it('rejects when the chain fails and the backend does not know the token', async () => {
        server.use(
            ...rpc({}),
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL }),
        )
        const { persistence } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(USDC), SCOPE)).rejects.toThrow()
        expect(persistence.upsertNodeAssets).not.toHaveBeenCalled()
    })

    it('returns a quarantined token from the chain as suspicious', async () => {
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: quarantinedDai },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const asset = await ops.getAssetMetadata(ref(DAI), SCOPE)

        expect(asset).toMatchObject({
            assetId: DAI,
            unitName: 'DAI',
            decimals: 18,
            peraMetadata: { verificationTier: 'suspicious' },
        })
        // Both halves: a node row alone would read as fresh for the TTL and
        // render without the suspicious tier.
        expect(node).toEqual([])
        expect(full).toHaveLength(1)
        expect(full[0]).toMatchObject({
            assetId: DAI,
            peraMetadata: { verificationTier: 'suspicious' },
        })
    })

    it('rejects a quarantined token the chain cannot read, without persisting', async () => {
        server.use(
            ...rpc({}),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: quarantinedDai },
            }),
        )
        const { persistence } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(DAI), SCOPE)).rejects.toThrow()
        expect(persistence.upsertNodeAssets).not.toHaveBeenCalled()
        expect(persistence.upsertAssets).not.toHaveBeenCalled()
    })

    it('rejects the zero address without a request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(ZERO), SCOPE)).rejects.toThrow()
        expect(requests).toEqual([])
    })

    it('rejects an id that is not an address without a request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.getAssetMetadata(ref('not-an-address'), SCOPE),
        ).rejects.toThrow()
        expect(requests).toEqual([])
    })

    it('returns the native asset without a request', async () => {
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.getAssetMetadata(ref(ETHEREUM_NATIVE_ASSET.assetId), SCOPE),
        ).resolves.toBe(ETHEREUM_NATIVE_ASSET)
    })
})

describe('syncAssets', () => {
    it('saves no token when the database was cleared during the read', async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, async () => {
                await endDatabaseSessions()
                return HttpResponse.json({ results: [usdcFromPera] })
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(ops.syncAssets([ref(USDC)], SCOPE)).rejects.toThrow()

        expect([...node, ...full]).toEqual([])
    })

    it('fetches only stale tokens from the backend and persists both halves', async () => {
        const requested: unknown[] = []
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, async ({ request }) => {
                requested.push(await request.json())
                return HttpResponse.json({ results: [usdcFromPera] })
            }),
        )
        const { persistence, full } = memoryPersistence(ids =>
            ids.filter(id => id !== DAI),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        expect(persistence.getStaleOrMissingAssetIds).toHaveBeenCalledWith(
            expect.objectContaining({
                assetIds: [USDC, DAI],
                recheckMissingLogo: true,
                recheckBackendless: false,
            }),
        )
        expect(requested).toEqual([{ ids: [USDC_CAIP19] }])
        expect(full.map(a => a.assetId)).toEqual([USDC])
    })

    it('rechecks chain-only tokens for assets on screen', async () => {
        const { persistence } = memoryPersistence(() => [])
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC].map(ref), SCOPE, { isOnDemand: true })

        expect(persistence.getStaleOrMissingAssetIds).toHaveBeenCalledWith(
            expect.objectContaining({ recheckBackendless: true }),
        )
    })

    it('leaves chain-only tokens alone on a network with no assets service', async () => {
        server.use(...rpc({ [USDC]: usdcOnChain }))
        const { persistence } = memoryPersistence(() => [])
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: [] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC].map(ref), SCOPE, { isOnDemand: true })

        expect(persistence.getStaleOrMissingAssetIds).toHaveBeenCalledWith(
            expect.objectContaining({ recheckBackendless: false }),
        )
    })

    it("stores the native coin under the chain's name with the backend's cross-chain group only", async () => {
        const ethGroup = { id: 'eth', name: 'Ether', symbol: 'ETH' }
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [ETH_CAIP19]: {
                        ...unknownAssetItem(ETH_CAIP19),
                        name: 'Ethereum',
                        fraction_decimals: 18,
                        cross_chain_asset_group: ethGroup,
                    },
                },
            }),
        )
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([ref(ETHEREUM_NATIVE_ASSET.assetId)], SCOPE)

        expect(full).toEqual([
            expect.objectContaining({
                assetId: ETHEREUM_NATIVE_ASSET.assetId,
                name: ETHEREUM_NATIVE_ASSET.name,
                decimals: ETHEREUM_NATIVE_ASSET.decimals,
            }),
        ])
        // No favourite flag, so the user's stored one survives the write.
        expect(full[0]?.peraMetadata).toEqual({
            isDeleted: false,
            verificationTier: 'verified',
            crossChainAssetGroup: ethGroup,
        })
    })

    it('stores the native coin without a request or a group without the assets service', async () => {
        const requests = recordRequests()
        const { persistence, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(testChainContext(), ETHEREUM)

        await ops.syncAssets([ref(ETHEREUM_NATIVE_ASSET.assetId)], SCOPE)

        expect(requests).toEqual([])
        expect(persistence.getStaleOrMissingAssetIds).toHaveBeenCalledWith(
            expect.objectContaining({ recheckUnreadGroup: false }),
        )
        expect(full[0]?.peraMetadata?.crossChainAssetGroup).toBeUndefined()
    })

    it('stores the native coin without a group when the backend rejects the chain', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: 422 }),
        )
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([ref(ETHEREUM_NATIVE_ASSET.assetId)], SCOPE)

        expect(full.map(a => a.assetId)).toEqual([
            ETHEREUM_NATIVE_ASSET.assetId,
        ])
        // Unread, not null: the unread-group recheck asks again.
        expect(full[0]?.peraMetadata?.crossChainAssetGroup).toBeUndefined()
    })

    it('re-reads a token that is not verified daily, and leaves the metadata TTL at a week', async () => {
        const { persistence } = memoryPersistence(() => [])
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )
        const weekMs = 7 * 24 * 60 * 60 * 1000

        await ops.syncAssets(
            [USDC, ETHEREUM_NATIVE_ASSET.assetId].map(ref),
            SCOPE,
        )

        const calls = vi
            .mocked(persistence.getStaleOrMissingAssetIds)
            .mock.calls.map(([params]) => params)
        expect(calls.find(call => call.assetIds.includes(USDC))).toMatchObject({
            ttlMs: weekMs,
            recheckNonVerified: true,
        })
        const native = calls.find(call =>
            call.assetIds.includes(ETHEREUM_NATIVE_ASSET.assetId),
        )
        expect(native).toMatchObject({ ttlMs: weekMs })
        expect(native).not.toHaveProperty('recheckNonVerified')
    })

    it('checks staleness under the checksummed id', async () => {
        const { persistence } = memoryPersistence(() => [])
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC.toLowerCase()].map(ref), SCOPE)

        expect(persistence.getStaleOrMissingAssetIds).toHaveBeenCalledWith(
            expect.objectContaining({ assetIds: [USDC] }),
        )
    })

    it('drops ids that are not addresses without a request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets(['not-an-address'].map(ref), SCOPE)

        expect(requests).toEqual([])
    })

    it("stores a backend-known token with its contract's decimals, keeping the rest of the backend record", async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: usdcFromPera },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([ref(USDC)], SCOPE)

        expect(full).toHaveLength(1)
        expect(full[0]).toMatchObject({
            assetId: USDC,
            decimals: 6,
            name: 'Pera USD Coin',
            unitName: 'pUSDC',
            peraMetadata: {
                logo: 'https://pera.test/usdc.png',
                verificationTier: 'verified',
            },
        })
        expect(node).toEqual([])
    })

    it("stores a backend-known token with the backend's total supply", async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: {
                        ...usdcFromPera,
                        total: '61234567890000000',
                    },
                },
            }),
        )
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([ref(USDC)], SCOPE)

        expect(full).toHaveLength(1)
        expect(full[0]!.totalSupply.toFixed()).toBe('61234567890000000')
    })

    it("stores a contract's 0 decimals over the backend's", async () => {
        server.use(
            ...rpc({ [USDC]: { ...usdcOnChain, decimals: 0 } }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: usdcFromPera },
            }),
        )
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([ref(USDC)], SCOPE)

        expect(full[0]?.decimals).toBe(0)
    })

    it("checks every backend-known token's decimals with one Multicall3 read", async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain, [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: usdcFromPera,
                    [DAI_CAIP19]: daiFromPera,
                },
            }),
        )
        const ethCalls = recordEthCalls()
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        const reads = ethCalls.filter(calls => calls.length > 0)
        expect(reads).toHaveLength(1)
        expect(reads[0]).toHaveLength(1)
        expect(
            isAddressEqual(reads[0]![0] as `0x${string}`, MULTICALL3_ADDRESS),
        ).toBe(true)
        expect(
            Object.fromEntries(full.map(a => [a.assetId, a.decimals])),
        ).toEqual({ [USDC]: 6, [DAI]: 18 })
    })

    it('leaves a backend-known token its contract does not answer for unstored, storing the rest', async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: usdcFromPera,
                    [DAI_CAIP19]: daiFromPera,
                },
            }),
        )
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        expect(full.map(a => a.assetId)).toEqual([USDC])
    })

    it('stores no backend-known token when the node fails, and still resolves', async () => {
        server.use(
            ...evmRpcHandlers({
                rpcUrl: TEST_RPC_URL,
                responses: {
                    eth_call: new EvmRpcErrorFixture(-32_000, 'node down'),
                },
            }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: usdcFromPera },
            }),
        )
        const { persistence } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.syncAssets([ref(USDC)], SCOPE),
        ).resolves.toBeUndefined()
        expect(persistence.upsertAssets).not.toHaveBeenCalled()
    })

    it('reads on-chain the tokens the backend did not return', async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain, [DAI]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: usdcFromPera },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        expect(full.map(a => a.assetId)).toEqual([USDC])
        expect(node.map(a => a.assetId)).toEqual([DAI])
    })

    it('reads on-chain the tokens the backend answers without metadata', async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain, [DAI]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: usdcFromPera,
                    [DAI_CAIP19]: unknownAssetItem(DAI_CAIP19),
                },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        expect(full.map(a => a.assetId)).toEqual([USDC])
        expect(node.map(a => a.assetId)).toEqual([DAI])
    })

    it('stores nothing for a token whose backend row it cannot read', async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain, [DAI]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: usdcFromPera,
                    [DAI_CAIP19]: {
                        ...unknownAssetItem(DAI_CAIP19),
                        verification_tier: 'trusted',
                    },
                },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        expect(full.map(a => a.assetId)).toEqual([USDC])
        expect(node).toEqual([])
    })

    it('persists a quarantined token as suspicious with its on-chain intrinsics', async () => {
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: quarantinedDai },
            }),
        )
        const { node, full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([DAI].map(ref), SCOPE)

        expect(node).toEqual([])
        expect(full).toHaveLength(1)
        expect(full[0]).toMatchObject({
            assetId: DAI,
            decimals: 18,
            peraMetadata: { verificationTier: 'suspicious' },
        })
    })

    it('persists nothing for a quarantined token the chain cannot read', async () => {
        server.use(
            ...rpc({}),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: quarantinedDai },
            }),
        )
        const { persistence } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([DAI].map(ref), SCOPE)

        expect(persistence.upsertNodeAssets).not.toHaveBeenCalled()
        expect(persistence.upsertAssets).not.toHaveBeenCalled()
    })

    it('drops the zero address, which the backend rejects', async () => {
        const { persistence } = memoryPersistence(() => [])
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([ZERO, USDC].map(ref), SCOPE)

        expect(persistence.getStaleOrMissingAssetIds).toHaveBeenCalledWith(
            expect.objectContaining({ assetIds: [USDC] }),
        )
    })

    it('requests at most 500 ids at a time', async () => {
        const ids = Array.from(
            { length: 501 },
            (_, index) => `0x${(index + 1).toString(16).padStart(40, '0')}`,
        )
        const batchSizes: number[] = []
        server.use(
            ...rpc(
                Object.fromEntries(
                    ids.map((id, index) => [
                        getAddress(id),
                        // The last token sits in the second aggregate; its own
                        // decimals show the results pair back to the right call.
                        index === ids.length - 1
                            ? { ...usdcOnChain, decimals: 2 }
                            : usdcOnChain,
                    ]),
                ),
            ),
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, async ({ request }) => {
                const body = (await request.json()) as { ids: string[] }
                batchSizes.push(body.ids.length)
                return HttpResponse.json({
                    results: body.ids.map(id => ({
                        ...unknownAssetItem(id),
                        type: 'erc20',
                        name: 'Token',
                        unit_name: 'TKN',
                        fraction_decimals: 18,
                    })),
                })
            }),
        )
        const ethCalls = recordEthCalls()
        const { full } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets(ids.map(ref), SCOPE)

        expect(batchSizes).toEqual([500, 1])
        expect(full).toHaveLength(501)
        expect(full[0]?.decimals).toBe(6)
        expect(full[500]?.decimals).toBe(2)
        // 501 reads are two aggregates, each too big to share a request.
        expect(ethCalls.filter(calls => calls.length > 0)).toHaveLength(2)
        expect(ethCalls.flat()).toHaveLength(2)
        expect(
            ethCalls
                .flat()
                .every(to =>
                    isAddressEqual(to as `0x${string}`, MULTICALL3_ADDRESS),
                ),
        ).toBe(true)
    })

    it('makes no request when nothing is stale', async () => {
        const { persistence } = memoryPersistence(() => [])
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.syncAssets([USDC].map(ref), SCOPE)

        expect(persistence.upsertAssets).not.toHaveBeenCalled()
    })

    it('reads the chain without the assets service and leaves failed tokens out', async () => {
        server.use(...rpc({ [USDC]: usdcOnChain }))
        const { persistence, node } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(testChainContext(), ETHEREUM)

        await ops.syncAssets([USDC, DAI].map(ref), SCOPE)

        expect(node.map(a => a.assetId)).toEqual([USDC])
        expect(persistence.upsertAssets).not.toHaveBeenCalled()
    })

    it('rejects when the backend fails', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: 503 }),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(ops.syncAssets([USDC].map(ref), SCOPE)).rejects.toThrow()
    })
})

describe('spam names', () => {
    const PAWS = '✅$PAWS Token Distribution'
    const listedUsdc: WhitelistRow = {
        assetId: USDC,
        type: 'erc20',
        asset: { assetId: USDC, name: 'USD Coin', unitName: 'USDC' },
    }
    const listedTokens = async () => [listedUsdc]
    const daiNamed = (
        name: string,
        unitName: string,
        tier: 'unverified' | 'verified' = 'unverified',
    ): AssetItemResponse => ({
        ...unknownAssetItem(DAI_CAIP19),
        type: 'erc20',
        name,
        unit_name: unitName,
        fraction_decimals: 18,
        verification_tier: tier,
    })
    const adapter = (services: string[] = ['assets']) =>
        createEthereumAssetsAdapter(
            testChainContext({ services }),
            ETHEREUM,
            listedTokens,
        )

    it('flags a backend-unverified token whose name advertises a claim', async () => {
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: daiNamed(PAWS, 'PAWS') },
            }),
        )
        const { full } = memoryPersistence()

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(full).toEqual([
            expect.objectContaining({
                assetId: DAI,
                peraMetadata: expect.objectContaining({
                    verificationTier: 'suspicious',
                }),
            }),
        ])
    })

    it('never flags a backend-verified token', async () => {
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [DAI_CAIP19]: daiNamed('Claim DAI', 'DAI', 'verified'),
                },
            }),
        )
        const { full } = memoryPersistence()

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(full[0]?.peraMetadata?.verificationTier).toBe('verified')
    })

    it('flags a look-alike of a listed symbol the backend has no record of', async () => {
        server.use(
            ...rpc({
                [DAI]: { ...daiOnChain, name: 'USD Coin', symbol: 'USDC' },
            }),
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: {} }),
        )
        const { full } = memoryPersistence()

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(full[0]?.peraMetadata?.verificationTier).toBe('suspicious')
    })

    it('leaves a token the backend knows alone for sharing a listed symbol, as a bridged USDC does', async () => {
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: daiNamed('USD Coin (Arb1)', 'USDC') },
            }),
        )
        const { full } = memoryPersistence()

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(full[0]?.peraMetadata?.verificationTier).toBe('unverified')
    })

    it('leaves the listed contract itself unflagged', async () => {
        server.use(
            ...rpc({ [USDC]: usdcOnChain }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: {
                        ...unknownAssetItem(USDC_CAIP19),
                        type: 'erc20',
                        name: 'USD Coin',
                        unit_name: 'USDC',
                        fraction_decimals: 6,
                    },
                },
            }),
        )
        const { full } = memoryPersistence()

        await adapter().syncAssets([ref(USDC)], SCOPE)

        expect(full[0]?.peraMetadata?.verificationTier).toBe('unverified')
    })

    it('stores a spam-named token as suspicious without the assets service', async () => {
        server.use(
            ...rpc({ [DAI]: { ...daiOnChain, name: 'Visit t.me/s/NFT_PAWS' } }),
        )
        const { node, full } = memoryPersistence()

        await adapter([]).syncAssets([ref(DAI)], SCOPE)

        expect(node).toEqual([])
        expect(full).toEqual([
            expect.objectContaining({
                assetId: DAI,
                name: 'Visit t.me/s/NFT_PAWS',
                peraMetadata: expect.objectContaining({
                    verificationTier: 'suspicious',
                }),
            }),
        ])
    })

    it('stores an ordinary token the backend lacks as a node row only', async () => {
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: {} }),
        )
        const { node, full } = memoryPersistence()

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(full).toEqual([])
        expect(node.map(asset => asset.assetId)).toEqual([DAI])
    })

    it('clears a stored name flag once a token the backend lacks no longer matches', async () => {
        repository.stored = [
            {
                assetId: DAI,
                name: 'Old claim name',
                unitName: 'DAI',
                decimals: 18,
                creator: { address: '' },
                totalSupply: new Decimal(0),
                peraMetadata: {
                    isDeleted: false,
                    verificationTier: 'suspicious',
                    type: 'standard_asset',
                },
            } as PeraAsset,
        ]
        server.use(
            ...rpc({ [DAI]: daiOnChain }),
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: {} }),
        )
        const { full } = memoryPersistence()

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(full).toEqual([
            expect.objectContaining({
                assetId: DAI,
                name: daiOnChain.name,
                peraMetadata: expect.objectContaining({
                    verificationTier: 'unverified',
                }),
            }),
        ])
    })

    it('keeps a stored suspicious tier when the backend is out of reach, as it may be its own verdict', async () => {
        repository.stored = [
            {
                assetId: DAI,
                name: 'Dai',
                unitName: 'DAI',
                decimals: 18,
                creator: { address: '' },
                totalSupply: new Decimal(0),
                peraMetadata: {
                    isDeleted: false,
                    verificationTier: 'suspicious',
                    type: 'standard_asset',
                },
            } as PeraAsset,
        ]
        server.use(...rpc({ [DAI]: daiOnChain }))
        const { node, full } = memoryPersistence()

        await adapter([]).syncAssets([ref(DAI)], SCOPE)

        expect(full).toEqual([])
        expect(node.map(asset => asset.assetId)).toEqual([DAI])
    })

    it('judges a single token read by its symbol only when the backend has no record', async () => {
        server.use(
            ...rpc({
                [DAI]: { ...daiOnChain, name: 'USD Coin', symbol: 'USDC' },
            }),
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, assets: {} }),
        )
        memoryPersistence()

        const asset = await adapter().getAssetMetadata(ref(DAI), SCOPE)

        expect(asset.peraMetadata?.verificationTier).toBe('suspicious')
    })

    it('leaves a single token the backend knows alone for sharing a listed symbol', async () => {
        server.use(
            ...rpc({
                [DAI]: { ...daiOnChain, name: 'USD Coin', symbol: 'USDC' },
            }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: daiNamed('USD Coin (Arb1)', 'USDC') },
            }),
        )
        memoryPersistence()

        const asset = await adapter().getAssetMetadata(ref(DAI), SCOPE)

        expect(asset.peraMetadata?.verificationTier).not.toBe('suspicious')
    })

    it('leaves a single token alone for its symbol when the backend row cannot be read', async () => {
        server.use(
            ...rpc({
                [DAI]: { ...daiOnChain, name: 'USD Coin', symbol: 'USDC' },
            }),
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, () =>
                HttpResponse.json({
                    results: [{ asset_id: DAI_CAIP19, type: 'erc20' }],
                }),
            ),
        )
        const { full } = memoryPersistence()

        const asset = await adapter().getAssetMetadata(ref(DAI), SCOPE)

        expect(asset.peraMetadata?.verificationTier).not.toBe('suspicious')
        expect(full).toEqual([])
    })

    it('leaves a single token alone for its symbol when the backend request fails', async () => {
        server.use(
            ...rpc({
                [DAI]: { ...daiOnChain, name: 'USD Coin', symbol: 'USDC' },
            }),
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, () =>
                HttpResponse.json({}, { status: 503 }),
            ),
        )
        const { full } = memoryPersistence()

        const asset = await adapter().getAssetMetadata(ref(DAI), SCOPE)

        expect(asset.peraMetadata?.verificationTier).not.toBe('suspicious')
        expect(full).toEqual([])
    })

    it('re-flags a fresh cached unverified token without a network read', async () => {
        repository.stored = [
            {
                assetId: DAI,
                name: PAWS,
                unitName: 'PAWS',
                decimals: 18,
                creator: { address: '' },
                totalSupply: new Decimal(0),
                peraMetadata: {
                    isDeleted: false,
                    verificationTier: 'unverified',
                    type: 'standard_asset',
                },
            } as PeraAsset,
        ]
        const urls = recordRequests()
        const { node, full } = memoryPersistence(() => [])

        await adapter().syncAssets([ref(DAI)], SCOPE)

        expect(urls).toEqual([])
        // Only Pera's half: the chain half and its freshness stay as stored.
        expect(full).toEqual([])
        expect(node).toEqual([])
        expect(repository.pera).toEqual([
            expect.objectContaining({
                assetId: DAI,
                peraMetadata: expect.objectContaining({
                    verificationTier: 'suspicious',
                }),
            }),
        ])
    })

    it('returns a spam-named token from getAssetMetadata as suspicious', async () => {
        server.use(
            ...rpc({ [DAI]: { ...daiOnChain, name: PAWS } }),
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [DAI_CAIP19]: daiNamed(PAWS, 'PAWS') },
            }),
        )
        memoryPersistence()

        const asset = await adapter().getAssetMetadata(ref(DAI), SCOPE)

        expect(asset.peraMetadata?.verificationTier).toBe('suspicious')
    })
})

describe('prices', () => {
    const priced = (usdValue: string | null) => ({
        ...usdcFromPera,
        usd_value: usdValue,
    })
    const pricedServices = ['assets', 'prices']
    const ref = (assetId: string) => ({ chainId: 'ethereum', assetId }) as const
    const ETH = ref(ETHEREUM_NATIVE_ASSET.assetId)

    it('reads USD prices from the v4 asset items, answering null for an unpriced id', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: priced('1.000100000000000000000000'),
                    [DAI_CAIP19]: { ...priced(null), asset_id: DAI_CAIP19 },
                },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )

        const prices = await adapter.getPrices([ref(USDC), ref(DAI)], SCOPE)

        expect(
            prices.map(p => [p.assetRef.assetId, p.usdPrice?.toFixed()]),
        ).toEqual([
            [USDC, '1.0001'],
            [DAI, undefined],
        ])
        expect(prices[1].usdPrice).toBeNull()
    })

    it("returns each price's 24h move, and none where the item has none", async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: {
                        ...priced('1.000100000000000000000000'),
                        last_24_hours_usd_price_change_percentage: -1.25,
                    },
                    [DAI_CAIP19]: {
                        ...priced('1.000000000000000000000000'),
                        asset_id: DAI_CAIP19,
                        last_24_hours_usd_price_change_percentage: null,
                    },
                },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )

        const prices = await adapter.getPrices([ref(USDC), ref(DAI)], SCOPE)

        expect(
            prices.map(p => [
                p.assetRef.assetId,
                p.usdChange24hPercent?.toString(),
            ]),
        ).toEqual([
            [USDC, '-1.25'],
            [DAI, undefined],
        ])
    })

    it('prices the readable rows when another row in the request is unreadable', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [USDC_CAIP19]: priced('1.000100000000000000000000'),
                    [DAI_CAIP19]: {
                        ...priced('1.0'),
                        asset_id: DAI_CAIP19,
                    },
                },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )

        const prices = await adapter.getPrices([ref(USDC), ref(DAI)], SCOPE)

        expect(
            prices.map(p => [p.assetRef.assetId, p.usdPrice?.toFixed()]),
        ).toEqual([[USDC, '1.0001']])
    })

    it('keys a price by the ref it was asked for, whatever its address case', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: { [USDC_CAIP19]: priced('1.000100000000000000000000') },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )
        const lower = ref(USDC.toLowerCase())

        const prices = await adapter.getPrices([lower], SCOPE)

        expect(prices.map(p => p.assetRef)).toEqual([lower])
    })

    it('drops ids that are not tokens before the request', async () => {
        const requested: unknown[] = []
        server.use(
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, async ({ request }) => {
                requested.push(await request.json())
                return HttpResponse.json({
                    results: [{ ...priced('2.000000000000000000000000') }],
                })
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )

        await adapter.getPrices(
            [ref(USDC), ref(ZERO), ref('not-an-address')],
            SCOPE,
        )

        expect(requested).toEqual([{ ids: [USDC_CAIP19] }])
    })

    it.each([
        ['the prices service', ['assets']],
        ['the assets service', ['prices']],
    ])(
        'reports every id as a miss without a request on a scope without %s',
        async (_, services) => {
            const requests = recordRequests()
            const adapter = createEthereumAssetsAdapter(
                testChainContext({ services }),
                ETHEREUM,
            )

            await expect(
                adapter.getPrices([ref(USDC), ETH], SCOPE),
            ).resolves.toEqual([])
            expect(requests).toEqual([])
        },
    )

    it('reads the ETH price from its slip44 item', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                assets: {
                    [ETH_CAIP19]: {
                        ...unknownAssetItem(ETH_CAIP19),
                        usd_value: '2500.120000000000000000000000',
                    },
                },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )

        const [price] = await adapter.getPrices([ETH], SCOPE)

        expect(price?.assetRef).toEqual(ETH)
        expect(price?.usdPrice?.toFixed()).toBe('2500.12')
    })

    it('answers null for an unpriced ETH, never 0', async () => {
        server.use(...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL }))
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: pricedServices }),
            ETHEREUM,
        )

        await expect(adapter.getPrices([ETH], SCOPE)).resolves.toEqual([
            { assetRef: ETH, usdPrice: null },
        ])
    })

    it('takes at most one backend request worth of ids per price call', () => {
        expect(
            createEthereumAssetsAdapter(testChainContext(), ETHEREUM)
                .maxPriceIdsPerRequest,
        ).toBe(500)
    })
})

describe('price history', () => {
    const ETH = ref(ETHEREUM_NATIVE_ASSET.assetId)
    const point = (datetime: string, price: string) => ({ datetime, price })

    it('reads the token chart by its CAIP-19 id and period, keeping every digit', async () => {
        const urls = recordRequests()
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                charts: {
                    [USDC_CAIP19]: [
                        point(
                            '2026-10-20T15:00:00Z',
                            '0.999800000000000000000001',
                        ),
                        point(
                            '2026-10-21T14:03:11Z',
                            '1.000100000000000000000000',
                        ),
                    ],
                },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['prices'] }),
            ETHEREUM,
        )

        const points = await adapter.getPriceHistory!(
            ref(USDC),
            'one-day',
            SCOPE,
        )

        expect(
            points.map(p => [
                new Date(p.timestamp).toISOString(),
                p.usdPrice?.toFixed(),
            ]),
        ).toEqual([
            ['2026-10-20T15:00:00.000Z', '0.999800000000000000000001'],
            ['2026-10-21T14:03:11.000Z', '1.0001'],
        ])
        const params = new URL(urls[0]!).searchParams
        expect(params.get('id')).toBe(USDC_CAIP19)
        expect(params.get('period')).toBe('one-day')
    })

    it('asks for ETH by its slip44 id', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                charts: {
                    [ETH_CAIP19]: [
                        point(
                            '2026-10-21T14:03:11Z',
                            '2500.120000000000000000000000',
                        ),
                    ],
                },
            }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['prices'] }),
            ETHEREUM,
        )

        const [latest] = await adapter.getPriceHistory!(ETH, 'one-week', SCOPE)

        expect(latest?.usdPrice.toFixed()).toBe('2500.12')
    })

    it('answers no points for a token the backend has no chart for', async () => {
        server.use(...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL }))
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['prices'] }),
            ETHEREUM,
        )

        await expect(
            adapter.getPriceHistory!(ref(USDC), 'one-day', SCOPE),
        ).resolves.toEqual([])
    })

    it('rejects on any other failure, so the chart can offer a retry', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, charts: 503 }),
        )
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['prices'] }),
            ETHEREUM,
        )

        await expect(
            adapter.getPriceHistory!(ref(USDC), 'one-day', SCOPE),
        ).rejects.toThrow()
    })

    it('answers no points without a request on a scope without the prices service', async () => {
        const requests = recordRequests()
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            adapter.getPriceHistory!(ETH, 'one-day', SCOPE),
        ).resolves.toEqual([])
        expect(requests).toEqual([])
    })
})

describe('optional members', () => {
    it('declares no authorities, since ERC-20 has no freeze or clawback', () => {
        const adapter = createEthereumAssetsAdapter(
            testChainContext(),
            ETHEREUM,
        )

        expect(adapter.fetchAssetAuthorities).toBeUndefined()
    })
})

describe('search', () => {
    const listed = (
        address: string,
        name: string,
        unitName: string,
    ): WhitelistItemResponse => ({
        ...unknownAssetItem(`eip155:1/erc20:${address.toLowerCase()}`),
        type: 'erc20',
        name,
        unit_name: unitName,
        fraction_decimals: 6,
        logo: `https://pera.test/${unitName}.png`,
        is_verified: true,
        verification_tier: 'verified',
        is_swappable: true,
        is_fundable: false,
    })
    const whitelist = {
        1: [
            nativeWhitelistItem(1),
            listed(USDC, 'USD Coin', 'USDC'),
            listed(DAI, 'Dai Stablecoin', 'DAI'),
        ],
    }
    const searchWith = (
        query: string,
        { hasCollectible = false, services = ['assets'] } = {},
    ) => {
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services }),
            ETHEREUM,
        )
        return adapter.search!({ query, hasCollectible }, SCOPE)
    }

    it("lists the native coin first, then the backend's listed tokens, in one page", async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist }),
        )

        const page = await searchWith('')

        expect(page.results.map(asset => asset.assetId)).toEqual([
            ETHEREUM_NATIVE_ASSET.assetId,
            USDC,
            DAI,
        ])
        expect(page.nextCursor).toBeUndefined()
    })

    it('reads the token list once for the searches that follow within its window', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist }),
        )
        const requests = recordRequests()
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await adapter.search!({ query: 'u' }, SCOPE)
        await adapter.search!({ query: 'us' }, SCOPE)
        await adapter.search!({ query: 'usd' }, SCOPE)

        expect(requests).toHaveLength(1)
    })

    it('searches the token list it was handed, which account sync shares', async () => {
        const requests = recordRequests()
        const listedTokens = vi.fn(async () => [
            {
                assetId: DAI,
                type: 'erc20' as const,
                asset: {
                    assetId: DAI,
                    name: 'Dai Stablecoin',
                    unitName: 'DAI',
                },
            },
        ])
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
            listedTokens,
        )

        const page = await adapter.search!({ query: 'dai' }, SCOPE)

        expect(page.results.map(asset => asset.assetId)).toEqual([DAI])
        expect(listedTokens).toHaveBeenCalledWith(SCOPE)
        expect(requests).toEqual([])
    })

    it('matches the name or symbol whatever the case', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist }),
        )

        const byName = await searchWith('stablecoin')
        const bySymbol = await searchWith(' eth ')

        expect(byName.results.map(asset => asset.assetId)).toEqual([DAI])
        expect(bySymbol.results.map(asset => asset.assetId)).toEqual([
            ETHEREUM_NATIVE_ASSET.assetId,
        ])
    })

    it('matches a contract address by its start, whatever the case', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist }),
        )

        const full = await searchWith(USDC.toLowerCase())
        const prefix = await searchWith('0x6b17')
        const middle = await searchWith('6eb48')

        expect(full.results.map(asset => asset.assetId)).toEqual([USDC])
        expect(prefix.results.map(asset => asset.assetId)).toEqual([DAI])
        expect(middle.results).toEqual([])
    })

    it('names the native coin from the chain, not the token list', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                whitelist: {
                    1: [{ ...nativeWhitelistItem(1), name: 'Ethereum' }],
                },
            }),
        )

        const page = await searchWith('')

        expect(page.results[0]).toMatchObject({
            name: ETHEREUM_NATIVE_ASSET.name,
            unitName: ETHEREUM_NATIVE_ASSET.unitName,
        })
    })

    it('reads a pasted contract address the list lacks from the chain', async () => {
        const UNLISTED = '0x00000000000000000000000000000000000000Ab'
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist }),
            ...rpc({
                [getAddress(UNLISTED)]: {
                    name: 'Fresh Token',
                    symbol: 'FRSH',
                    decimals: 8,
                    totalSupply: 10n ** 12n,
                    balances: {},
                },
            }),
        )

        const page = await searchWith(UNLISTED.toLowerCase())

        expect(page.results).toEqual([
            expect.objectContaining({
                assetId: getAddress(UNLISTED),
                unitName: 'FRSH',
                peraMetadata: expect.objectContaining({
                    verificationTier: 'unverified',
                }),
            }),
        ])
    })

    it('reports a pasted quarantined address as suspicious, caching nothing', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                whitelist: {
                    1: [
                        nativeWhitelistItem(1),
                        listed(USDC, 'USD Coin', 'USDC'),
                    ],
                },
                assets: { [DAI_CAIP19]: quarantinedDai },
            }),
            ...rpc({ [DAI]: daiOnChain }),
        )
        const { node, full } = memoryPersistence()

        const page = await searchWith(DAI.toLowerCase())

        expect(page.results).toEqual([
            expect.objectContaining({
                assetId: DAI,
                peraMetadata: expect.objectContaining({
                    verificationTier: 'suspicious',
                }),
            }),
        ])
        expect(node).toEqual([])
        expect(full).toEqual([])
    })

    it('finds nothing for a pasted address that is not a token', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist }),
            ...rpc({}),
        )

        const page = await searchWith(
            '0x00000000000000000000000000000000000000cd',
        )

        expect(page.results).toEqual([])
    })

    it('finds nothing for an NFT search, without a request', async () => {
        const requests = recordRequests()

        const page = await searchWith('', { hasCollectible: true })

        expect(page).toEqual({ results: [], nextCursor: undefined })
        expect(requests).toEqual([])
    })

    it('rejects as unavailable without the assets service, without a request', async () => {
        const requests = recordRequests()

        await expect(
            searchWith('usd', { services: [] }),
        ).rejects.toBeInstanceOf(PeraServiceUnavailableError)
        expect(requests).toEqual([])
    })

    it('rejects when the backend fails', async () => {
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, whitelist: 503 }),
        )

        await expect(searchWith('usd')).rejects.toThrow()
    })

    it('rejects a scope on another chain before any request', async () => {
        const requests = recordRequests()
        const adapter = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            adapter.search!(
                { query: 'usd' },
                { chainId: 'algorand', networkId: 'mainnet' },
            ),
        ).rejects.toThrow()
        expect(requests).toEqual([])
    })
})

describe('fetchOnChainTotalSupply', () => {
    it("reads a token's supply from the contract alone", async () => {
        server.use(
            ...evmRpcHandlers({
                rpcUrl: TEST_RPC_URL,
                responses: {
                    eth_call: erc20CallResponder({
                        [USDC]: {
                            name: 'USD Coin',
                            symbol: 'USDC',
                            decimals: 6,
                            totalSupply: 61_234_567_890_000_000n,
                        },
                    }),
                },
            }),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: [] }),
            ETHEREUM,
        )

        const supply = await ops.fetchOnChainTotalSupply!(ref(USDC), SCOPE)

        expect(supply.toFixed()).toBe('61234567890000000')
    })

    it('has no contract to read for the native coin, and no request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: [] }),
            ETHEREUM,
        )

        const supply = await ops.fetchOnChainTotalSupply!(
            ref(ETHEREUM_NATIVE_ASSET.assetId),
            SCOPE,
        )

        expect(supply.isZero()).toBe(true)
        expect(requests).toEqual([])
    })

    it('rejects a ref on another chain before any request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: [] }),
            ETHEREUM,
        )

        await expect(
            ops.fetchOnChainTotalSupply!(
                { chainId: 'algorand', assetId: '31566704' },
                SCOPE,
            ),
        ).rejects.toThrow('Not an asset on Ethereum')
        expect(requests).toEqual([])
    })
})

describe('foreign scopes and refs', () => {
    const ALGORAND_SCOPE: ChainScope = {
        chainId: 'algorand',
        networkId: 'mainnet',
    }

    it('rejects the native ref on another chain without a request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )
        const native = ref(ETHEREUM_NATIVE_ASSET.assetId)

        await expect(
            ops.getAssetMetadata(native, ALGORAND_SCOPE),
        ).rejects.toThrow()
        await expect(
            ops.fetchOnChainAsset(native, ALGORAND_SCOPE),
        ).rejects.toThrow()
        expect(requests).toEqual([])
    })

    it('rejects a ref on another chain before any request', async () => {
        const requests = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )
        const algorandRef: AssetRef = {
            chainId: 'algorand',
            assetId: '31566704',
        }

        await expect(ops.syncAssets([algorandRef], SCOPE)).rejects.toThrow(
            'Not an asset on Ethereum',
        )
        await expect(ops.getAssetMetadata(algorandRef, SCOPE)).rejects.toThrow(
            'Not an asset on Ethereum',
        )
        expect(requests).toEqual([])
        expect(getStaleOrMissingAssetIds).not.toHaveBeenCalled()
    })
})

describe('NFTs', () => {
    const BAYC = '0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d'
    const APE = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D/1234'
    const ERC721_ID = `eip155:1/erc721:${BAYC}/1234`
    const ERC1155_ID = `eip155:1/erc1155:${BAYC}/1234`
    const nftServices = ['assets', 'prices', 'nfts']

    const recordNftIds = (): string[][] => {
        const asked: string[][] = []
        server.events.on('request:start', async ({ request }) => {
            if (!request.url.endsWith('/api/v4/nfts/')) return
            const { ids } = (await request.clone().json()) as { ids: string[] }
            asked.push(ids)
        })
        return asked
    }

    it('asks for both standards when nothing is cached, and stores the answer', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                nfts: { [ERC721_ID]: evmNftItem() },
            }),
        )
        const asked = recordNftIds()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        const asset = await ops.getAssetMetadata(ref(APE), SCOPE)

        expect(asked).toEqual([[ERC721_ID, ERC1155_ID]])
        expect(asset).toMatchObject({
            assetId: APE,
            peraMetadata: { type: 'collectible', isUnique: true },
        })
        expect(repository.full.map(a => a.assetId)).toEqual([APE])
    })

    it("asks for the cached row's standard only", async () => {
        repository.cached = {
            assetId: APE,
            decimals: 0,
            creator: { address: BAYC },
            totalSupply: ETHEREUM_NATIVE_ASSET.totalSupply,
            peraMetadata: {
                isDeleted: false,
                verificationTier: 'verified',
                collectible: { standard: 'erc1155' },
            },
        }
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                nfts: {
                    [ERC1155_ID]: evmNftItem({
                        asset_id: ERC1155_ID,
                        standard: 'erc1155',
                    }),
                },
            }),
        )
        const asked = recordNftIds()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        const asset = await ops.getAssetMetadata(ref(APE), SCOPE)

        expect(asked).toEqual([[ERC1155_ID]])
        expect(asset.peraMetadata?.isUnique).toBe(false)
    })

    it('takes the described ERC-1155 answer over the blank ERC-721 one, and stores it', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                nfts: {
                    [ERC1155_ID]: evmNftItem({
                        asset_id: ERC1155_ID,
                        standard: 'erc1155',
                    }),
                },
            }),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        const asset = await ops.getAssetMetadata(ref(APE), SCOPE)

        expect(asset.peraMetadata).toMatchObject({
            isUnique: false,
            collectible: { standard: 'erc1155', title: 'Bored Ape #1234' },
        })
        expect(repository.full).toHaveLength(1)
    })

    it('keeps the cached row when the backend answers blank for both standards', async () => {
        const cached: PeraAsset = {
            assetId: APE,
            name: 'Stored ape',
            decimals: 0,
            creator: { address: BAYC },
            totalSupply: ETHEREUM_NATIVE_ASSET.totalSupply,
        }
        repository.cached = cached
        server.use(...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL }))
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(APE), SCOPE)).resolves.toBe(
            cached,
        )
        expect(repository.full).toEqual([])
    })

    it('falls back to the cached row when the backend fails', async () => {
        const cached: PeraAsset = {
            assetId: APE,
            name: 'Stored ape',
            decimals: 0,
            creator: { address: BAYC },
            totalSupply: ETHEREUM_NATIVE_ASSET.totalSupply,
        }
        repository.cached = cached
        server.use(
            ...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL, nfts: 502 }),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(APE), SCOPE)).resolves.toBe(
            cached,
        )
    })

    it('rejects an NFT neither the backend nor the cache knows', async () => {
        server.use(...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL }))
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        await expect(ops.getAssetMetadata(ref(APE), SCOPE)).rejects.toThrow()
    })

    describe('findCollectibleMetadata', () => {
        it('resolves the NFT the backend knows, and stores it', async () => {
            server.use(
                ...peraEvmAssetHandlers({
                    baseUrl: TEST_PERA_URL,
                    nfts: { [ERC721_ID]: evmNftItem() },
                }),
            )
            const ops = createEthereumAssetsAdapter(
                testChainContext({ services: nftServices }),
                ETHEREUM,
            )

            const asset = await ops.findCollectibleMetadata!(ref(APE), SCOPE)

            expect(asset?.assetId).toBe(APE)
            expect(repository.full.map(a => a.assetId)).toEqual([APE])
        })

        it('settles on null for an NFT neither the backend nor the cache knows', async () => {
            server.use(...peraEvmAssetHandlers({ baseUrl: TEST_PERA_URL }))
            const ops = createEthereumAssetsAdapter(
                testChainContext({ services: nftServices }),
                ETHEREUM,
            )

            await expect(
                ops.findCollectibleMetadata!(ref(APE), SCOPE),
            ).resolves.toBeNull()
        })

        it('settles on null without a request on a scope with no NFT service', async () => {
            const urls = recordRequests()
            const ops = createEthereumAssetsAdapter(
                testChainContext({ services: ['assets', 'prices'] }),
                ETHEREUM,
            )

            await expect(
                ops.findCollectibleMetadata!(ref(APE), SCOPE),
            ).resolves.toBeNull()
            expect(urls).toEqual([])
        })

        it('settles on null for an id that is not an NFT', async () => {
            const ops = createEthereumAssetsAdapter(
                testChainContext({ services: nftServices }),
                ETHEREUM,
            )

            await expect(
                ops.findCollectibleMetadata!(ref(BAYC), SCOPE),
            ).resolves.toBeNull()
        })
    })

    it('never reads an NFT as an ERC-20 or prices it', async () => {
        const urls = recordRequests()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: nftServices }),
            ETHEREUM,
        )

        await expect(ops.fetchOnChainAsset(ref(APE), SCOPE)).rejects.toThrow()
        await expect(ops.getPrices([ref(APE)], SCOPE)).resolves.toEqual([])
        await ops.syncAssets([ref(APE)], SCOPE)

        expect(urls).toEqual([])
    })
})

// The same code serves every EVM chain, so what a tester sees on Base is what
// each of these reads off the wire: the chain's own EIP-155 id in the path, and
// the backend's refusal told apart from a build with no assets service.
describe('token search', () => {
    const SERVICES = ['assets', 'tokenSearch']
    const BASE_USDC = `eip155:8453/erc20:${USDC.toLowerCase()}`
    const searchWith = (
        params: { query: string; cursor?: string },
        services = SERVICES,
    ) =>
        createEthereumAssetsAdapter(testChainContext({ services }), ETHEREUM)
            .search!(params, SCOPE)
    const searchRequests = (urls: string[]) =>
        urls
            .map(url => new URL(url))
            .filter(url => url.pathname === TOKEN_SEARCH_PATH)
            .map(url => Object.fromEntries(url.searchParams))

    it("pages the backend's search on the chain, with each result's tier", async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                tokenSearch: [
                    [
                        { ...unknownAssetItem(ETH_CAIP19), name: 'Ether' },
                        usdcFromPera,
                    ],
                    [
                        {
                            ...daiFromPera,
                            verification_tier: 'unverified',
                        },
                    ],
                ],
            }),
        )
        const urls = recordRequests()

        const first = await searchWith({ query: ' usd ' })
        const second = await searchWith({
            query: ' usd ',
            cursor: first.nextCursor,
        })

        expect(first.results).toEqual([
            expect.objectContaining({
                assetId: ETHEREUM_NATIVE_ASSET.assetId,
                name: ETHEREUM_NATIVE_ASSET.name,
                unitName: ETHEREUM_NATIVE_ASSET.unitName,
            }),
            expect.objectContaining({
                assetId: USDC,
                name: 'Pera USD Coin',
                peraMetadata: expect.objectContaining({
                    verificationTier: 'verified',
                    logo: 'https://pera.test/usdc.png',
                }),
            }),
        ])
        expect(first.nextCursor).toBe('search-1')
        expect(second).toEqual({
            results: [
                expect.objectContaining({
                    assetId: DAI,
                    peraMetadata: expect.objectContaining({
                        verificationTier: 'unverified',
                    }),
                }),
            ],
            nextCursor: undefined,
        })
        expect(searchRequests(urls)).toEqual([
            { q: 'usd', chains: 'eip155:1' },
            { q: 'usd', chains: 'eip155:1', cursor: 'search-1' },
        ])
    })

    it('drops an item of another chain or one this client cannot read', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                tokenSearch: [
                    [
                        { ...usdcFromPera, asset_id: BASE_USDC },
                        {
                            ...daiFromPera,
                            verification_tier: 'trusted',
                        } as unknown as AssetItemResponse,
                        usdcFromPera,
                    ],
                ],
            }),
        )

        const page = await searchWith({ query: 'usd' })

        expect(page.results.map(asset => asset.assetId)).toEqual([USDC])
    })

    it.each([
        ['an empty query', ''],
        ['a single character', 'u'],
        ['a query over 100 code points', '🪙'.repeat(101)],
        ['a query containing NUL', 'us\u0000dc'],
        ['an address', USDC.toLowerCase()],
        ['the start of an address', '0x6b17'],
    ])('answers %s from the token list, without a search', async (_, query) => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                whitelist: { 1: [nativeWhitelistItem(1)] },
                tokenSearch: 500,
            }),
            ...rpc({ [USDC]: usdcOnChain }),
        )
        const urls = recordRequests()

        await searchWith({ query })

        expect(searchRequests(urls)).toEqual([])
    })

    it('filters the token list when the build lists no token search for the chain', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                tokenSearch: 500,
            }),
        )
        const urls = recordRequests()

        const page = await searchWith({ query: 'eth' }, ['assets'])

        expect(page.results.map(asset => asset.assetId)).toEqual([
            ETHEREUM_NATIVE_ASSET.assetId,
        ])
        expect(searchRequests(urls)).toEqual([])
    })

    it('rejects when the search fails', async () => {
        server.use(
            ...peraEvmAssetHandlers({
                baseUrl: TEST_PERA_URL,
                tokenSearch: 503,
            }),
        )

        await expect(searchWith({ query: 'usd' })).rejects.toThrow()
    })

    describe('across chains', () => {
        const BASE = EVM_TEST_CHAINS.find(chain => chain.row.id === 'base')!
        const searchOn = (chain: typeof ETHEREUM) =>
            createEthereumAssetsAdapter(
                testChainContext({ services: SERVICES, chain }),
                chain,
            ).search!({ query: 'usd' }, evmScopeOf(chain, 'mainnet'))
        const answerSearch = (
            answer: (chains: string) => Response,
        ): string[] => {
            const asked: string[] = []
            server.use(
                http.get(
                    `${TEST_PERA_URL}${TOKEN_SEARCH_PATH}`,
                    ({ request }) => {
                        const chains =
                            new URL(request.url).searchParams.get('chains') ??
                            ''
                        asked.push(chains)
                        return answer(chains)
                    },
                ),
            )
            return asked
        }

        it('asks once for the chains of a deployment searched together, each keeping its own items', async () => {
            const asked = answerSearch(() =>
                HttpResponse.json({
                    next: 'search-1',
                    previous: null,
                    results: [
                        usdcFromPera,
                        { ...usdcFromPera, asset_id: BASE_USDC },
                    ],
                }),
            )

            const [onEthereum, onBase] = await Promise.all([
                searchOn(ETHEREUM),
                searchOn(BASE),
            ])

            expect(asked).toEqual(['eip155:1,eip155:8453'])
            expect(onEthereum.results.map(asset => asset.assetId)).toEqual([
                USDC,
            ])
            expect(onBase.results.map(asset => asset.assetId)).toEqual([USDC])
            expect(onBase.nextCursor).toBe('search-1')
        })

        it('asks each chain alone after a refusal, so only the refused chain reads as refused', async () => {
            const { resetPeraScopeRefusals } =
                await import('@perawallet/wallet-core-config')
            const asked = answerSearch(chains =>
                chains.includes('eip155:8453')
                    ? HttpResponse.json(
                          { error: 'Chain refused', code: 'unknown_chain' },
                          { status: 422 },
                      )
                    : HttpResponse.json({
                          next: null,
                          previous: null,
                          results: [usdcFromPera],
                      }),
            )

            try {
                const [onEthereum, onBase] = await Promise.allSettled([
                    searchOn(ETHEREUM),
                    searchOn(BASE),
                ])

                expect(asked[0]).toBe('eip155:1,eip155:8453')
                expect(asked.slice(1).sort()).toEqual([
                    'eip155:1',
                    'eip155:8453',
                ])
                expect(onEthereum).toEqual({
                    status: 'fulfilled',
                    value: expect.objectContaining({
                        results: [expect.objectContaining({ assetId: USDC })],
                    }),
                })
                expect(onBase.status).toBe('rejected')
                expect(
                    isChainRefusedError(
                        (onBase as PromiseRejectedResult).reason,
                    ),
                ).toBe(true)
            } finally {
                resetPeraScopeRefusals()
            }
        })
    })
})

describe('search on every EVM chain and network', () => {
    const NETWORKS = EVM_TEST_CHAINS.flatMap(chain =>
        (['mainnet', 'testnet'] as const).map(
            tier => [`${chain.row.id} ${tier}`, chain, tier] as const,
        ),
    )
    const tokenListPath = `${TEST_PERA_URL}/api/v3/evm/:chainId/tokens/`

    it.each(NETWORKS)(
        '%s: reads its own token list by EIP-155 id and filters it as Ethereum does',
        async (_network, chain, tier) => {
            const scope = evmScopeOf(chain, tier)
            const eip155Id = eip155IdOf(chain, tier)
            const requested: string[] = []
            server.use(
                http.get(tokenListPath, ({ params }) => {
                    requested.push(String(params.chainId))
                    return HttpResponse.json({
                        results: [
                            nativeWhitelistItem(eip155Id),
                            {
                                ...unknownAssetItem(
                                    `eip155:${eip155Id}/erc20:${DAI.toLowerCase()}`,
                                ),
                                type: 'erc20',
                                name: 'Dai Stablecoin',
                                unit_name: 'DAI',
                                fraction_decimals: 18,
                                is_swappable: true,
                                is_fundable: false,
                            },
                        ],
                    })
                }),
            )
            const adapter = createEthereumAssetsAdapter(
                testChainContext({ services: ['assets'], chain }),
                chain,
            )

            const page = await adapter.search!(
                { query: 'dai', hasCollectible: false },
                scope,
            )

            expect(requested).toEqual([String(eip155Id)])
            expect(page.results.map(asset => asset.assetId)).toEqual([DAI])
        },
    )

    it.each(
        NETWORKS.flatMap(network =>
            (['chain_not_enabled', 'unknown_chain'] as const).map(
                code => [...network, code] as const,
            ),
        ),
    )(
        '%s: a 422 %s rejects as a chain refusal, which Add Asset words as not listed',
        async (_network, chain, tier, code) => {
            server.use(
                http.get(tokenListPath, () =>
                    HttpResponse.json(
                        { error: 'Chain refused', code },
                        { status: 422 },
                    ),
                ),
            )
            const adapter = createEthereumAssetsAdapter(
                testChainContext({ services: ['assets'], chain }),
                chain,
            )

            const error = await adapter.search!(
                { query: '', hasCollectible: false },
                evmScopeOf(chain, tier),
            ).catch((caught: unknown) => caught)

            expect(isChainRefusedError(error)).toBe(true)
            expect(isAssetSearchUnavailableError(error)).toBe(true)
        },
    )

    it.each(NETWORKS)(
        '%s: a scope its deployment refuses asks nothing and rejects as a chain refusal',
        async (_network, chain, tier) => {
            const requested: string[] = []
            server.use(
                http.get(tokenListPath, ({ params }) => {
                    requested.push(String(params.chainId))
                    return HttpResponse.json({ results: [] })
                }),
            )
            const adapter = createEthereumAssetsAdapter(
                testChainContext({ chain, isChainRefused: true }),
                chain,
            )

            const error = await adapter.search!(
                { query: '', hasCollectible: false },
                evmScopeOf(chain, tier),
            ).catch((caught: unknown) => caught)

            expect(isChainRefusedError(error)).toBe(true)
            expect(isAssetSearchUnavailableError(error)).toBe(true)
            expect(requested).toEqual([])
        },
    )

    it.each(NETWORKS)(
        '%s: a build listing no assets service asks nothing and rejects as a missing service, which keeps the default copy',
        async (_network, chain, tier) => {
            const requested: string[] = []
            server.use(
                http.get(tokenListPath, ({ params }) => {
                    requested.push(String(params.chainId))
                    return HttpResponse.json({ results: [] })
                }),
            )
            const adapter = createEthereumAssetsAdapter(
                testChainContext({ services: [], chain }),
                chain,
            )

            const error = await adapter.search!(
                { query: '', hasCollectible: false },
                evmScopeOf(chain, tier),
            ).catch((caught: unknown) => caught)

            expect(error).toBeInstanceOf(PeraServiceUnavailableError)
            expect(isChainRefusedError(error)).toBe(false)
            expect(isAssetSearchUnavailableError(error)).toBe(true)
            expect(requested).toEqual([])
        },
    )
})

describe('fetchAssetVerdicts', () => {
    beforeEach(async () => {
        const { resetPeraScopeRefusals } =
            await import('@perawallet/wallet-core-config')
        resetPeraScopeRefusals()
    })

    it("answers each token's tier from the backend alone, keyed by the caller's id, and stores nothing", async () => {
        const requested: unknown[] = []
        server.use(
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, async ({ request }) => {
                requested.push(await request.json())
                return HttpResponse.json({
                    results: [usdcFromPera, unknownAssetItem(DAI_CAIP19)],
                })
            }),
        )
        const ethCalls = recordEthCalls()
        const { full, node } = memoryPersistence()
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const verdicts = await ops.fetchAssetVerdicts!(
            [USDC.toLowerCase(), DAI].map(ref),
            SCOPE,
        )

        expect([...verdicts!]).toEqual([
            [USDC.toLowerCase(), { verificationTier: 'verified' }],
        ])
        expect(requested).toEqual([{ ids: [USDC_CAIP19, DAI_CAIP19] }])
        expect(ethCalls).toEqual([])
        expect(full).toEqual([])
        expect(node).toEqual([])
    })

    it('answers a quarantined token as suspicious', async () => {
        server.use(
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, () =>
                HttpResponse.json({ results: [quarantinedDai] }),
            ),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const verdicts = await ops.fetchAssetVerdicts!([ref(DAI)], SCOPE)

        expect(verdicts?.get(DAI)).toEqual({ verificationTier: 'suspicious' })
    })

    it('marks an NFT a collectible without asking', async () => {
        const requested: unknown[] = []
        server.use(
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, ({ request }) => {
                requested.push(request.url)
                return HttpResponse.json({ results: [] })
            }),
        )
        const nftId = `${DAI}/7`
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const verdicts = await ops.fetchAssetVerdicts!([ref(nftId)], SCOPE)

        expect(verdicts?.get(nftId)).toEqual({ type: 'collectible' })
        expect(requested).toEqual([])
    })

    it('answers null, asking nothing, on a scope without the assets service', async () => {
        const requested: unknown[] = []
        server.use(
            http.post(`${TEST_PERA_URL}${ASSETS_PATH}`, ({ request }) => {
                requested.push(request.url)
                return HttpResponse.json({ results: [] })
            }),
        )
        const ops = createEthereumAssetsAdapter(
            testChainContext({ services: [] }),
            ETHEREUM,
        )

        expect(await ops.fetchAssetVerdicts!([ref(DAI)], SCOPE)).toBeNull()
        expect(requested).toEqual([])
    })
})
