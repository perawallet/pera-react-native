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

import { describe, test, expect, vi } from 'vitest'
import {
    LEGACY_NETWORKS,
    type ChainScope,
    type NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import { config } from '../main'
import {
    configuredScopes,
    getChainConfig,
    getIframeOrigins,
    getPeraServicesConfig,
    hasPeraBackend,
} from '../network-config'

const algorand = (networkId: NetworkId): ChainScope => ({
    chainId: 'algorand',
    networkId,
})

describe('network-config', () => {
    test.each([
        ['mainnet', 'mainnet'],
        ['testnet', 'testnet'],
    ] as const)(
        "%s carries its chain endpoints and its deployment's Pera services",
        (network, tier) => {
            const scope = algorand(network)

            expect(getChainConfig(scope).endpoints).toEqual({
                algod: [config[`${tier}AlgodUrl`]],
                indexer: [config[`${tier}IndexerUrl`]],
            })
            expect(getPeraServicesConfig(scope)).toEqual({
                backendUrl: config[`${tier}BackendUrl`],
                bidaliBaseUrl: config[`${tier}BidaliBaseUrl`],
                bidaliApiKey: config[`${tier}BidaliApiKey`],
                baanxBaseUrl: config[`${tier}BaanxBaseUrl`],
                baanxClientKey: config[`${tier}BaanxClientKey`],
                baanxTenantId: config[`${tier}BaanxTenantId`],
            })
        },
    )

    test('hasPeraBackend is true only where a Pera backend is deployed', () => {
        expect(hasPeraBackend(algorand('mainnet'))).toBe(true)
        expect(hasPeraBackend(algorand('testnet'))).toBe(true)
        expect(hasPeraBackend(algorand('betanet'))).toBe(false)
        expect(hasPeraBackend(algorand('custom'))).toBe(false)
    })

    test('hasPeraBackend follows the Ethereum service list', () => {
        expect(
            hasPeraBackend({ chainId: 'ethereum', networkId: 'mainnet' }),
        ).toBe(config.ethereumMainnetPeraServices.length > 0)
        expect(
            hasPeraBackend({ chainId: 'ethereum', networkId: 'sepolia' }),
        ).toBe(config.ethereumSepoliaPeraServices.length > 0)
    })

    test('networks without a Pera deployment get empty services, never borrowed ones', () => {
        // betanet's backendUrl must not be testnet's. Asserting inequality with
        // the real testnet value is what makes this test fail if that
        // borrowing ever comes back.
        const testnetBackend = getPeraServicesConfig(
            algorand('testnet'),
        ).backendUrl
        expect(testnetBackend).not.toBe('')

        for (const network of ['betanet', 'custom']) {
            const services = getPeraServicesConfig(algorand(network))

            expect(services.backendUrl).toBe('')
            expect(services.backendUrl).not.toBe(testnetBackend)
            expect(services.bidaliBaseUrl).toBe('')
            expect(services.baanxBaseUrl).toBe('')
        }
    })

    test('betanet keeps its chain identity though it has no Pera services', () => {
        const { endpoints, params } = getChainConfig(algorand('betanet'))

        expect(endpoints.algod).toHaveLength(1)
        expect(params.genesisHash).toBe(config.betanetGenesisHash)
        expect(params.genesisId).toBe('betanet-v1.0')
        expect(params.genesisHash).not.toBe(config.testnetGenesisHash)
    })

    test('betanet and custom carry no algod/indexer token, even with a real key configured', async () => {
        // These endpoints are public third-party hosts Pera doesn't control,
        // so sending Pera's real API keys would leak them.
        //
        // The keys are blank in this environment, so a bare `=== ''` assertion
        // would pass whether the token is hardcoded empty or still wired to
        // `config.algodApiKey`. Mocking a non-empty key is what makes the two
        // cases observably different.
        vi.resetModules()
        vi.doMock('../main', async importOriginal => {
            const actual = await importOriginal<typeof import('../main')>()
            return {
                ...actual,
                config: {
                    ...actual.config,
                    algodApiKey: 'REAL_PERA_ALGOD_SECRET',
                    indexerApiKey: 'REAL_PERA_INDEXER_SECRET',
                },
            }
        })

        const { getChainConfig: freshChainConfig } =
            await import('../network-config')

        // The mock took effect: mainnet correctly uses the real key.
        for (const network of ['mainnet', 'testnet']) {
            expect(freshChainConfig(algorand(network)).params).toMatchObject({
                algodToken: 'REAL_PERA_ALGOD_SECRET',
                indexerToken: 'REAL_PERA_INDEXER_SECRET',
            })
        }
        // betanet/custom must not, even though the same real secret is
        // configured for the process.
        for (const network of ['betanet', 'custom']) {
            expect(freshChainConfig(algorand(network)).params).toMatchObject({
                algodToken: '',
                indexerToken: '',
            })
        }

        vi.doUnmock('../main')
    })
})

describe('getIframeOrigins', () => {
    test('adds the giftcards twin a commerce host redirects to', () => {
        expect(
            getIframeOrigins('https://commerce.staging.bidali.com/dapp'),
        ).toEqual([
            'https://commerce.staging.bidali.com',
            'https://giftcards.staging.bidali.com',
        ])
    })

    test('returns only its own origin for any other host', () => {
        expect(
            getIframeOrigins('https://discover-mobile.perawallet.app/main'),
        ).toEqual(['https://discover-mobile.perawallet.app'])
    })

    test('returns nothing for an empty or malformed URL', () => {
        expect(getIframeOrigins('')).toEqual([])
        expect(getIframeOrigins('not a url')).toEqual([])
    })
})

describe('Algorand scope rows', () => {
    // Stored network columns are decoded against LEGACY_NETWORKS, so a network
    // missing there would make its existing rows unreadable.
    test('configure the same networks as the chain contract', () => {
        const configured = configuredScopes()
            .filter(scope => scope.chainId === 'algorand')
            .map(scope => scope.networkId)

        expect([...configured].sort()).toEqual([...LEGACY_NETWORKS].sort())
    })
})
