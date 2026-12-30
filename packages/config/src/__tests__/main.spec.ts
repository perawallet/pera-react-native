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

import { describe, test, expect } from 'vitest'
import { CHAIN_IDS, isEvmChainId } from '@perawallet/wallet-core-chain-contract'
import {
    config,
    configSchema,
    getConfig,
    overrideEnvironmentMap,
} from '../main'
import { CONFIG_FIELDS } from '../scope-configs/scope-configs.generated'

describe('config/main', () => {
    describe('chains', () => {
        test('defaults to Algorand with no capability overrides', () => {
            expect(getConfig({}).chains).toEqual({
                enabled: ['algorand'],
                capabilities: {},
            })
        })

        test('reads the enabled chains and a capability list from the flat env values', () => {
            expect(
                getConfig({
                    chainIds: 'algorand',
                    chainAlgorandCapabilities: 'send, receive',
                }).chains,
            ).toEqual({
                enabled: ['algorand'],
                capabilities: { algorand: ['send', 'receive'] },
            })
        })

        test('reads ethereum and its capability list', () => {
            expect(
                getConfig({
                    chainIds: 'algorand,ethereum',
                    chainEthereumCapabilities: 'send, receive',
                }).chains,
            ).toEqual({
                enabled: ['algorand', 'ethereum'],
                capabilities: { ethereum: ['send', 'receive'] },
            })
        })

        test('rejects an unknown chain id', () => {
            expect(() => getConfig({ chainIds: 'algorand,dogecoin' })).toThrow()
        })

        test('rejects an unknown capability', () => {
            expect(() =>
                getConfig({ chainAlgorandCapabilities: 'send,teleport' }),
            ).toThrow()
        })

        test('rejects a build with no chains', () => {
            expect(() => getConfig({ chainIds: ' , ' })).toThrow()
        })

        test('keeps the flat env values out of the config', () => {
            const result = getConfig({ chainIds: 'algorand' })
            expect(result).not.toHaveProperty('chainIds')
        })
    })

    describe('homeChainId', () => {
        test('defaults to Algorand', () => {
            expect(getConfig({}).homeChainId).toBe('algorand')
        })

        test('stays on Algorand when another chain is listed first', () => {
            expect(
                getConfig({ chainIds: 'ethereum,algorand' }).homeChainId,
            ).toBe('algorand')
        })

        test('takes another chain the build ships', () => {
            expect(
                getConfig({
                    homeChainId: 'ethereum',
                    chainIds: 'algorand,ethereum',
                }).homeChainId,
            ).toBe('ethereum')
        })

        test('rejects a build that does not ship its home chain', () => {
            expect(() => getConfig({ chainIds: 'ethereum' })).toThrow(
                /homeChainId/,
            )
        })

        test('rejects an unknown chain id', () => {
            const result = configSchema.safeParse({
                ...config,
                homeChainId: 'dogecoin',
            })
            expect(result.success).toBe(false)
        })
    })

    test('config object is frozen', () => {
        expect(Object.isFrozen(config)).toBe(true)
    })

    test('config matches schema', () => {
        const result = configSchema.safeParse(config)
        expect(result.success).toBe(true)
    })

    test('getConfig returns a valid config', () => {
        const result = getConfig()
        expect(configSchema.safeParse(result).success).toBe(true)
    })

    // Production needs backend overrides: the committed staging defaults
    // would otherwise (correctly) trip the production staging-URL guard.
    test.each([
        ['production', 'https://discover-mobile.perawallet.app/'],
        ['staging', 'https://discover-mobile-staging.perawallet.app/'],
        ['development', 'https://discover-mobile-staging.perawallet.app/'],
    ] as const)(
        'uses the expected Discover URL for %s builds',
        (appEnvironment, expectedUrl) => {
            const overrides =
                appEnvironment === 'production'
                    ? {
                          appEnvironment,
                          mainnetBackendUrl:
                              'https://mainnet.api.perawallet.app',
                          testnetBackendUrl:
                              'https://testnet.api.perawallet.app',
                          backupBaseUrl: 'https://backup.perawallet.app/',
                      }
                    : { appEnvironment }
            expect(getConfig(overrides).discoverBaseUrl).toBe(expectedUrl)
        },
    )

    // Production needs backend overrides: the committed staging defaults
    // would otherwise (correctly) trip the production staging-URL guard.
    test.each([
        ['production', 'https://integrity.perawallet.app'],
        ['staging', 'https://integrity-staging.perawallet.app'],
        ['development', 'https://integrity-staging.perawallet.app'],
    ] as const)(
        'uses the expected integrity check origin for %s builds',
        (appEnvironment, expectedOrigin) => {
            const overrides =
                appEnvironment === 'production'
                    ? {
                          appEnvironment,
                          mainnetBackendUrl:
                              'https://mainnet.api.perawallet.app',
                          testnetBackendUrl:
                              'https://testnet.api.perawallet.app',
                          backupBaseUrl: 'https://backup.perawallet.app/',
                      }
                    : { appEnvironment }
            expect(getConfig(overrides).integrityCheckOrigin).toBe(
                expectedOrigin,
            )
        },
    )

    test('does not expose obsolete staking or onramp URLs', () => {
        expect('stakingBaseUrl' in config).toBe(false)
        expect('onrampBaseUrl' in config).toBe(false)
    })

    test('does not map obsolete web-feature URL environment variables', () => {
        expect(overrideEnvironmentMap).not.toHaveProperty('discoverBaseUrl')
        expect(overrideEnvironmentMap).not.toHaveProperty(
            'integrityCheckOrigin',
        )
        expect(overrideEnvironmentMap).not.toHaveProperty('stakingBaseUrl')
        expect(overrideEnvironmentMap).not.toHaveProperty('stakingDefiUrl')
        expect(overrideEnvironmentMap).not.toHaveProperty('onrampBaseUrl')
    })

    // Empty is a legitimate committed default: open-source builds have no
    // Reown project id, and the v2 handler treats an empty one as unavailable.
    test('defaults reownProjectId to the empty string', () => {
        expect(getConfig({}).reownProjectId).toBe('')
    })

    test('schema rejects a config with no reownProjectId key', () => {
        const withoutProjectId: Record<string, unknown> = { ...config }
        delete withoutProjectId.reownProjectId

        expect(configSchema.safeParse(withoutProjectId).success).toBe(false)
    })

    test('maps reownProjectId onto REOWN_PROJECT_ID', () => {
        expect(overrideEnvironmentMap.reownProjectId).toBe('REOWN_PROJECT_ID')
    })

    // Empty is the committed default so open-source builds parse; the card
    // package fails closed on it, so only a Bitrise-injected value enables
    // AutoDraw.
    test('defaults cardAutoDrawTemplateHash to the empty string', () => {
        expect(getConfig({}).cardAutoDrawTemplateHash).toBe('')
    })

    test('maps cardAutoDrawTemplateHash onto CARD_AUTODRAW_TEMPLATE_HASH', () => {
        expect(overrideEnvironmentMap.cardAutoDrawTemplateHash).toBe(
            'CARD_AUTODRAW_TEMPLATE_HASH',
        )
    })

    describe('ethereum endpoints', () => {
        test('defaults to no RPC URLs and no Pera services', () => {
            const defaults = getConfig({})

            expect(defaults.ethereumMainnetRpcUrl).toEqual([])
            expect(defaults.ethereumSepoliaRpcUrl).toEqual([])
            expect(defaults.ethereumMainnetPeraServices).toEqual([])
            expect(defaults.ethereumSepoliaPeraServices).toEqual([])
        })

        test('reads an RPC URL', () => {
            expect(
                getConfig({
                    ethereumSepoliaRpcUrl: 'https://sepolia.rpc.example',
                }).ethereumSepoliaRpcUrl,
            ).toEqual(['https://sepolia.rpc.example'])
        })

        test('splits a flat RPC URL list, keeping its order', () => {
            expect(
                getConfig({
                    ethereumMainnetRpcUrl:
                        'https://a.rpc.example, https://b.rpc.example',
                }).ethereumMainnetRpcUrl,
            ).toEqual(['https://a.rpc.example', 'https://b.rpc.example'])
        })

        test('drops the empty entries of a list with a trailing comma', () => {
            expect(
                getConfig({
                    ethereumMainnetRpcUrl: 'https://a.rpc.example,, ',
                }).ethereumMainnetRpcUrl,
            ).toEqual(['https://a.rpc.example'])
        })

        test('reads an empty RPC URL list as no endpoints', () => {
            expect(
                getConfig({ ethereumMainnetRpcUrl: '' }).ethereumMainnetRpcUrl,
            ).toEqual([])
        })

        test('accepts an RPC URL list that is already split', () => {
            expect(
                getConfig({
                    ethereumMainnetRpcUrl: [
                        'https://a.rpc.example',
                        'https://b.rpc.example',
                    ],
                }).ethereumMainnetRpcUrl,
            ).toEqual(['https://a.rpc.example', 'https://b.rpc.example'])
        })

        test('rejects an RPC value that is not a URL', () => {
            expect(() =>
                getConfig({ ethereumMainnetRpcUrl: 'not a url' }),
            ).toThrow()
        })

        test('rejects more than a main URL and one fallback', () => {
            expect(() =>
                getConfig({
                    ethereumMainnetRpcUrl:
                        'https://a.rpc.example,https://b.rpc.example,https://c.rpc.example',
                }),
            ).toThrow()
        })

        test('rejects a list with one entry that is not a URL', () => {
            expect(() =>
                getConfig({
                    ethereumMainnetRpcUrl: 'https://a.rpc.example,not a url',
                }),
            ).toThrow()
        })

        test('splits a flat Pera services list', () => {
            expect(
                getConfig({ ethereumMainnetPeraServices: 'prices, history' })
                    .ethereumMainnetPeraServices,
            ).toEqual(['prices', 'history'])
        })

        test('reads an empty Pera services list as no services', () => {
            expect(
                getConfig({ ethereumSepoliaPeraServices: '' })
                    .ethereumSepoliaPeraServices,
            ).toEqual([])
        })

        test.each(['accounts', 'pricez'])(
            'rejects %s as an Ethereum Pera service',
            service => {
                expect(() =>
                    getConfig({ ethereumMainnetPeraServices: service }),
                ).toThrow()
            },
        )

        test('maps each value onto its environment variable', () => {
            expect(overrideEnvironmentMap).toMatchObject({
                ethereumMainnetRpcUrl: 'ETHEREUM_MAINNET_RPC_URL',
                ethereumSepoliaRpcUrl: 'ETHEREUM_SEPOLIA_RPC_URL',
                ethereumMainnetPeraServices: 'ETHEREUM_MAINNET_PERA_SERVICES',
                ethereumSepoliaPeraServices: 'ETHEREUM_SEPOLIA_PERA_SERVICES',
            })
        })
    })

    test('maps every generated config field to its env var', () => {
        for (const [key, field] of Object.entries(CONFIG_FIELDS)) {
            expect(overrideEnvironmentMap).toHaveProperty(key, field.env)
        }
    })

    test('keeps the web integrity flags off until their variables turn them on', () => {
        expect(getConfig({})).toMatchObject({
            webIntegrityMintEnabled: false,
            webIntegrityBearerEnabled: false,
            webIntegrityEnrolEnabled: false,
        })
        expect(overrideEnvironmentMap).toMatchObject({
            webIntegrityMintEnabled: 'WEB_INTEGRITY_MINT_ENABLED',
            webIntegrityBearerEnabled: 'WEB_INTEGRITY_BEARER_ENABLED',
            webIntegrityEnrolEnabled: 'WEB_INTEGRITY_ENROL_ENABLED',
        })
    })

    test('exposes bounded-timeout defaults in milliseconds', () => {
        expect(config.chainRequestTimeouts.algorand).toEqual({
            readMs: 10_000,
            submitMs: 30_000,
        })
        for (const chainId of CHAIN_IDS.filter(isEvmChainId)) {
            expect(config.chainRequestTimeouts[chainId]).toEqual({
                readMs: 15_000,
                submitMs: 30_000,
            })
        }
        expect(config.signingTransportTimeout).toBe(120_000)
    })

    test('schema rejects a non-integer readMs', () => {
        const result = configSchema.safeParse({
            ...config,
            chainRequestTimeouts: {
                ...config.chainRequestTimeouts,
                algorand: { readMs: 10.5, submitMs: 30_000 },
            },
        })
        expect(result.success).toBe(false)
    })

    test('schema rejects a timeouts record missing a chain', () => {
        const result = configSchema.safeParse({
            ...config,
            chainRequestTimeouts: {
                algorand: config.chainRequestTimeouts.algorand,
            },
        })
        expect(result.success).toBe(false)
    })

    test.each(['mainnet', 'testnet', 'betanet'] as const)(
        'accepts %s as a build-time defaultNetwork',
        defaultNetwork => {
            expect(getConfig({ defaultNetwork }).defaultNetwork).toBe(
                defaultNetwork,
            )
        },
    )

    test('rejects custom as a build-time defaultNetwork', () => {
        // `custom` is the one union member with no baked chain config — every
        // value comes from the custom-network store, which is empty on a fresh
        // install. DEFAULT_NETWORK=custom would therefore make `custom` the
        // ACTIVE network with empty endpoints on first launch, and
        // TimeoutHttpClient's `new URL('/')` throws during render. There is no
        // build-time value that could make it valid, so it must not be a legal
        // default at all.
        const result = configSchema.safeParse({
            ...config,
            defaultNetwork: 'custom',
        })
        expect(result.success).toBe(false)
    })
})
