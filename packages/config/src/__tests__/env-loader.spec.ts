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

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { ZodError } from 'zod'
import { loadEnvOverrides, getConfigWithEnvOverrides } from '../env-loader'
import {
    EVM_CHAIN_NETWORKS,
    type EvmChainId,
} from '@perawallet/wallet-core-chain-contract'
import { type Config, scopeConfigKeys, overrideEnvironmentMap } from '../main'

const EVM_CHAIN_IDS = Object.keys(EVM_CHAIN_NETWORKS) as EvmChainId[]

const unconfiguredEvmScopes = Object.fromEntries(
    EVM_CHAIN_IDS.flatMap(chainId =>
        EVM_CHAIN_NETWORKS[chainId].networks.flatMap(network => {
            const keys = scopeConfigKeys(chainId, network.id)
            return [
                [keys.rpcUrl, []],
                [keys.peraServices, []],
            ]
        }),
    ),
)

describe('env-loader', () => {
    let originalEnv: NodeJS.ProcessEnv

    beforeEach(() => {
        originalEnv = { ...process.env }
        // Clear all env variables before each test
        Object.keys(process.env).forEach(key => {
            if (
                overrideEnvironmentMap.hasOwnProperty(key) ||
                Object.values(overrideEnvironmentMap).includes(key)
            ) {
                delete process.env[key]
            }
        })
    })

    afterEach(() => {
        process.env = originalEnv
        vi.restoreAllMocks()
    })

    describe('loadEnvOverrides', () => {
        test('returns empty object when no environment variables are set', () => {
            const result = loadEnvOverrides()
            expect(result).toEqual({})
        })

        test('loads mainnetBackendUrl from MAINNET_BACKEND_URL', () => {
            process.env.MAINNET_BACKEND_URL =
                'https://custom-mainnet.example.com'
            const result = loadEnvOverrides()
            expect(result.mainnetBackendUrl).toBe(
                'https://custom-mainnet.example.com',
            )
        })

        test('loads testnetBackendUrl from TESTNET_BACKEND_URL', () => {
            process.env.TESTNET_BACKEND_URL =
                'https://custom-testnet.example.com'
            const result = loadEnvOverrides()
            expect(result.testnetBackendUrl).toBe(
                'https://custom-testnet.example.com',
            )
        })

        test('loads backendAPIKey from BACKEND_API_KEY', () => {
            process.env.BACKEND_API_KEY = 'test-api-key-123'
            const result = loadEnvOverrides()
            expect(result.backendAPIKey).toBe('test-api-key-123')
        })

        test('loads algodApiKey from ALGOD_API_KEY', () => {
            process.env.ALGOD_API_KEY = 'test-algod-key-456'
            const result = loadEnvOverrides()
            expect(result.algodApiKey).toBe('test-algod-key-456')
        })

        test('loads indexerApiKey from INDEXER_API_KEY', () => {
            process.env.INDEXER_API_KEY = 'test-indexer-key-789'
            const result = loadEnvOverrides()
            expect(result.indexerApiKey).toBe('test-indexer-key-789')
        })

        test('loads mainnetAlgodUrl from MAINNET_ALGOD_URL', () => {
            process.env.MAINNET_ALGOD_URL =
                'https://custom-mainnet-algod.example.com'
            const result = loadEnvOverrides()
            expect(result.mainnetAlgodUrl).toBe(
                'https://custom-mainnet-algod.example.com',
            )
        })

        test('loads testnetAlgodUrl from TESTNET_ALGOD_URL', () => {
            process.env.TESTNET_ALGOD_URL =
                'https://custom-testnet-algod.example.com'
            const result = loadEnvOverrides()
            expect(result.testnetAlgodUrl).toBe(
                'https://custom-testnet-algod.example.com',
            )
        })

        test('loads mainnetIndexerUrl from MAINNET_INDEXER_URL', () => {
            process.env.MAINNET_INDEXER_URL =
                'https://custom-mainnet-indexer.example.com'
            const result = loadEnvOverrides()
            expect(result.mainnetIndexerUrl).toBe(
                'https://custom-mainnet-indexer.example.com',
            )
        })

        test('loads testnetIndexerUrl from TESTNET_INDEXER_URL', () => {
            process.env.TESTNET_INDEXER_URL =
                'https://custom-testnet-indexer.example.com'
            const result = loadEnvOverrides()
            expect(result.testnetIndexerUrl).toBe(
                'https://custom-testnet-indexer.example.com',
            )
        })

        test('parses debugEnabled as true when DEBUG_ENABLED is "true"', () => {
            process.env.DEBUG_ENABLED = 'true'
            const result = loadEnvOverrides()
            expect(result.debugEnabled).toBe(true)
        })

        test('parses debugEnabled as false when DEBUG_ENABLED is "false"', () => {
            process.env.DEBUG_ENABLED = 'false'
            const result = loadEnvOverrides()
            expect(result.debugEnabled).toBe(false)
        })

        test('parses debugEnabled as false when DEBUG_ENABLED is any other value', () => {
            process.env.DEBUG_ENABLED = 'yes'
            const result = loadEnvOverrides()
            expect(result.debugEnabled).toBe(false)
        })

        test('parses profilingEnabled as true when PROFILING_ENABLED is "true"', () => {
            process.env.PROFILING_ENABLED = 'true'
            const result = loadEnvOverrides()
            expect(result.profilingEnabled).toBe(true)
        })

        test('parses profilingEnabled as false when PROFILING_ENABLED is "false"', () => {
            process.env.PROFILING_ENABLED = 'false'
            const result = loadEnvOverrides()
            expect(result.profilingEnabled).toBe(false)
        })

        test('parses pollingEnabled as true when POLLING_ENABLED is "true"', () => {
            process.env.POLLING_ENABLED = 'true'
            const result = loadEnvOverrides()
            expect(result.pollingEnabled).toBe(true)
        })

        test('parses pollingEnabled as false when POLLING_ENABLED is "false"', () => {
            process.env.POLLING_ENABLED = 'false'
            const result = loadEnvOverrides()
            expect(result.pollingEnabled).toBe(false)
        })

        test('parses disableScreenCapturePrevention as true when DISABLE_SCREEN_CAPTURE_PREVENTION is "true"', () => {
            process.env.DISABLE_SCREEN_CAPTURE_PREVENTION = 'true'
            const result = loadEnvOverrides()
            expect(result.disableScreenCapturePrevention).toBe(true)
        })

        test('parses disableScreenCapturePrevention as false when DISABLE_SCREEN_CAPTURE_PREVENTION is any other value', () => {
            process.env.DISABLE_SCREEN_CAPTURE_PREVENTION = 'yes'
            const result = loadEnvOverrides()
            expect(result.disableScreenCapturePrevention).toBe(false)
        })

        test('loads defaultNetwork from DEFAULT_NETWORK', () => {
            process.env.DEFAULT_NETWORK = 'testnet'
            const result = loadEnvOverrides()
            expect(result.defaultNetwork).toBe('testnet')
        })

        test('loads multiple environment variables at once', () => {
            process.env.MAINNET_BACKEND_URL =
                'https://custom-mainnet.example.com'
            process.env.BACKEND_API_KEY = 'test-api-key-123'
            process.env.DEBUG_ENABLED = 'true'
            process.env.MAINNET_ALGOD_URL = 'https://custom-algod.example.com'

            const result = loadEnvOverrides()

            expect(result).toEqual({
                mainnetBackendUrl: 'https://custom-mainnet.example.com',
                backendAPIKey: 'test-api-key-123',
                debugEnabled: true,
                mainnetAlgodUrl: 'https://custom-algod.example.com',
            })
        })

        test('loads all possible environment variables', () => {
            process.env.MAINNET_BACKEND_URL =
                'https://mainnet-backend.example.com'
            process.env.TESTNET_BACKEND_URL =
                'https://testnet-backend.example.com'
            process.env.BACKEND_API_KEY = 'backend-key'
            process.env.ALGOD_API_KEY = 'algod-key'
            process.env.INDEXER_API_KEY = 'indexer-key'
            process.env.MAINNET_ALGOD_URL = 'https://mainnet-algod.example.com'
            process.env.TESTNET_ALGOD_URL = 'https://testnet-algod.example.com'
            process.env.MAINNET_INDEXER_URL =
                'https://mainnet-indexer.example.com'
            process.env.TESTNET_INDEXER_URL =
                'https://testnet-indexer.example.com'
            process.env.DEBUG_ENABLED = 'true'
            process.env.PROFILING_ENABLED = 'false'
            process.env.POLLING_ENABLED = 'true'

            const result = loadEnvOverrides()

            expect(result).toEqual({
                mainnetBackendUrl: 'https://mainnet-backend.example.com',
                testnetBackendUrl: 'https://testnet-backend.example.com',
                backendAPIKey: 'backend-key',
                algodApiKey: 'algod-key',
                indexerApiKey: 'indexer-key',
                mainnetAlgodUrl: 'https://mainnet-algod.example.com',
                testnetAlgodUrl: 'https://testnet-algod.example.com',
                mainnetIndexerUrl: 'https://mainnet-indexer.example.com',
                testnetIndexerUrl: 'https://testnet-indexer.example.com',
                debugEnabled: true,
                profilingEnabled: false,
                pollingEnabled: true,
            })
        })

        test('ignores unrelated environment variables', () => {
            process.env.OTHER_VAR = 'should-be-ignored'
            process.env.PERA = 'also-ignored'
            process.env.BACKEND_URL = 'ignored-too'

            const result = loadEnvOverrides()
            expect(result).toEqual({})
        })

        test('handles empty string values for URLs', () => {
            process.env.MAINNET_BACKEND_URL = ''
            const result = loadEnvOverrides()
            expect(result.mainnetBackendUrl).toBeUndefined()
        })

        test('handles empty string values for API keys', () => {
            process.env.BACKEND_API_KEY = ''
            const result = loadEnvOverrides()
            expect(result.backendAPIKey).toBeUndefined()
        })
    })

    describe('getConfigWithEnvOverrides', () => {
        const mockBaseConfig: Config = {
            mainnetBackendUrl: 'https://base-mainnet.example.com',
            testnetBackendUrl: 'https://base-testnet.example.com',
            mainnetAlgodUrl: 'https://base-mainnet-algod.example.com',
            testnetAlgodUrl: 'https://base-testnet-algod.example.com',
            mainnetIndexerUrl: 'https://base-mainnet-indexer.example.com',
            testnetIndexerUrl: 'https://base-testnet-indexer.example.com',
            mainnetGenesisHash: 'wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=',
            testnetGenesisHash: 'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
            backendAPIKey: 'base-backend-key',
            algodApiKey: 'base-algod-key',
            indexerApiKey: 'base-indexer-key',
            appStoreAppID: 'base-app-store-id',
            playIntegrityCloudProjectNumber:
                'base-play-integrity-project-number',
            googleIosClientId: 'base-google-ios-client-id',
            firebaseApiKey: 'base-firebase-api-key',
            firebaseAuthDomain: 'base.firebaseapp.com',
            firebaseDatabaseUrl: 'https://base.firebaseio.com',
            firebaseProjectId: 'base-project',
            firebaseStorageBucket: 'base.firebasestorage.app',
            firebaseMessagingSenderId: 'base-sender-id',
            firebaseAppId: 'base-app-id',
            firebaseMeasurementId: 'G-BASE',
            firebaseVapidKey: 'base-vapid-key',
            reownProjectId: 'test-project-id',
            ...unconfiguredEvmScopes,
            gaMeasurementApiSecret: 'base-ga-secret',
            sentryDsn: 'https://base@o0.ingest.sentry.io/0',
            mainnetExplorerUrl: 'https://explorer.example.com',
            testnetExplorerUrl: 'https://testnet-explorer.example.com',
            betanetAlgodUrl: 'https://base-betanet-algod.example.com',
            betanetIndexerUrl: 'https://base-betanet-indexer.example.com',
            betanetGenesisHash: 'base-betanet-genesis-hash',
            betanetExplorerUrl: 'https://betanet-explorer.example.com',
            mainnetDispenserUrl: 'https://base-mainnet-dispenser.example.com',
            notificationRefreshTime: 30000,
            remoteConfigRefreshTime: 3600000,
            chainRequestTimeouts: {
                algorand: { readMs: 10000, submitMs: 30000 },
                ...(Object.fromEntries(
                    EVM_CHAIN_IDS.map(chainId => [
                        chainId,
                        { readMs: 15000, submitMs: 30000 },
                    ]),
                ) as Record<EvmChainId, { readMs: number; submitMs: number }>),
            },
            signingTransportTimeout: 60000,
            reactQueryDefaultGCTime: 3600000,
            reactQueryDefaultStaleTime: 60000,
            reactQueryShortLivedGCTime: 86400000,
            reactQueryShortLivedStaleTime: 30000,
            reactQueryLongLivedGCTime: 1814400000,
            reactQueryLongLivedStaleTime: 604800000,
            reactQueryPersistenceAge: 5184000000,
            discoverBaseUrl: 'https://discover.example.com',
            integrityCheckOrigin: 'https://integrity.example.com',
            onrampSupportEmail: 'support@xoswap.example.com',
            cardSupportEmail: 'support@baanx.example.com',
            backupBaseUrl: 'https://backup.example.com',
            supportBaseUrl: 'https://support.example.com',
            mainnetBidaliApiKey: 'test-mainnet-bidali-key',
            testnetBidaliApiKey: 'test-testnet-bidali-key',
            mainnetBidaliBaseUrl: 'https://commerce.bidali.example.com/dapp',
            testnetBidaliBaseUrl:
                'https://commerce.staging.bidali.example.com/dapp',
            mainnetBaanxBaseUrl: 'https://api.baanx.example.com',
            testnetBaanxBaseUrl: 'https://dev.api.baanx.example.com',
            mainnetBaanxClientKey: 'test-mainnet-baanx-key',
            testnetBaanxClientKey: 'test-testnet-baanx-key',
            mainnetBaanxTenantId: 'test-mainnet-baanx-tenant',
            testnetBaanxTenantId: 'test-testnet-baanx-tenant',
            mainnetCardW3CardAppId: '1001',
            testnetCardW3CardAppId: '2001',
            mainnetCardKillswitchAppId: '1002',
            testnetCardKillswitchAppId: '2002',
            mainnetCardAutoDrawProgramHash: '',
            testnetCardAutoDrawProgramHash: '',
            cardAutoDrawTemplateHash: '',
            mainnetCardUsdcAssetId: '31566704',
            testnetCardUsdcAssetId: '10458941',
            termsOfServiceUrl: 'https://terms.example.com',
            privacyPolicyUrl: 'https://privacy.example.com',
            peraDemoDappUrl: 'https://demo.example.com',
            sendFundsFaqUrl: 'https://faq.example.com',
            assetInboxSupportUrl: 'https://asset-inbox-support.example.com',
            swapSupportUrl: 'https://swap-support.example.com',
            multisigSupportUrl: 'https://multisig-support.example.com',
            dispenserUrl: 'https://dispenser.example.com',
            algorandDefiUrl: 'https://defi.example.com',
            asaVerificationUrl: 'https://asa-verification.example.com',
            accountTypeSupportUrl: 'https://account-type-support.example.com',
            quantumAccountSupportUrl:
                'https://quantum-account-support.example.com',
            ledgerAccountSupportUrl:
                'https://ledger-account-support.example.com',
            recoveryPassphraseSupportUrl:
                'https://recovery-passphrase-support.example.com',
            watchAccountSupportUrl: 'https://watch-account-support.example.com',
            rekeyToStandardSupportUrl:
                'https://rekey-to-standard-support.example.com',
            rekeyToSharedSupportUrl:
                'https://rekey-to-shared-support.example.com',
            rekeyToLedgerSupportUrl:
                'https://rekey-to-ledger-support.example.com',
            undoRekeySupportUrl: 'https://undo-rekey-support.example.com',
            peraCardLearnMoreUrl: 'https://pera-card-learn-more.example.com',
            debugEnabled: false,
            webIntegrityMintEnabled: false,
            webIntegrityBearerEnabled: false,
            webIntegrityEnrolEnabled: false,
            profilingEnabled: false,
            pollingEnabled: true,
            disableScreenCapturePrevention: false,
            chains: { enabled: ['algorand'], capabilities: {} },
            homeChainId: 'algorand',
            arc59: {
                testnet: {
                    appId: 643020148n,
                    appAddress:
                        'YIIC6GF4DUJYZTYTZ5UEOAXONUUKZRDFOTV4EKSGD5E7BYE6EE3IVPYEDQ',
                },
                mainnet: {
                    appId: 2449590623n,
                    appAddress:
                        'EZRVNZFJGOUZC67FUMEC7ZMVP232TPICFTQCVZ6EQEIRRT3TIHSKZULRNI',
                },
            },
            defaultNetwork: 'mainnet',
            appEnvironment: 'development',
            releaseTag: '',
            appBuildNumber: '',
        }

        test('returns base config when no environment variables are set', () => {
            const result = getConfigWithEnvOverrides(mockBaseConfig)
            expect(result).toEqual(mockBaseConfig)
        })

        test('merges environment overrides with base config', () => {
            process.env.MAINNET_BACKEND_URL = 'https://env-mainnet.example.com'
            process.env.BACKEND_API_KEY = 'env-backend-key'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.mainnetBackendUrl).toBe(
                'https://env-mainnet.example.com',
            )
            expect(result.backendAPIKey).toBe('env-backend-key')
            expect(result.testnetBackendUrl).toBe(
                mockBaseConfig.testnetBackendUrl,
            )
        })

        test('maps FIREBASE_VAPID_KEY onto firebaseVapidKey', () => {
            process.env.FIREBASE_VAPID_KEY = 'env-vapid-key'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.firebaseVapidKey).toBe('env-vapid-key')
        })

        test('splits an Ethereum Pera services list from the environment', () => {
            process.env.ETHEREUM_SEPOLIA_PERA_SERVICES = 'assets,blockFollowing'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.ethereumSepoliaPeraServices).toEqual([
                'assets',
                'blockFollowing',
            ])
        })

        test('accepts the contracts service in an EVM Pera services list', () => {
            process.env.ETHEREUM_MAINNET_PERA_SERVICES = 'history,contracts'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.ethereumMainnetPeraServices).toEqual([
                'history',
                'contracts',
            ])
        })

        test('accepts the simulations service in an EVM Pera services list', () => {
            process.env.ETHEREUM_MAINNET_PERA_SERVICES = 'history,simulations'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.ethereumMainnetPeraServices).toEqual([
                'history',
                'simulations',
            ])
        })

        test('accepts the approvals service in an EVM Pera services list', () => {
            process.env.ETHEREUM_MAINNET_PERA_SERVICES = 'history,approvals'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.ethereumMainnetPeraServices).toEqual([
                'history',
                'approvals',
            ])
        })

        test('accepts the token search service in an EVM Pera services list', () => {
            process.env.ETHEREUM_MAINNET_PERA_SERVICES = 'assets,tokenSearch'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.ethereumMainnetPeraServices).toEqual([
                'assets',
                'tokenSearch',
            ])
        })

        test('overrides boolean flags correctly', () => {
            process.env.DEBUG_ENABLED = 'true'
            process.env.PROFILING_ENABLED = 'true'
            process.env.POLLING_ENABLED = 'false'
            process.env.DISABLE_SCREEN_CAPTURE_PREVENTION = 'true'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.debugEnabled).toBe(true)
            expect(result.profilingEnabled).toBe(true)
            expect(result.pollingEnabled).toBe(false)
            expect(result.disableScreenCapturePrevention).toBe(true)
        })

        test('validates merged config against schema', () => {
            process.env.MAINNET_BACKEND_URL = 'https://valid-url.example.com'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.mainnetBackendUrl).toBe(
                'https://valid-url.example.com',
            )
            expect(() => result).not.toThrow()
        })

        test('throws error when merged config has invalid URL', () => {
            const invalidConfig = { ...mockBaseConfig }
            process.env.MAINNET_BACKEND_URL = 'not-a-valid-url'

            expect(() => getConfigWithEnvOverrides(invalidConfig)).toThrow(
                'Invalid configuration after applying environment variables',
            )
        })

        test('throws with the schema error as its cause', () => {
            process.env.MAINNET_BACKEND_URL = 'invalid-url'

            let thrown: unknown
            try {
                getConfigWithEnvOverrides(mockBaseConfig)
            } catch (error) {
                thrown = error
            }

            expect(thrown).toBeInstanceOf(Error)
            expect((thrown as Error).cause).toBeInstanceOf(ZodError)
        })

        test('preserves all base config properties when only some are overridden', () => {
            process.env.BACKEND_API_KEY = 'new-api-key'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result.backendAPIKey).toBe('new-api-key')
            expect(result.mainnetBackendUrl).toBe(
                mockBaseConfig.mainnetBackendUrl,
            )
            expect(result.testnetBackendUrl).toBe(
                mockBaseConfig.testnetBackendUrl,
            )
            expect(result.mainnetExplorerUrl).toBe(
                mockBaseConfig.mainnetExplorerUrl,
            )
            expect(result.notificationRefreshTime).toBe(
                mockBaseConfig.notificationRefreshTime,
            )
        })

        test('handles multiple overrides without losing data', () => {
            process.env.MAINNET_BACKEND_URL = 'https://new-mainnet.example.com'
            process.env.TESTNET_BACKEND_URL = 'https://new-testnet.example.com'
            process.env.BACKEND_API_KEY = 'new-backend-key'
            process.env.ALGOD_API_KEY = 'new-algod-key'
            process.env.DEBUG_ENABLED = 'true'

            const result = getConfigWithEnvOverrides(mockBaseConfig)

            expect(result).toEqual({
                ...mockBaseConfig,
                mainnetBackendUrl: 'https://new-mainnet.example.com',
                testnetBackendUrl: 'https://new-testnet.example.com',
                backendAPIKey: 'new-backend-key',
                algodApiKey: 'new-algod-key',
                debugEnabled: true,
                defaultNetwork: 'mainnet',
            })
        })

        describe('web integrity flags', () => {
            test('coerces the mint and bearer flags from string env vars', () => {
                process.env.WEB_INTEGRITY_MINT_ENABLED = 'true'
                process.env.WEB_INTEGRITY_BEARER_ENABLED = 'false'

                const overrides = loadEnvOverrides()

                expect(overrides.webIntegrityMintEnabled).toBe(true)
                expect(overrides.webIntegrityBearerEnabled).toBe(false)
            })

            test('maps all three flags in overrideEnvironmentMap', () => {
                expect(overrideEnvironmentMap.webIntegrityMintEnabled).toBe(
                    'WEB_INTEGRITY_MINT_ENABLED',
                )
                expect(overrideEnvironmentMap.webIntegrityBearerEnabled).toBe(
                    'WEB_INTEGRITY_BEARER_ENABLED',
                )
                expect(overrideEnvironmentMap.webIntegrityEnrolEnabled).toBe(
                    'WEB_INTEGRITY_ENROL_ENABLED',
                )
            })

            test('all three flags are off with no env override', () => {
                const resolved = getConfigWithEnvOverrides({
                    ...mockBaseConfig,
                    webIntegrityMintEnabled: false,
                    webIntegrityBearerEnabled: false,
                    webIntegrityEnrolEnabled: false,
                })

                expect(resolved.webIntegrityMintEnabled).toBe(false)
                expect(resolved.webIntegrityBearerEnabled).toBe(false)
                expect(resolved.webIntegrityEnrolEnabled).toBe(false)
            })

            test('coerces the enrol flag as true when WEB_INTEGRITY_ENROL_ENABLED is "true"', () => {
                process.env.WEB_INTEGRITY_ENROL_ENABLED = 'true'

                const overrides = loadEnvOverrides()

                expect(overrides.webIntegrityEnrolEnabled).toBe(true)
            })

            test('coerces the enrol flag as false for any value other than "true"', () => {
                process.env.WEB_INTEGRITY_ENROL_ENABLED = 'false'

                const overrides = loadEnvOverrides()

                expect(overrides.webIntegrityEnrolEnabled).toBe(false)
            })
        })
    })
})
