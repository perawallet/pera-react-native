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

import { afterEach, describe, expect, test, vi } from 'vitest'
import type {
    ChainScope,
    NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import type { getConfig } from '../main'

type NetworkConfigModule = typeof import('../network-config')

// Every value below is a literal: the point of this file is to notice when the
// generated table resolves a scope differently.
const loadNetworkConfig = async (
    overrides: Parameters<typeof getConfig>[0],
): Promise<NetworkConfigModule> => {
    vi.resetModules()
    vi.doMock('../main', async () => {
        const actual =
            await vi.importActual<typeof import('../main')>('../main')
        return { ...actual, config: actual.getConfig(overrides) }
    })
    return import('../network-config')
}

afterEach(() => {
    vi.doUnmock('../main')
    vi.resetModules()
})

const readChain = (api: NetworkConfigModule, scope: ChainScope) => {
    try {
        return api.getChainConfig(scope)
    } catch (error) {
        return (error as Error).name
    }
}

const readScope = (api: NetworkConfigModule, scope: ChainScope) => ({
    scope: `${scope.chainId}/${scope.networkId}`,
    chain: readChain(api, scope),
    explorerUrl: api.getExplorerUrl(scope),
    deployment: api.peraDeploymentOf(scope),
    peraServices: api.getPeraServicesConfig(scope),
    services: [...api.peraServicesFor(scope)],
})

const EVERY_SERVICE = [
    'accounts',
    'assets',
    'prices',
    'history',
    'devices',
    'notifications',
    'blockFollowing',
    'nfts',
    'contracts',
    'simulations',
    'approvals',
    'tokenSearch',
]

const NO_PERA_SERVICES = {
    backendUrl: '',
    bidaliBaseUrl: '',
    bidaliApiKey: '',
    baanxBaseUrl: '',
    baanxClientKey: '',
    baanxTenantId: '',
}

type Deployment = 'live' | 'developer'

type AlgorandValues = {
    algodUrl: string
    indexerUrl: string
    genesisHash: string
    explorerUrl: string
    algodToken: string
    indexerToken: string
    dispenserUrl: string
}

const algorandRow = (
    networkId: NetworkId,
    genesisId: string,
    values: AlgorandValues,
    deployment?: Deployment,
    peraServices = NO_PERA_SERVICES,
) => ({
    scope: `algorand/${networkId}`,
    chain: {
        endpoints: {
            algod: values.algodUrl ? [values.algodUrl] : [],
            indexer: values.indexerUrl ? [values.indexerUrl] : [],
        },
        explorerUrl: values.explorerUrl,
        dispenserUrl: values.dispenserUrl,
        params: {
            genesisHash: values.genesisHash,
            genesisId,
            algodToken: values.algodToken,
            indexerToken: values.indexerToken,
        },
    },
    explorerUrl: values.explorerUrl || undefined,
    deployment,
    peraServices,
    services: deployment ? EVERY_SERVICE : [],
})

const CUSTOM_ROW = algorandRow('custom', '', {
    algodUrl: '',
    indexerUrl: '',
    genesisHash: '',
    explorerUrl: '',
    algodToken: '',
    indexerToken: '',
    dispenserUrl: '',
})

const BETANET: AlgorandValues = {
    algodUrl: 'https://betanet-api.algonode.cloud',
    indexerUrl: 'https://betanet-idx.algonode.cloud',
    genesisHash: 'mFgazF+2uRS1tMiL9dsj01hJGySEmPN28B/TjjvpVW0=',
    explorerUrl: 'https://lora.algokit.io/betanet',
    algodToken: '',
    indexerToken: '',
    dispenserUrl: 'https://lora.algokit.io/betanet/fund/',
}

const MAINNET: AlgorandValues = {
    algodUrl: 'https://mainnet-api.algonode.cloud',
    indexerUrl: 'https://mainnet-idx.algonode.cloud',
    genesisHash: 'wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=',
    explorerUrl: 'https://explorer.perawallet.app',
    algodToken: '',
    indexerToken: '',
    dispenserUrl: '',
}

const TESTNET: AlgorandValues = {
    algodUrl: 'https://testnet-api.algonode.cloud',
    indexerUrl: 'https://testnet-idx.algonode.cloud',
    genesisHash: 'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
    explorerUrl: 'https://testnet.explorer.perawallet.app',
    algodToken: '',
    indexerToken: '',
    dispenserUrl: 'https://lora.algokit.io/testnet/fund/',
}

const LIVE_DEPLOYMENT = {
    backendUrl: 'https://mainnet.staging.api.perawallet.app',
    bidaliBaseUrl: 'https://commerce.bidali.com/dapp',
    bidaliApiKey: '',
    baanxBaseUrl: 'https://api.baanx.com',
    baanxClientKey: '',
    baanxTenantId: '',
}

const DEVELOPER_DEPLOYMENT = {
    backendUrl: 'https://testnet.staging.api.perawallet.app',
    bidaliBaseUrl: 'https://commerce.staging.bidali.com/dapp',
    bidaliApiKey: '',
    baanxBaseUrl: 'https://dev.api.baanx.com',
    baanxClientKey: '',
    baanxTenantId: 'perawallet',
}

const EVM_NETWORKS = [
    ['ethereum', 'mainnet', 'https://etherscan.io'],
    ['ethereum', 'sepolia', 'https://sepolia.etherscan.io'],
    ['base', 'mainnet', 'https://basescan.org'],
    ['base', 'sepolia', 'https://sepolia.basescan.org'],
    ['bsc', 'mainnet', 'https://bscscan.com'],
    ['bsc', 'testnet', 'https://testnet.bscscan.com'],
    ['arbitrum', 'mainnet', 'https://arbiscan.io'],
    ['arbitrum', 'sepolia', 'https://sepolia.arbiscan.io'],
    ['avalanche', 'mainnet', 'https://snowtrace.io'],
    ['avalanche', 'fuji', 'https://testnet.snowtrace.io'],
    ['polygon', 'mainnet', 'https://polygonscan.com'],
    ['polygon', 'amoy', 'https://amoy.polygonscan.com'],
    ['optimism', 'mainnet', 'https://optimistic.etherscan.io'],
    ['optimism', 'sepolia', 'https://sepolia-optimism.etherscan.io'],
] as const

type EvmValues = {
    rpcUrls: string[]
    services: string[]
    deployment?: Deployment
    backendUrl?: string
}

const evmRow = (
    [chainId, networkId, explorerUrl]: (typeof EVM_NETWORKS)[number],
    { rpcUrls, services, deployment, backendUrl = '' }: EvmValues,
) => ({
    scope: `${chainId}/${networkId}`,
    chain:
        rpcUrls.length === 0
            ? 'UnconfiguredScopeError'
            : {
                  endpoints: { rpc: rpcUrls },
                  explorerUrl,
                  dispenserUrl: '',
                  params: {},
              },
    explorerUrl,
    deployment,
    peraServices: { ...NO_PERA_SERVICES, backendUrl },
    services,
})

const evmKey = (chainId: string, networkId: string, field: string): string =>
    `${chainId}${networkId.charAt(0).toUpperCase()}${networkId.slice(1)}${field}`

const rpcUrlsOf = (chainId: string, networkId: string): string[] => [
    `https://rpc.example/${chainId}/${networkId}`,
]

const readScopes = (api: NetworkConfigModule) =>
    api.configuredScopes().map(scope => readScope(api, scope))

const readEndpoints = (api: NetworkConfigModule) =>
    Object.fromEntries(
        [...new Set(api.configuredScopes().map(scope => scope.chainId))].map(
            chainId => [chainId, api.chainEndpointsFor(chainId)],
        ),
    )

const expectedEndpoints = (
    rpcUrls: (chainId: string, networkId: string) => string[],
) =>
    EVM_NETWORKS.reduce<Record<string, Record<string, string[]>>>(
        (byChain, [chainId, networkId]) => {
            const urls = rpcUrls(chainId, networkId)
            byChain[chainId] = {
                ...byChain[chainId],
                ...(urls.length > 0 && { [networkId]: urls }),
            }
            return byChain
        },
        { algorand: {} },
    )

describe('resolved scopes in a development build', () => {
    test('resolves all 18 scopes from the committed defaults, in order', async () => {
        const api = await loadNetworkConfig({})

        expect(readScopes(api)).toEqual([
            algorandRow(
                'mainnet',
                'mainnet-v1.0',
                MAINNET,
                'live',
                LIVE_DEPLOYMENT,
            ),
            algorandRow(
                'testnet',
                'testnet-v1.0',
                TESTNET,
                'developer',
                DEVELOPER_DEPLOYMENT,
            ),
            algorandRow('betanet', 'betanet-v1.0', BETANET),
            CUSTOM_ROW,
            ...EVM_NETWORKS.map(network =>
                evmRow(network, { rpcUrls: [], services: [] }),
            ),
        ])
        expect(readEndpoints(api)).toStrictEqual(expectedEndpoints(() => []))
    })
})

describe('resolved scopes in a staging build', () => {
    // Fuji keeps its services with no RPC URL, and OP Sepolia the reverse.
    const rpcUrls = (chainId: string, networkId: string): string[] =>
        networkId === 'fuji' ? [] : rpcUrlsOf(chainId, networkId)

    const servicesOf = (chainId: string, networkId: string): string[] => {
        if (chainId === 'optimism' && networkId === 'sepolia') return []
        return networkId === 'mainnet' ? ['prices', 'history'] : ['prices']
    }

    test('resolves all 18 scopes', async () => {
        const api = await loadNetworkConfig({
            appEnvironment: 'staging',
            algodApiKey: 'algod-key',
            indexerApiKey: 'indexer-key',
            ...Object.fromEntries(
                EVM_NETWORKS.flatMap(([chainId, networkId]) => [
                    [
                        evmKey(chainId, networkId, 'RpcUrl'),
                        rpcUrls(chainId, networkId),
                    ],
                    [
                        evmKey(chainId, networkId, 'PeraServices'),
                        servicesOf(chainId, networkId),
                    ],
                ]),
            ),
        })
        const tokens = {
            algodToken: 'algod-key',
            indexerToken: 'indexer-key',
        }

        expect(readScopes(api)).toEqual([
            algorandRow(
                'mainnet',
                'mainnet-v1.0',
                { ...MAINNET, ...tokens },
                'live',
                LIVE_DEPLOYMENT,
            ),
            algorandRow(
                'testnet',
                'testnet-v1.0',
                { ...TESTNET, ...tokens },
                'developer',
                DEVELOPER_DEPLOYMENT,
            ),
            algorandRow('betanet', 'betanet-v1.0', BETANET),
            CUSTOM_ROW,
            ...EVM_NETWORKS.map(network => {
                const [chainId, networkId] = network
                const services = servicesOf(chainId, networkId)
                const deployment: Deployment =
                    networkId === 'mainnet' ? 'live' : 'developer'
                return evmRow(network, {
                    rpcUrls: rpcUrls(chainId, networkId),
                    services,
                    ...(services.length > 0 && {
                        deployment,
                        backendUrl:
                            deployment === 'live'
                                ? LIVE_DEPLOYMENT.backendUrl
                                : DEVELOPER_DEPLOYMENT.backendUrl,
                    }),
                })
            }),
        ])
        expect(readEndpoints(api)).toStrictEqual(expectedEndpoints(rpcUrls))
    })
})

describe('resolved scopes in a production build', () => {
    const rpcUrls = (chainId: string, networkId: string): string[] => [
        ...rpcUrlsOf(chainId, networkId),
        `https://fallback.example/${chainId}/${networkId}`,
    ]

    test('resolves all 18 scopes with every value overridden', async () => {
        const api = await loadNetworkConfig({
            appEnvironment: 'production',
            backupBaseUrl: 'https://backup.perawallet.app/',
            mainnetBackendUrl: 'https://mainnet.api.perawallet.app',
            testnetBackendUrl: 'https://testnet.api.perawallet.app',
            algodApiKey: 'algod-key',
            indexerApiKey: 'indexer-key',
            mainnetAlgodUrl: 'https://algod.mainnet.example',
            mainnetIndexerUrl: 'https://indexer.mainnet.example',
            mainnetGenesisHash: 'mainnet-hash',
            mainnetExplorerUrl: 'https://explorer.mainnet.example',
            mainnetDispenserUrl: 'https://faucet.mainnet.example',
            testnetAlgodUrl: 'https://algod.testnet.example',
            testnetIndexerUrl: 'https://indexer.testnet.example',
            testnetGenesisHash: 'testnet-hash',
            testnetExplorerUrl: 'https://explorer.testnet.example',
            betanetAlgodUrl: 'https://algod.betanet.example',
            betanetIndexerUrl: 'https://indexer.betanet.example',
            betanetGenesisHash: 'betanet-hash',
            betanetExplorerUrl: 'https://explorer.betanet.example',
            ...Object.fromEntries(
                EVM_NETWORKS.flatMap(([chainId, networkId]) => [
                    [
                        evmKey(chainId, networkId, 'RpcUrl'),
                        rpcUrls(chainId, networkId),
                    ],
                    [
                        evmKey(chainId, networkId, 'PeraServices'),
                        networkId === 'mainnet' ? ['nfts'] : [],
                    ],
                ]),
            ),
        })
        const values = (network: string) => ({
            algodUrl: `https://algod.${network}.example`,
            indexerUrl: `https://indexer.${network}.example`,
            genesisHash: `${network}-hash`,
            explorerUrl: `https://explorer.${network}.example`,
        })
        const tokens = {
            algodToken: 'algod-key',
            indexerToken: 'indexer-key',
        }
        const live = {
            ...LIVE_DEPLOYMENT,
            backendUrl: 'https://mainnet.api.perawallet.app',
        }
        const developer = {
            ...DEVELOPER_DEPLOYMENT,
            backendUrl: 'https://testnet.api.perawallet.app',
        }

        expect(readScopes(api)).toEqual([
            algorandRow(
                'mainnet',
                'mainnet-v1.0',
                {
                    ...values('mainnet'),
                    ...tokens,
                    dispenserUrl: 'https://faucet.mainnet.example',
                },
                'live',
                live,
            ),
            algorandRow(
                'testnet',
                'testnet-v1.0',
                {
                    ...values('testnet'),
                    ...tokens,
                    dispenserUrl: TESTNET.dispenserUrl,
                },
                'developer',
                developer,
            ),
            algorandRow('betanet', 'betanet-v1.0', {
                ...values('betanet'),
                algodToken: '',
                indexerToken: '',
                dispenserUrl: BETANET.dispenserUrl,
            }),
            CUSTOM_ROW,
            ...EVM_NETWORKS.map(network => {
                const [chainId, networkId] = network
                return evmRow(network, {
                    rpcUrls: rpcUrls(chainId, networkId),
                    services: networkId === 'mainnet' ? ['nfts'] : [],
                    ...(networkId === 'mainnet' && {
                        deployment: 'live' as const,
                        backendUrl: live.backendUrl,
                    }),
                })
            }),
        ])
        expect(readEndpoints(api)).toStrictEqual(expectedEndpoints(rpcUrls))
    })
})
