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
    describe,
    it,
    test,
    expect,
    vi,
    beforeEach,
    beforeAll,
    afterEach,
} from 'vitest'
import { config } from '@perawallet/wallet-core-config'
import type {
    ChainId,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { setIntegrityTokenProvider } from '../integrity-token-provider'
import { redactContextError } from '../../utils/redaction'

// Mock logger. Hoisted (like the ky mocks below) because vi.mock factories
// are hoisted above all imports, so a plain `const` declared here (instead of
// via vi.hoisted) would not exist yet when this factory runs.
const mockLogger = vi.hoisted(() => ({
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    critical: vi.fn(),
}))
vi.mock('../../utils', async importOriginal => ({
    ...(await importOriginal<typeof import('../../utils')>()),
    logger: mockLogger,
}))

// Shared fixtures for the @perawallet/wallet-core-config mock below AND for
// test bodies that assert on per-network values directly. Hoisted because a
// vi.mock factory can't reference a later plain `const` (see the mockLogger
// comment above) and because test bodies need the same values the mock
// hands back, without duplicating the fixture data in two places.
const {
    mockNetworks,
    backendUrlByNetwork,
    servicesByScopeKey,
    extraScopes,
    switchedOffChainIds,
    refusedScopeKeys,
    resetMockScopeConfig,
} = vi.hoisted(() => {
    const mockNetworks = {
        testnet: 'testnet',
        mainnet: 'mainnet',
        betanet: 'betanet',
        custom: 'custom',
    }

    // Only MainNet and TestNet have real Pera backend deployments. BetaNet
    // and `custom` are absent from this table entirely — mirrored below by
    // getPeraServicesConfig's `?? ''`, which is what buildClientsFor reads to
    // decide whether a scope has a Pera deployment.
    const backendUrlByNetwork: Record<string, string> = {
        mainnet: 'https://mainnet.pera.algo',
        testnet: 'https://testnet.pera.algo',
    }

    // Which Pera services each scope's configuration lists, keyed
    // `chainId/networkId`. Mirrors the real table: MainNet and TestNet list
    // every service, BetaNet and custom none. A test may narrow an entry;
    // resetMockScopeConfig (afterEach) restores it.
    const servicesByScopeKey: Record<string, string[]> = {}

    // Scopes beyond the four Algorand ones, e.g. a fixture chain, each with
    // the deployment serving it.
    const extraScopes: Array<{
        scope: { chainId: string; networkId: string }
        deployment: 'live' | 'developer'
    }> = []

    // Chains whose remote kill switch is on; resetMockScopeConfig clears it.
    const switchedOffChainIds = new Set<string>()
    // `chainId/networkId` of scopes the backend refuses; cleared the same way.
    const refusedScopeKeys = new Set<string>()

    const resetMockScopeConfig = () => {
        extraScopes.length = 0
        switchedOffChainIds.clear()
        refusedScopeKeys.clear()
        for (const key of Object.keys(servicesByScopeKey)) {
            delete servicesByScopeKey[key]
        }
        const everyService = [
            'accounts',
            'assets',
            'prices',
            'history',
            'devices',
            'notifications',
            'blockFollowing',
        ]
        servicesByScopeKey['algorand/mainnet'] = [...everyService]
        servicesByScopeKey['algorand/testnet'] = [...everyService]
    }
    resetMockScopeConfig()

    return {
        mockNetworks,
        backendUrlByNetwork,
        servicesByScopeKey,
        extraScopes,
        switchedOffChainIds,
        refusedScopeKeys,
        resetMockScopeConfig,
    }
})

// Mock config. The scope getters stand in for the real scope table
// (packages/config/src/network-config.ts): the fixtures above cover the four
// Algorand scopes, and betanet/custom's `backendUrl` is empty — mirroring the
// real table's empty rows — rather than a value borrowed from another network.
vi.mock('@perawallet/wallet-core-config', () => {
    type Scope = { chainId: string; networkId: string }
    const isAlgorand = (scope: Scope) => scope.chainId === 'algorand'
    const findExtraScope = (scope: Scope) =>
        extraScopes.find(
            extra =>
                extra.scope.chainId === scope.chainId &&
                extra.scope.networkId === scope.networkId,
        )

    return {
        config: {
            debugEnabled: true,
            backendAPIKey: 'test-api-key',
            // Not per-network: the backup service is one global endpoint, so every
            // network's `backup` client is built against this same prefix.
            backupBaseUrl: 'https://backup.test.perawallet.app/',
            webIntegrityBearerEnabled: false,
        },
        configuredScopes: () => [
            ...Object.values(mockNetworks).map(network => ({
                chainId: 'algorand',
                networkId: network,
            })),
            ...extraScopes.map(extra => extra.scope),
        ],
        getPeraDeploymentConfig: (deployment: string) => ({
            backendUrl:
                backendUrlByNetwork[
                    deployment === 'live' ? 'mainnet' : 'testnet'
                ] ?? '',
        }),
        peraDeploymentOf: (scope: Scope) =>
            isAlgorand(scope)
                ? ({ mainnet: 'live', testnet: 'developer' } as const)[
                      scope.networkId as 'mainnet' | 'testnet'
                  ]
                : findExtraScope(scope)?.deployment,
        isPeraBackendSwitchedOff: (chainId: string) =>
            switchedOffChainIds.has(chainId),
        isPeraScopeRefused: (scope: Scope) =>
            refusedScopeKeys.has(`${scope.chainId}/${scope.networkId}`),
        markPeraScopeRefused: (scope: Scope) => {
            refusedScopeKeys.add(`${scope.chainId}/${scope.networkId}`)
        },
        hasPeraService: (scope: Scope, service: string) =>
            servicesByScopeKey[`${scope.chainId}/${scope.networkId}`]?.includes(
                service,
            ) ?? false,
    }
})

// Mock ky with hooks support
const { mockKy, mockJson, mockText, mockStatus, capturedHooks } = vi.hoisted(
    () => {
        const mockJson = vi.fn()
        const mockText = vi.fn()
        const mockStatus = { value: 200 }
        const capturedHooks: any = {
            beforeRequest: [],
            afterResponse: [],
            beforeError: [],
            beforeRetry: [],
        }

        const mockKy: any = vi.fn(async (path: string, options: any) => {
            // ky always provides a `context` object on hook state
            const hookOptions = { ...options, context: options.context ?? {} }
            // Execute beforeRequest hooks
            const mockRequest = {
                url: path,
                headers: new Map<string, string>(),
            }
            if (capturedHooks.beforeRequest) {
                for (const hook of capturedHooks.beforeRequest) {
                    await hook({
                        request: mockRequest,
                        options: hookOptions,
                        retryCount: 0,
                    })
                }
            }

            const response = {
                json: mockJson,
                text: mockText,
                status: mockStatus.value,
                statusText: 'OK',
            }

            // Execute afterResponse hooks
            if (capturedHooks.afterResponse) {
                for (const hook of capturedHooks.afterResponse) {
                    await hook({
                        request: mockRequest,
                        options: hookOptions,
                        response,
                        retryCount: 0,
                    })
                }
            }

            return response
        })

        // Each ky.create() call returns its OWN callable instance with its
        // OWN `extend` spy — additive to the shared mockKy/mockKy.extend
        // below, so a per-client question ("did algod's instance get
        // extended, not just pera's?") is answerable, while every existing
        // assertion against the shared singletons keeps working: invocation
        // always delegates through to the shared `mockKy` (so
        // `expect(mockKy).toHaveBeenCalledWith(...)` still sees it), and
        // `.extend()` always also calls the shared `mockKy.extend` (so the
        // `toHaveBeenCalledTimes`/hook-merge assertions on it stay accurate).
        const makeClientInstance = () => {
            const instance: any = vi.fn(async (path: string, options: any) =>
                mockKy(path, options),
            )
            instance.extend = vi.fn((config: any) => {
                mockKy.extend(config)
                return instance
            })
            return instance
        }

        mockKy.create = vi.fn((config: any) => {
            // Every client is built the same way now — including the `pera`
            // client of a network with no deployment, whose prefix is simply
            // `''`. Nothing ever calls that one: createFetchClient throws a
            // PeraServiceUnavailableError before it reaches ky, which is what
            // "mockKy was never called" asserts below.
            if (config.hooks) {
                Object.assign(capturedHooks, config.hooks)
            }
            return makeClientInstance()
        })

        mockKy.extend = vi.fn((config: any) => {
            // Merge hooks from extend
            if (config.hooks) {
                Object.keys(config.hooks).forEach(hookType => {
                    capturedHooks[hookType] = config.hooks[hookType]
                })
            }
            return mockKy
        })

        return { mockKy, mockJson, mockText, mockStatus, capturedHooks }
    },
)

// Name-based stand-ins for ky's error classifiers — enough fidelity for the
// beforeError hook branches under test.
class MockHTTPError extends Error {
    response?: { status: number; headers: Headers }
    constructor(status: number, headers: Record<string, string> = {}) {
        super(`Request failed with status code ${status}`)
        this.name = 'HTTPError'
        // Real ky hands back a `Response`, so `headers` is always present and
        // `.get()` returns null for an absent header — the logError branches
        // read it directly.
        this.response = { status, headers: new Headers(headers) }
    }
}

vi.mock('ky', () => ({
    default: mockKy,
    HTTPError: MockHTTPError,
    isHTTPError: (error: unknown) => error instanceof MockHTTPError,
    isTimeoutError: (error: unknown) =>
        error instanceof Error && error.name === 'TimeoutError',
    isNetworkError: (error: unknown) =>
        error instanceof Error && error.name === 'TypeError',
}))

// Shared with the `integrity bearer header` describe block below: reaches a client's `beforeRequest` hooks via the
// config captured by the mocked `ky.create`, without exporting anything from
// query-client.ts just for tests.
type CapturedClientConfig = {
    prefix: string
    hooks: {
        beforeRequest: Array<
            (state: { request: { headers: Map<string, string> } }) => void
        >
    }
}

const findClientConfig = (prefix: string): CapturedClientConfig | undefined =>
    mockKy.create.mock.calls.find(
        ([clientConfig]: [CapturedClientConfig]) =>
            clientConfig.prefix === prefix,
    )?.[0]

// The instance actually returned for a given prefix's ky.create() call —
// i.e. the per-client object `updateBackendHeaders` calls `.extend()` on.
// Pairs with findClientConfig's index into `mockKy.create.mock.calls` to
// read the matching `mockKy.create.mock.results` entry, so a test can assert
// on WHICH client's `.extend` spy fired, not just how many times some spy
// fired somewhere.
const findClientInstance = (prefix: string): any => {
    const index = mockKy.create.mock.calls.findIndex(
        ([clientConfig]: [CapturedClientConfig]) =>
            clientConfig.prefix === prefix,
    )
    return index === -1 ? undefined : mockKy.create.mock.results[index]?.value
}

describe('queryClient', () => {
    beforeEach(async () => {
        vi.clearAllMocks()
        Object.values(mockLogger).forEach(mock => mock.mockClear())
        mockStatus.value = 200
        // The query-client reads JSON via response.text() so it can
        // distinguish empty-body / 204 from real JSON. Mirror json → text
        // by default so existing tests that only stub `mockJson` still work;
        // individual tests can mockReset+mockResolvedValue on mockText to
        // exercise empty-body / malformed cases.
        mockText.mockImplementation(async () => {
            const data = await mockJson()
            return data === undefined ? '' : JSON.stringify(data)
        })
    })

    afterEach(() => {
        resetMockScopeConfig()
    })

    it('should make a successful request to pera backend on mainnet', async () => {
        const { queryClient } = await import('../query-client')
        const mockData = { success: true }
        mockJson.mockResolvedValue(mockData)

        const response = await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test-endpoint',
            method: 'GET',
        })

        expect(response.data).toEqual(mockData)
        expect(response.status).toBe(200)
    })

    it('should throw an error if URL is missing', async () => {
        const { queryClient } = await import('../query-client')
        await expect(
            queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                url: '',
                method: 'GET',
            }),
        ).rejects.toThrow('URL is required')
    })

    it('should handle request with params', async () => {
        const { queryClient } = await import('../query-client')
        const mockData = { result: 'ok' }
        mockJson.mockResolvedValue(mockData)

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test',
            method: 'GET',
            params: { limit: 10, offset: 0 },
        })

        expect(mockKy).toHaveBeenCalledWith(
            'test',
            expect.objectContaining({
                searchParams: { limit: 10, offset: 0 },
            }),
        )
    })

    it('should strip leading slash from URL', async () => {
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test-with-slash',
            method: 'GET',
        })

        // Should call with slash removed
        expect(mockKy).toHaveBeenCalledWith(
            'test-with-slash',
            expect.any(Object),
        )
    })

    it('logs a failed request at debug level', async () => {
        const { queryClient } = await import('../query-client')

        const testError = new Error('Test error')
        mockJson.mockRejectedValue(testError)

        await expect(
            queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                url: '/test',
                method: 'GET',
            }),
        ).rejects.toThrow('Test error')

        expect(mockLogger.debug).toHaveBeenCalledWith('Query error', {
            error: testError,
        })
    })

    it('should handle URL without leading slash', async () => {
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: 'test-no-slash',
            method: 'GET',
        })

        // Should call with URL as-is
        expect(mockKy).toHaveBeenCalledWith('test-no-slash', expect.any(Object))
    })

    it('should handle request with data', async () => {
        const { queryClient } = await import('../query-client')
        const mockData = { success: true }
        mockJson.mockResolvedValue(mockData)

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test',
            method: 'POST',
            data: { name: 'test' },
        })

        expect(mockKy).toHaveBeenCalledWith(
            'test',
            expect.objectContaining({
                json: { name: 'test' },
            }),
        )
    })

    it('forwards a per-request timeout to ky when provided', async () => {
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/chart',
            method: 'GET',
            timeout: 30_000,
        })

        expect(mockKy).toHaveBeenCalledWith(
            'chart',
            expect.objectContaining({ timeout: 30_000 }),
        )
    })

    it('omits timeout so ky uses its default when none is provided', async () => {
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test',
            method: 'GET',
        })

        const options = mockKy.mock.calls.at(-1)?.[1]
        expect(options).not.toHaveProperty('timeout')
    })

    it('forwards a per-request retry override to ky', async () => {
        const { queryClient, IDEMPOTENT_POST_RETRY } =
            await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/integrity/challenge',
            method: 'POST',
            retry: IDEMPOTENT_POST_RETRY,
        })

        expect(mockKy).toHaveBeenCalledWith(
            'integrity/challenge',
            expect.objectContaining({ retry: IDEMPOTENT_POST_RETRY }),
        )
    })

    it('hands a per-request expected-failure check to the error hook through ky context', async () => {
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })
        const isExpectedFailure = () => true

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/v1/ramp/regions/',
            method: 'GET',
            isExpectedFailure,
        })

        expect(mockKy).toHaveBeenCalledWith(
            'v1/ramp/regions/',
            expect.objectContaining({
                context: expect.objectContaining({ isExpectedFailure }),
            }),
        )
    })

    it('omits retry so the client-level config applies when none is provided', async () => {
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test',
            method: 'GET',
        })

        const options = mockKy.mock.calls.at(-1)?.[1]
        expect(options).not.toHaveProperty('retry')
    })

    it("builds every deployment's Pera client on first use, never at import time", async () => {
        vi.resetModules()
        mockKy.create.mockClear()

        const { queryClient } = await import('../query-client')

        // Importing this module must not call config's getters: several
        // consuming packages' tests mock them as bare vi.fn()s with no
        // default return, and building eagerly at import time crashes those
        // suites during collection (see packages/card's lsig.spec.ts).
        expect(mockKy.create).not.toHaveBeenCalled()

        mockJson.mockResolvedValue({ status: 'ok' })
        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            method: 'GET',
            url: '/v1/status',
        })

        // One request builds both deployments' Pera clients and the one backup
        // client, since the gate is shared rather than a build-on-miss.
        expect(mockKy.create).toHaveBeenCalledTimes(3)

        // Every client is built uniformly — a `prefix` and the same retry
        // policy. No client is special-cased at construction time; the
        // "no Pera deployment" refusal lives on the request path instead.
        for (const [clientConfig] of mockKy.create.mock.calls) {
            expect(clientConfig).toMatchObject({ retry: { limit: 1 } })
            expect(clientConfig.prefix).toBeTypeOf('string')
        }
    })

    test('a network with no Pera deployment throws instead of reaching a backend', async () => {
        // The failure must happen BEFORE ky is invoked at all: asserting
        // mockKy was never called is what distinguishes "refused to send"
        // from "sent somewhere and failed" — and, since real ky would build
        // the Request synchronously in its constructor, it is also what stops
        // the typed error degrading into a URL-parse TypeError.
        mockKy.mockClear()

        const { queryClient } = await import('../query-client')
        // Dynamically imported (not the file's static top-level import):
        // several earlier tests call vi.resetModules(), which makes a later
        // *static* import's class reference stale — the error queryClient
        // throws would be an instance of a DIFFERENT (freshly re-evaluated)
        // PeraServiceUnavailableError class, failing toBeInstanceOf below
        // for reasons unrelated to the behavior under test. Importing here
        // guarantees both come from the same module registry snapshot.
        const {
            PeraServiceUnavailableError: FreshPeraServiceUnavailableError,
        } = await import('../../errors/pera-service')

        const refused = queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'betanet' },
            method: 'GET',
            url: '/v1/assets/',
        })

        await expect(refused).rejects.toBeInstanceOf(
            FreshPeraServiceUnavailableError,
        )
        await expect(refused).rejects.toMatchObject({
            targetKey: 'algorand/betanet',
            isSwitchedOff: false,
        })

        expect(mockKy).not.toHaveBeenCalled()
    })

    test('a backup request names no target and reaches the backup client', async () => {
        vi.resetModules()
        mockKy.create.mockClear()
        mockKy.mockClear()
        mockJson.mockResolvedValue({ ok: true })
        const { queryClient } = await import('../query-client')

        await queryClient({
            backend: 'backup',
            method: 'GET',
            url: '/backup/manifest',
        })

        expect(
            findClientInstance('https://backup.test.perawallet.app/'),
        ).toHaveBeenCalledTimes(1)
    })

    test('Pera-backed networks still reach their own backend', async () => {
        mockKy.mockClear()
        mockJson.mockResolvedValue({ results: [] })

        const { queryClient } = await import('../query-client')

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'testnet' },
            method: 'GET',
            url: '/v1/assets/',
        })

        expect(mockKy).toHaveBeenCalled()
    })

    describe('a chain whose remote kill switch is on', () => {
        test.each([[undefined], ['prices']] as const)(
            'its scope request is refused before ky (service: %s), while a deployment request still goes out',
            async service => {
                vi.resetModules()
                mockKy.mockClear()
                switchedOffChainIds.add('algorand')
                const { queryClient } = await import('../query-client')
                const {
                    PeraServiceUnavailableError:
                        FreshPeraServiceUnavailableError,
                } = await import('../../errors/pera-service')

                const refused = queryClient({
                    backend: 'pera',
                    scope: { chainId: 'algorand', networkId: 'mainnet' },
                    service,
                    method: 'GET',
                    url: '/v1/assets/',
                })

                await expect(refused).rejects.toBeInstanceOf(
                    FreshPeraServiceUnavailableError,
                )
                await expect(refused).rejects.toMatchObject({
                    isSwitchedOff: true,
                })
                expect(mockKy).not.toHaveBeenCalled()

                mockJson.mockResolvedValue({ results: [] })
                await queryClient({
                    backend: 'pera',
                    deployment: 'live',
                    method: 'GET',
                    url: '/v1/currencies/',
                })
                expect(mockKy).toHaveBeenCalledTimes(1)
            },
        )

        test('the next request goes through once the switch is off again', async () => {
            vi.resetModules()
            mockKy.mockClear()
            mockJson.mockResolvedValue({ results: [] })
            const { queryClient } = await import('../query-client')
            const request = () =>
                queryClient({
                    backend: 'pera',
                    scope: { chainId: 'algorand', networkId: 'mainnet' },
                    method: 'GET',
                    url: '/v1/assets/',
                })

            switchedOffChainIds.add('algorand')
            await expect(request()).rejects.toThrow()
            switchedOffChainIds.delete('algorand')
            await request()

            expect(mockKy).toHaveBeenCalledTimes(1)
        })
    })

    describe('Pera deployments', () => {
        test.each([
            ['live', 'https://mainnet.pera.algo'],
            ['developer', 'https://testnet.pera.algo'],
        ] as const)(
            'a %s deployment target reaches its own host',
            async (deployment, host) => {
                vi.resetModules()
                mockKy.create.mockClear()
                const { queryClient } = await import('../query-client')
                mockJson.mockResolvedValue({ results: [] })

                await queryClient({
                    backend: 'pera',
                    deployment,
                    method: 'GET',
                    url: '/v1/currencies/',
                })

                expect(findClientInstance(host)).toHaveBeenCalledTimes(1)
            },
        )

        test('a deployment the build has no host for is refused before ky', async () => {
            const saved = backendUrlByNetwork.testnet
            delete backendUrlByNetwork.testnet
            try {
                vi.resetModules()
                mockKy.mockClear()
                const { queryClient } = await import('../query-client')
                const {
                    PeraServiceUnavailableError:
                        FreshPeraServiceUnavailableError,
                } = await import('../../errors/pera-service')

                const request = queryClient({
                    backend: 'pera',
                    deployment: 'developer',
                    method: 'GET',
                    url: '/v1/currencies/',
                })

                await expect(request).rejects.toBeInstanceOf(
                    FreshPeraServiceUnavailableError,
                )
                await expect(request).rejects.toMatchObject({
                    scope: undefined,
                    targetKey: 'deployment/developer',
                })
                expect(mockKy).not.toHaveBeenCalled()
            } finally {
                backendUrlByNetwork.testnet = saved
            }
        })
    })

    describe('Pera services by scope', () => {
        // A chain id outside the compiled-in union, standing in for a chain
        // package that is not built in.
        const FIXTURE_MAINNET: ChainScope = {
            chainId: 'fixture' as unknown as ChainId,
            networkId: 'mainnet',
        }

        test('a scope with no configuration is refused before ky, whether or not it names a service', async () => {
            vi.resetModules()
            mockKy.mockClear()
            const { queryClient } = await import('../query-client')
            // Imported here for the same stale-class reason as the betanet test above.
            const {
                PeraServiceUnavailableError: FreshPeraServiceUnavailableError,
            } = await import('../../errors/pera-service')

            for (const service of [undefined, 'prices'] as const) {
                const request = queryClient({
                    backend: 'pera',
                    scope: FIXTURE_MAINNET,
                    service,
                    method: 'GET',
                    url: '/v1/prices/',
                })

                await expect(request).rejects.toBeInstanceOf(
                    FreshPeraServiceUnavailableError,
                )
                await expect(request).rejects.toMatchObject({
                    scope: FIXTURE_MAINNET,
                    service,
                })
            }
            expect(mockKy).not.toHaveBeenCalled()
        })

        test('a configured scope serves only the services its configuration lists', async () => {
            extraScopes.push({ scope: FIXTURE_MAINNET, deployment: 'live' })
            servicesByScopeKey['fixture/mainnet'] = ['prices']
            vi.resetModules()
            mockKy.create.mockClear()
            const { queryClient } = await import('../query-client')
            const {
                PeraServiceUnavailableError: FreshPeraServiceUnavailableError,
            } = await import('../../errors/pera-service')
            mockJson.mockResolvedValue({ results: [] })

            await expect(
                queryClient({
                    backend: 'pera',
                    scope: FIXTURE_MAINNET,
                    service: 'prices',
                    method: 'GET',
                    url: '/v1/prices/',
                }),
            ).resolves.toBeDefined()
            const fixturePeraClient = findClientInstance(
                'https://mainnet.pera.algo',
            )
            expect(fixturePeraClient).toHaveBeenCalledTimes(1)

            const refused = queryClient({
                backend: 'pera',
                scope: FIXTURE_MAINNET,
                service: 'assets',
                method: 'GET',
                url: '/v1/assets/',
            })

            await expect(refused).rejects.toBeInstanceOf(
                FreshPeraServiceUnavailableError,
            )
            await expect(refused).rejects.toMatchObject({
                scope: FIXTURE_MAINNET,
                service: 'assets',
            })
            expect(fixturePeraClient).toHaveBeenCalledTimes(1)
        })

        test('a request naming a service its scope lacks is refused', async () => {
            servicesByScopeKey['algorand/mainnet'] = ['prices']
            mockKy.mockClear()
            const { queryClient } = await import('../query-client')
            const {
                PeraServiceUnavailableError: FreshPeraServiceUnavailableError,
            } = await import('../../errors/pera-service')
            mockJson.mockResolvedValue({ results: [] })

            const refused = queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                service: 'assets',
                method: 'GET',
                url: '/v1/assets/',
            })

            await expect(refused).rejects.toBeInstanceOf(
                FreshPeraServiceUnavailableError,
            )
            await expect(refused).rejects.toMatchObject({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                service: 'assets',
            })
            expect(mockKy).not.toHaveBeenCalled()

            await queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                service: 'prices',
                method: 'GET',
                url: '/v1/prices/',
            })
            expect(mockKy).toHaveBeenCalledTimes(1)
        })

        test('a listed service is still refused where the scope has no Pera deployment', async () => {
            servicesByScopeKey['algorand/betanet'] = ['prices']
            mockKy.mockClear()
            const { queryClient } = await import('../query-client')
            const {
                PeraServiceUnavailableError: FreshPeraServiceUnavailableError,
            } = await import('../../errors/pera-service')

            await expect(
                queryClient({
                    backend: 'pera',
                    scope: { chainId: 'algorand', networkId: 'betanet' },
                    service: 'prices',
                    method: 'GET',
                    url: '/v1/prices/',
                }),
            ).rejects.toBeInstanceOf(FreshPeraServiceUnavailableError)
            expect(mockKy).not.toHaveBeenCalled()
        })
    })

    it('updateBackendHeaders reaches every deployment even when called before any request', async () => {
        vi.resetModules()
        mockKy.extend.mockClear()
        const { updateBackendHeaders } = await import('../query-client')

        updateBackendHeaders(new Map([['X-Custom-Header', 'custom-value']]))

        // 2 deployments' Pera clients plus the backup client.
        expect(mockKy.extend).toHaveBeenCalledTimes(3)
    })

    it('does not re-append the request logger when extending clients', async () => {
        const { updateBackendHeaders } = await import('../query-client')

        updateBackendHeaders(new Map([['X-Custom-Header', 'custom-value']]))

        const extendConfig = mockKy.extend.mock.calls.at(-1)?.[0]
        const hookNames = extendConfig.hooks.beforeRequest.map(
            (hook: { name: string }) => hook.name,
        )
        expect(hookNames).not.toContain('logRequest')
    })

    it('should call updateBackendHeaders to extend clients', async () => {
        const { updateBackendHeaders, queryClient } =
            await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        const customHeaders = new Map<string, string>()
        customHeaders.set('X-Custom-Header', 'custom-value')

        updateBackendHeaders(customHeaders)

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test',
            method: 'GET',
        })

        // Verify extend was called
        expect(mockKy.extend).toHaveBeenCalled()
    })

    it('should set Content-Type and API key headers via setStandardHeaders', async () => {
        // capturedHooks is a shared singleton overwritten by every `ky.create`
        // call (see "does not re-append the request logger" above), so it ends
        // up holding the last-created client's hooks rather than the pera
        // client's — grab the real `setStandardHeaders` directly off the
        // mainnet pera client's create() call instead.
        //
        // Two things this must NOT assume, both since the runtime-network work
        // made client construction lazy:
        //  - that importing the module creates any client at all. It does not
        //    ("NEVER at module import time" — see `ensureClientsBuilt`), so a
        //    request has to run first to trigger the build.
        //  - that the pera client is `mock.calls[0]`. `ensureClientsBuilt`
        //    builds every network's algod/indexer/pera in one pass, so the
        //    client is located by its prefix, not by call order.
        type PeraClientConfig = {
            prefix: string
            hooks: {
                beforeRequest: Array<
                    (state: { request: { headers: Headers } }) => void
                >
            }
        }

        vi.resetModules()
        mockKy.create.mockClear()
        const { queryClient } = await import('../query-client')
        mockJson.mockResolvedValue({ success: true })

        await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/test',
            method: 'GET',
        })

        const mainnetPeraClientConfig = mockKy.create.mock.calls.find(
            ([clientConfig]: [PeraClientConfig]) =>
                clientConfig.prefix === 'https://mainnet.pera.algo',
        )?.[0] as PeraClientConfig | undefined

        expect(mainnetPeraClientConfig).toBeDefined()

        const [setStandardHeaders] = (
            mainnetPeraClientConfig as PeraClientConfig
        ).hooks.beforeRequest

        const request = { headers: new Headers() }
        setStandardHeaders({ request })

        expect(request.headers.get('content-type')).toBe('application/json')
        expect(request.headers.get('x-api-key')).toBe('test-api-key')
    })

    describe('integrity bearer header', () => {
        // setStandardHeaders is module-private; reached via the config
        // captured by the mocked ky.create for the Pera client, rather than
        // exporting it just for tests.
        let setStandardHeadersUnderTest: (state: {
            request: { headers: Map<string, string> }
        }) => void
        // vi.resetModules() gives the re-imported query-client.ts a BRAND NEW
        // mocked config/provider instance, distinct from this file's static
        // top-level imports — mutating the stale top-level `config` would
        // never reach a hook captured from the fresh module. These are
        // re-imported in the SAME resetModules generation as query-client so
        // they refer to the exact objects its closures read from.
        let scopedConfig: typeof config
        let scopedSetIntegrityTokenProvider: typeof setIntegrityTokenProvider

        beforeAll(async () => {
            vi.resetModules()
            mockKy.create.mockClear()
            const { queryClient } = await import('../query-client')
            const configModule = await import('@perawallet/wallet-core-config')
            const providerModule = await import('../integrity-token-provider')
            scopedConfig = configModule.config
            scopedSetIntegrityTokenProvider =
                providerModule.setIntegrityTokenProvider
            mockJson.mockResolvedValue({ status: 'ok' })

            await queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                method: 'GET',
                url: '/warm-up',
            })

            const peraConfig = findClientConfig(
                backendUrlByNetwork.mainnet,
            ) as CapturedClientConfig
            setStandardHeadersUnderTest = peraConfig.hooks.beforeRequest[0]
        })

        afterEach(() => {
            scopedSetIntegrityTokenProvider(() => null)
        })

        it('attaches the bearer token when the flag is on and a token exists', () => {
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            scopedSetIntegrityTokenProvider(() => 'jwt-value')

            const headers = new Map<string, string>()
            setStandardHeadersUnderTest({ request: { headers } })

            expect(headers.get('Authorization')).toBe('Bearer jwt-value')
        })

        it('attaches nothing when the flag is off', () => {
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
            scopedSetIntegrityTokenProvider(() => 'jwt-value')

            const headers = new Map<string, string>()
            setStandardHeadersUnderTest({ request: { headers } })

            expect(headers.has('Authorization')).toBe(false)
        })

        it('attaches nothing when there is no token', () => {
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            scopedSetIntegrityTokenProvider(() => null)

            const headers = new Map<string, string>()
            setStandardHeadersUnderTest({ request: { headers } })

            expect(headers.has('Authorization')).toBe(false)
        })

        it('attaches nothing when the flag is off and there is no token', () => {
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
            scopedSetIntegrityTokenProvider(() => null)

            const headers = new Map<string, string>()
            setStandardHeadersUnderTest({ request: { headers } })

            expect(headers.has('Authorization')).toBe(false)
        })
    })

    describe('Accept-Language header', () => {
        let setStandardHeadersUnderTest: (state: {
            request: { headers: Map<string, string> }
        }) => void
        // Same resetModules generation as query-client, so this setter
        // writes the locale its header hook reads.
        let scopedSetActiveLocale: (locale: string) => void

        beforeAll(async () => {
            vi.resetModules()
            mockKy.create.mockClear()
            const { queryClient } = await import('../query-client')
            scopedSetActiveLocale = (await import('../../utils'))
                .setActiveLocale
            mockJson.mockResolvedValue({ status: 'ok' })

            await queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                method: 'GET',
                url: '/warm-up',
            })

            const peraConfig = findClientConfig(
                backendUrlByNetwork.mainnet,
            ) as CapturedClientConfig
            setStandardHeadersUnderTest = peraConfig.hooks.beforeRequest[0]
        })

        afterEach(() => {
            scopedSetActiveLocale('en')
        })

        it("sends the app's language, not the device's", () => {
            scopedSetActiveLocale('de')

            const headers = new Map<string, string>()
            setStandardHeadersUnderTest({ request: { headers } })

            expect(headers.get('Accept-Language')).toBe('de,en;q=0.8')
        })

        it('follows a language change on the next request', () => {
            const headers = new Map<string, string>()
            setStandardHeadersUnderTest({ request: { headers } })
            expect(headers.get('Accept-Language')).toBe('en')

            scopedSetActiveLocale('tr')
            setStandardHeadersUnderTest({ request: { headers } })

            expect(headers.get('Accept-Language')).toBe('tr,en;q=0.8')
        })
    })

    it('returns undefined data for 200 with an empty body (no SyntaxError)', async () => {
        const { queryClient } = await import('../query-client')
        mockText.mockReset()
        mockText.mockResolvedValue('')

        const response = await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/empty-success',
            method: 'GET',
        })

        expect(response.data).toBeUndefined()
        expect(response.status).toBe(200)
    })

    it('returns undefined data for 204 No Content', async () => {
        const { queryClient } = await import('../query-client')
        mockStatus.value = 204
        mockText.mockReset()
        mockText.mockResolvedValue('')

        const response = await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/no-content',
            method: 'DELETE',
        })

        expect(response.data).toBeUndefined()
        expect(response.status).toBe(204)
    })

    it('returns undefined data for whitespace-only bodies', async () => {
        const { queryClient } = await import('../query-client')
        mockText.mockReset()
        mockText.mockResolvedValue('   \n\t')

        const response = await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/whitespace-body',
            method: 'GET',
        })

        expect(response.data).toBeUndefined()
    })

    it('still surfaces malformed JSON as a parse error, normalized to PeraNetworkError', async () => {
        const { queryClient } = await import('../query-client')
        const { isPeraNetworkError } = await import('../../errors/network')
        mockText.mockReset()
        mockText.mockResolvedValue('{not valid json')

        const error = await queryClient({
            backend: 'pera',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            url: '/broken',
            method: 'GET',
        }).catch((thrown: unknown) => thrown)

        expect(isPeraNetworkError(error)).toBe(true)
        expect((error as { kind: string }).kind).toBe('unknown')
        expect(
            (error as { originalError?: Error }).originalError,
        ).toBeInstanceOf(SyntaxError)
    })

    describe('integrity refusals and the token wait', () => {
        const peraRequest = (url = '/v1/projects/') => ({
            backend: 'pera' as const,
            scope: { chainId: 'algorand', networkId: 'mainnet' } as ChainScope,
            url,
            method: 'GET' as const,
        })
        const refusal = (
            status: number,
            data?: unknown,
            headers: Record<string, string> = {},
        ) =>
            Object.assign(new MockHTTPError(status), {
                data,
                request: { headers: new Headers(headers) },
            })

        // Same module generation as query-client: earlier blocks reset modules.
        const load = async () => ({
            ...(await import('../query-client')),
            ...(await import('../integrity-token-provider')),
            ...(await import('../../errors/integrity')),
            ...(await import('../../errors/network')),
            scopedConfig: (await import('@perawallet/wallet-core-config'))
                .config,
        })

        afterEach(async () => {
            const {
                setIntegrityTokenProvider: setProvider,
                setIntegrityTokenWaiter,
                scopedConfig,
            } = await load()
            setProvider(() => null)
            setIntegrityTokenWaiter(null)
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
            vi.mocked(scopedConfig).backendAPIKey = 'test-api-key'
        })

        it('throws IntegrityRequiredError for a Pera refusal and tells the realm', async () => {
            const {
                queryClient,
                setOnIntegrityRefused,
                isIntegrityRequiredError,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            const handler = vi.fn()
            const unsubscribe = setOnIntegrityRefused(handler)
            mockKy.mockRejectedValueOnce(
                refusal(403, { code: 'APP_INTEGRITY_TOKEN_REQUIRED' }),
            )

            const error = await queryClient(peraRequest()).catch(
                (thrown: unknown) => thrown,
            )
            unsubscribe()

            expect(isIntegrityRequiredError(error)).toBe(true)
            expect(handler).toHaveBeenCalledWith(error)
        })

        it('keeps a route closed to this platform a network error, and tells the realm nothing', async () => {
            const {
                queryClient,
                setOnIntegrityRefused,
                isIntegrityRequiredError,
                isPeraNetworkError,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            const handler = vi.fn()
            const unsubscribe = setOnIntegrityRefused(handler)
            mockKy.mockRejectedValueOnce(
                refusal(
                    403,
                    { code: 'APP_INTEGRITY_PLATFORM_NOT_ALLOWED' },
                    { Authorization: 'Bearer jwt' },
                ),
            )

            const error = await queryClient(peraRequest()).catch(
                (thrown: unknown) => thrown,
            )
            unsubscribe()

            expect(isIntegrityRequiredError(error)).toBe(false)
            expect(isPeraNetworkError(error)).toBe(true)
            expect(handler).not.toHaveBeenCalled()
        })

        it('never classifies in a build that sends no bearer: native keeps its errors', async () => {
            const {
                queryClient,
                isIntegrityRequiredError,
                isPeraNetworkError,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
            mockKy.mockRejectedValueOnce(
                refusal(403, { code: 'APP_INTEGRITY_TOKEN_REQUIRED' }),
            )

            const error = await queryClient(peraRequest()).catch(
                (thrown: unknown) => thrown,
            )

            expect(isIntegrityRequiredError(error)).toBe(false)
            expect(isPeraNetworkError(error)).toBe(true)
        })

        it('tells the realm when a native build has its token refused, and keeps the network error', async () => {
            const {
                queryClient,
                setOnIntegrityRefused,
                isPeraNetworkError,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
            const handler = vi.fn()
            const unsubscribe = setOnIntegrityRefused(handler)
            mockKy.mockRejectedValueOnce(
                refusal(403, { code: 'APP_INTEGRITY_TOKEN_INVALID' }),
            )

            const error = await queryClient(peraRequest()).catch(
                (thrown: unknown) => thrown,
            )
            unsubscribe()

            expect(isPeraNetworkError(error)).toBe(true)
            expect(handler).toHaveBeenCalledOnce()
            expect(handler.mock.calls[0][0]).toMatchObject({
                code: 'APP_INTEGRITY_TOKEN_INVALID',
                status: 403,
                hadToken: true,
                deployment: 'live',
            })
        })

        it('names the deployment that refused a request addressed to one', async () => {
            const { queryClient, setOnIntegrityRefused, scopedConfig } =
                await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
            const handler = vi.fn()
            const unsubscribe = setOnIntegrityRefused(handler)
            mockKy.mockRejectedValueOnce(
                refusal(403, { code: 'APP_INTEGRITY_TOKEN_INVALID' }),
            )

            await queryClient({
                ...peraRequest(),
                scope: undefined,
                deployment: 'developer',
            }).catch(() => {})
            unsubscribe()

            expect(handler.mock.calls[0][0]).toMatchObject({
                deployment: 'developer',
            })
        })

        it.each([
            ['a missing token', 'pera', 'APP_INTEGRITY_TOKEN_REQUIRED'],
            ['the backup backend', 'backup', 'APP_INTEGRITY_TOKEN_INVALID'],
        ] as const)(
            'tells a native realm nothing about %s',
            async (_, backend, code) => {
                const { queryClient, setOnIntegrityRefused, scopedConfig } =
                    await load()
                vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
                const handler = vi.fn()
                const unsubscribe = setOnIntegrityRefused(handler)
                mockKy.mockRejectedValueOnce(refusal(403, { code }))

                await queryClient({ ...peraRequest(), backend }).catch(() => {})
                unsubscribe()

                expect(handler).not.toHaveBeenCalled()
            },
        )

        it('keeps a backup 401 a network error: that service signs its own requests', async () => {
            const {
                queryClient,
                isIntegrityRequiredError,
                isPeraNetworkError,
            } = await load()
            mockKy.mockRejectedValueOnce(
                refusal(
                    401,
                    { error: 'AUTH_FAILED' },
                    { Authorization: 'Bearer jwt' },
                ),
            )

            const error = await queryClient({
                backend: 'backup',
                url: '/api/v3/backup/register',
                method: 'POST',
            }).catch((thrown: unknown) => thrown)

            expect(isIntegrityRequiredError(error)).toBe(false)
            expect(isPeraNetworkError(error)).toBe(true)
        })

        it('waits for the realm before a guarded request it holds no token for', async () => {
            const {
                queryClient,
                setIntegrityTokenWaiter,
                setIntegrityTokenProvider: setProvider,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            vi.mocked(scopedConfig).backendAPIKey = ''
            const order: string[] = []
            setIntegrityTokenWaiter(async () => {
                order.push('wait')
                setProvider(() => 'jwt')
            })
            mockKy.mockImplementationOnce(async () => {
                order.push('request')
                return { json: mockJson, text: async () => '', status: 200 }
            })

            await queryClient(peraRequest())

            expect(order).toEqual(['wait', 'request'])
        })

        it('refuses on the device a keyless request still without a token after the wait, and tells the realm', async () => {
            const {
                queryClient,
                setIntegrityTokenWaiter,
                setOnIntegrityRefused,
                isIntegrityRequiredError,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            vi.mocked(scopedConfig).backendAPIKey = ''
            const waiter = vi.fn(async () => {})
            setIntegrityTokenWaiter(waiter)
            const handler = vi.fn()
            const unsubscribe = setOnIntegrityRefused(handler)

            const error = await queryClient(peraRequest()).catch(
                (thrown: unknown) => thrown,
            )
            unsubscribe()

            expect(waiter).toHaveBeenCalled()
            expect(mockKy).not.toHaveBeenCalled()
            expect(isIntegrityRequiredError(error)).toBe(true)
            expect(error).toMatchObject({ status: 401, hadToken: false })
            expect(handler).toHaveBeenCalledWith(error)
        })

        it('still sends a keyed request without a token: the key is its credential', async () => {
            const { queryClient, scopedConfig } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            mockJson.mockResolvedValue({ ok: true })

            await queryClient(peraRequest())

            expect(mockKy).toHaveBeenCalled()
        })

        it.each([
            ['an integrity call', '/api/v3/public/integrity/challenge', 'none'],
            ['a held token', '/v1/projects/', 'jwt'],
        ])('sends at once for %s', async (_case, url, token) => {
            const {
                queryClient,
                setIntegrityTokenWaiter,
                setIntegrityTokenProvider: setProvider,
                scopedConfig,
            } = await load()
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            setProvider(() => (token === 'none' ? null : token))
            const waiter = vi.fn(async () => {})
            setIntegrityTokenWaiter(waiter)
            mockJson.mockResolvedValue({ ok: true })

            await queryClient(peraRequest(url))

            expect(waiter).not.toHaveBeenCalled()
        })

        it('never waits when the build sends no bearer', async () => {
            const { queryClient, setIntegrityTokenWaiter } = await load()
            const waiter = vi.fn(async () => {})
            setIntegrityTokenWaiter(waiter)
            mockJson.mockResolvedValue({ ok: true })

            await queryClient(peraRequest())

            expect(waiter).not.toHaveBeenCalled()
        })
    })

    describe('the error log for integrity refusals', () => {
        type ErrorHook = (state: unknown) => Error
        // Each client's hooks are reached through the config the mocked
        // ky.create captured, from a fresh module so the clients are built here.
        const buildClients = async () => {
            vi.resetModules()
            mockKy.create.mockClear()
            const { updateBackendHeaders } = await import('../query-client')
            const { config: scopedConfig } =
                await import('@perawallet/wallet-core-config')
            updateBackendHeaders(new Map())
            const errorHookOf = (prefix: string): ErrorHook =>
                (
                    findClientConfig(prefix) as unknown as {
                        hooks: { beforeError: ErrorHook[] }
                    }
                ).hooks.beforeError[0]!
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = true
            return {
                scopedConfig,
                peraHook: errorHookOf(backendUrlByNetwork.mainnet!),
                backupHook: errorHookOf(scopedConfig.backupBaseUrl),
            }
        }
        const refusedWithToken = () =>
            Object.assign(new MockHTTPError(401), {
                data: undefined,
                request: {
                    headers: new Headers({ Authorization: 'Bearer jwt' }),
                },
            })
        const stateFor = (error: Error) => ({
            request: { url: 'https://mainnet.pera.algo/v1/assets' },
            options: { context: { startTime: Date.now() } },
            error,
        })

        afterEach(async () => {
            const { config: scopedConfig } =
                await import('@perawallet/wallet-core-config')
            vi.mocked(scopedConfig).webIntegrityBearerEnabled = false
        })

        it('logs a Pera request refused for its integrity token at info, not error', async () => {
            const { peraHook } = await buildClients()
            const error = refusedWithToken()

            expect(peraHook(stateFor(error))).toBe(error)
            expect(mockLogger.info).toHaveBeenCalledWith(
                'Request refused for its integrity token',
                expect.objectContaining({
                    status: 401,
                    isCredentialSent: true,
                }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
        })

        it('still reports a backup 401 at error: that service signs its own requests', async () => {
            const { backupHook } = await buildClients()

            backupHook(stateFor(refusedWithToken()))

            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.objectContaining({ status: 401 }),
            )
        })
    })

    // The memo lives for the module's lifetime, so each case loads a fresh one.
    describe('a chain the backend refuses', () => {
        const scope = {
            chainId: 'algorand',
            networkId: 'mainnet',
        } as ChainScope
        const request = {
            backend: 'pera' as const,
            scope,
            url: '/api/v4/assets/',
            method: 'POST' as const,
        }
        const chainRefusal = () =>
            Object.assign(new MockHTTPError(422), {
                data: { code: 'chain_not_enabled', error: 'not enabled' },
            })

        beforeEach(() => vi.resetModules())
        afterEach(() => vi.resetModules())

        it.each(['chain_not_enabled', 'unknown_chain'])(
            'a 422 %s rejects as a chain-refused service error and refuses the scope',
            async code => {
                const { queryClient } = await import('../query-client')
                const { isChainRefusedError } =
                    await import('../../errors/network')
                const { PeraServiceUnavailableError } =
                    await import('../../errors/pera-service')
                mockKy.mockRejectedValueOnce(
                    Object.assign(new MockHTTPError(422), {
                        data: { code, error: 'refused' },
                    }),
                )

                const error = await queryClient({
                    ...request,
                    service: 'assets',
                }).catch((thrown: unknown) => thrown)

                expect(error).toBeInstanceOf(PeraServiceUnavailableError)
                expect(error).toMatchObject({
                    isChainRefused: true,
                    scope,
                    service: 'assets',
                })
                expect(isChainRefusedError(error)).toBe(true)
                expect(refusedScopeKeys.has('algorand/mainnet')).toBe(true)
            },
        )

        it('sends nothing more for a refused scope, and still sends for another', async () => {
            const { queryClient } = await import('../query-client')
            const { isChainRefusedError } = await import('../../errors/network')
            mockKy.mockRejectedValueOnce(chainRefusal())
            await queryClient(request).catch(() => undefined)
            const callsAfterFirst = mockKy.mock.calls.length

            const second = await queryClient(request).catch(
                (thrown: unknown) => thrown,
            )

            expect(isChainRefusedError(second)).toBe(true)
            expect(mockKy.mock.calls.length).toBe(callsAfterFirst)

            mockJson.mockResolvedValue({ ok: true })
            const other = await queryClient({
                ...request,
                scope: { chainId: 'algorand', networkId: 'testnet' },
            })
            expect(other.data).toEqual({ ok: true })
        })

        it('sends nothing for a scope its deployment already refuses', async () => {
            const { queryClient } = await import('../query-client')
            const { isChainRefusedError } = await import('../../errors/network')
            refusedScopeKeys.add('algorand/mainnet')

            const error = await queryClient(request).catch(
                (thrown: unknown) => thrown,
            )

            expect(isChainRefusedError(error)).toBe(true)
            expect(mockKy).not.toHaveBeenCalled()
        })

        it('keeps any other 422 a network error', async () => {
            const { queryClient } = await import('../query-client')
            const { PeraNetworkError } = await import('../../errors/network')
            mockKy.mockRejectedValueOnce(
                Object.assign(new MockHTTPError(422), {
                    data: { code: 'invalid_asset_id', error: 'bad id' },
                }),
            )

            const error = await queryClient(request).catch(
                (thrown: unknown) => thrown,
            )

            expect(error).toBeInstanceOf(PeraNetworkError)
            expect(refusedScopeKeys.size).toBe(0)
        })

        it('keeps a refusal of a deployment request a network error', async () => {
            const { queryClient } = await import('../query-client')
            const { PeraNetworkError, isChainRefusedError } =
                await import('../../errors/network')
            mockKy.mockRejectedValueOnce(chainRefusal())

            const error = await queryClient({
                backend: 'pera',
                deployment: 'live',
                url: '/api/v4/devices/',
                method: 'POST',
            }).catch((thrown: unknown) => thrown)

            expect(error).toBeInstanceOf(PeraNetworkError)
            expect(isChainRefusedError(error)).toBe(true)
            expect(refusedScopeKeys.size).toBe(0)
        })

        it('still asks again after any other failure', async () => {
            const { queryClient } = await import('../query-client')
            mockKy.mockRejectedValueOnce(new MockHTTPError(500))
            await queryClient(request).catch(() => undefined)
            mockJson.mockResolvedValue({ ok: true })

            const response = await queryClient(request)

            expect(response.data).toEqual({ ok: true })
        })

        it('logs the refusal at info level, never warn or error', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://mainnet.pera.algo/api/v4/assets/' },
                options: { context: { startTime: Date.now() } },
                error: chainRefusal(),
            })

            expect(mockLogger.info).toHaveBeenCalledWith(
                'Request refused chain',
                expect.objectContaining({ status: 422 }),
            )
            expect(mockLogger.warn).not.toHaveBeenCalled()
            expect(mockLogger.error).not.toHaveBeenCalled()
        })
    })

    it('logs a chain refusal whose code is nested under details at info, never at error', async () => {
        await import('../query-client')
        const [beforeError] = capturedHooks.beforeError

        await beforeError({
            request: { url: 'https://mainnet.pera.algo/api/v4/assets/' },
            options: { context: {} },
            error: Object.assign(new MockHTTPError(422), {
                data: { details: { code: 'chain_not_enabled' } },
            }),
        })

        expect(mockLogger.info).toHaveBeenCalledWith(
            'Request refused chain',
            expect.objectContaining({ status: 422 }),
        )
        expect(mockLogger.error).not.toHaveBeenCalled()
    })

    describe('expected router refusals', () => {
        const request = {
            backend: 'pera' as const,
            scope: {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as ChainScope,
            url: '/api/v1/thing/',
            method: 'POST' as const,
            expectedErrorCodes: ['some_refusal'],
        }
        const refusal = (code: string) =>
            Object.assign(new MockHTTPError(422), { data: { code } })

        beforeEach(() => vi.resetModules())
        afterEach(() => vi.resetModules())

        it('hands the listed codes to ky as the request context', async () => {
            const { queryClient } = await import('../query-client')
            mockJson.mockResolvedValue({ ok: true })

            await queryClient(request)

            expect(mockKy).toHaveBeenCalledWith(
                'api/v1/thing/',
                expect.objectContaining({
                    context: expect.objectContaining({
                        expectedErrorCodes: ['some_refusal'],
                    }),
                }),
            )
        })

        it('sends no context when the request lists no codes', async () => {
            const { queryClient } = await import('../query-client')
            mockJson.mockResolvedValue({ ok: true })

            await queryClient({ ...request, expectedErrorCodes: undefined })

            expect(mockKy.mock.calls[0][1]).not.toHaveProperty('context')
        })

        it('rejects with an expected PeraNetworkError', async () => {
            const { queryClient } = await import('../query-client')
            const { PeraNetworkError } = await import('../../errors/network')
            const { isExpectedError } = await import('../../errors/expected')
            mockKy.mockRejectedValueOnce(refusal('some_refusal'))

            const error = await queryClient(request).catch(
                (thrown: unknown) => thrown,
            )

            expect(error).toBeInstanceOf(PeraNetworkError)
            expect(isExpectedError(error)).toBe(true)
        })

        it('logs a listed code at info with the duration, never at error', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://x.pera.algo/api/v1/thing/' },
                options: {
                    context: {
                        startTime: Date.now(),
                        expectedErrorCodes: ['some_refusal'],
                    },
                },
                error: refusal('some_refusal'),
            })

            expect(mockLogger.info).toHaveBeenCalledWith(
                'Request refused',
                expect.objectContaining({
                    status: 422,
                    durationMs: expect.any(Number),
                }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
        })

        it('logs a listed code nested under details at info, never at error', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://x.pera.algo/api/v1/thing/' },
                options: { context: { expectedErrorCodes: ['some_refusal'] } },
                error: Object.assign(new MockHTTPError(403), {
                    data: { details: { code: 'some_refusal' } },
                }),
            })

            expect(mockLogger.info).toHaveBeenCalledWith(
                'Request refused',
                expect.objectContaining({ status: 403 }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
        })

        it('still logs an unlisted code at error', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://x.pera.algo/api/v1/thing/' },
                options: {
                    context: { expectedErrorCodes: ['some_refusal'] },
                },
                error: refusal('invalid_account'),
            })

            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.any(Object),
            )
        })

        it('logs a coded 4xx at error when the request lists no codes', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://x.pera.algo/api/v1/thing/' },
                options: { context: {} },
                error: refusal('some_refusal'),
            })

            expect(mockLogger.error).toHaveBeenCalled()
        })
    })

    describe('beforeError hook (logError)', () => {
        const runBeforeError = async (error: Error) => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError
            return beforeError({
                request: { url: 'https://mainnet.pera.algo/v1/assets' },
                options: { context: { startTime: Date.now() } },
                error,
            })
        }

        it('logs caller-initiated aborts at debug level, not error', async () => {
            const abortError = new DOMException(
                'This operation was aborted',
                'AbortError',
            )

            const result = await runBeforeError(abortError)

            expect(result).toBe(abortError)
            expect(mockLogger.debug).toHaveBeenCalledWith(
                'Request aborted',
                expect.objectContaining({
                    url: 'https://mainnet.pera.algo/v1/assets',
                }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
            expect(mockLogger.warn).not.toHaveBeenCalled()
        })

        // RN rejects with a plain `Error`, so ky never wraps it in NetworkError
        // and without handling it falls through to error level, flooding
        // crash reporting.
        it('logs an unwrapped platform network error at warn level, not error', async () => {
            const dnsError = new Error(
                'fetch failed: java.net.UnknownHostException: Unable to resolve host "mainnet.api.perawallet.app": No address associated with hostname',
            )

            const result = await runBeforeError(dnsError)

            expect(result).toBe(dnsError)
            expect(mockLogger.warn).toHaveBeenCalledWith(
                'Request did not complete',
                expect.objectContaining({
                    url: 'https://mainnet.pera.algo/v1/assets',
                }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
        })

        // The sync service already detects 429s and backs off, and omits them
        // from its own failure logging; error level here re-added the noise it
        // was deliberately suppressing, one event per request in a burst.
        it('logs a rate limit at warn level, not error', async () => {
            const rateLimited = new MockHTTPError(429, { 'Retry-After': '30' })

            const result = await runBeforeError(rateLimited as unknown as Error)

            expect(result).toBe(rateLimited)
            expect(mockLogger.warn).toHaveBeenCalledWith(
                'Request rate limited',
                expect.objectContaining({ status: 429, retryAfter: '30' }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
        })

        it('omits retryAfter when the response carries no Retry-After', async () => {
            const rateLimited = new MockHTTPError(429)

            await runBeforeError(rateLimited as unknown as Error)

            expect(mockLogger.warn).toHaveBeenCalledWith(
                'Request rate limited',
                expect.objectContaining({ retryAfter: undefined }),
            )
        })

        // Other 4xx/5xx must keep reporting at error level — they are real
        // failures, unlike a throttle.
        it('still logs a non-429 HTTP failure at error level', async () => {
            const serverError = new MockHTTPError(500)

            await runBeforeError(serverError as unknown as Error)

            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.objectContaining({ status: 500, error: serverError }),
            )
        })

        // ky 2.x's HTTPError carries the normalized options (whose `body` is
        // the stringified request body) and the parsed response body (`data`)
        // as enumerable fields, so serialising the whole error ships both to
        // Crashlytics — and the body arrives as an escaped JSON string the
        // redactor's key regex can never match.
        it('never puts the request body into the error log', async () => {
            const httpError = new MockHTTPError(400) as MockHTTPError & {
                options?: unknown
                data?: unknown
            }
            httpError.options = {
                body: '{"password":"hunter2","code_verifier":"pkce-secret"}',
            }
            httpError.data = { type: 'invalid_grant' }

            await runBeforeError(httpError as unknown as Error)

            expect(mockLogger.error).toHaveBeenCalledTimes(1)
            const [message, context] = mockLogger.error.mock.calls[0]
            const { error, ...rest } = context
            expect(error).toBe(httpError)
            const serialized = JSON.stringify([message, rest])
            expect(serialized).not.toContain('hunter2')
            expect(serialized).not.toContain('pkce-secret')
            const redacted = JSON.stringify(redactContextError(error))
            expect(redacted).not.toContain('hunter2')
            expect(redacted).not.toContain('pkce-secret')
        })

        it('logs a refusal the request expects at info level, not error', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError
            const refused = new MockHTTPError(403)

            const result = await beforeError({
                request: { url: 'https://mainnet.pera.algo/v1/ramp/regions/' },
                options: {
                    context: {
                        startTime: Date.now(),
                        isExpectedFailure: (error: unknown) =>
                            (error as MockHTTPError).response?.status === 403,
                    },
                },
                error: refused,
            })

            expect(result).toBe(refused)
            expect(mockLogger.info).toHaveBeenCalledWith(
                'Request refused as expected',
                expect.objectContaining({ status: 403 }),
            )
            expect(mockLogger.error).not.toHaveBeenCalled()
        })

        it('still reports a failure the request check does not recognise', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://mainnet.pera.algo/v1/ramp/regions/' },
                options: {
                    context: {
                        startTime: Date.now(),
                        isExpectedFailure: () => false,
                    },
                },
                error: new MockHTTPError(400),
            })

            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.objectContaining({ status: 400 }),
            )
        })

        it('still reports the failure when the request check throws', async () => {
            await import('../query-client')
            const [beforeError] = capturedHooks.beforeError

            await beforeError({
                request: { url: 'https://mainnet.pera.algo/v1/ramp/regions/' },
                options: {
                    context: {
                        startTime: Date.now(),
                        isExpectedFailure: () => {
                            throw new Error('broken check')
                        },
                    },
                },
                error: new MockHTTPError(403),
            })

            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.anything(),
            )
        })

        // As a parsed value (not a pre-serialized string) the logger's own
        // structural redaction walks the body and scrubs sensitive keys.
        it('logs the parsed response body so the logger can redact it structurally', async () => {
            const httpError = new MockHTTPError(400) as MockHTTPError & {
                data?: unknown
            }
            httpError.data = { type: 'invalid_grant', detail: 'code expired' }

            await runBeforeError(httpError as unknown as Error)

            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.objectContaining({
                    status: 400,
                    url: 'https://mainnet.pera.algo/v1/assets',
                    responseBody: {
                        type: 'invalid_grant',
                        detail: 'code expired',
                    },
                }),
            )
        })

        it('still logs unexpected errors at error level', async () => {
            const unexpectedError = new Error('boom')

            const result = await runBeforeError(unexpectedError)

            expect(result).toBe(unexpectedError)
            expect(mockLogger.error).toHaveBeenCalledWith(
                'Request error encountered',
                expect.objectContaining({
                    message: 'boom',
                    error: unexpectedError,
                }),
            )
        })
    })
})

describe('IDEMPOTENT_POST_RETRY', () => {
    // ky refuses the retry on the method check before it ever inspects the
    // error, and its default list omits POST.
    it('opts POST into retrying at all', async () => {
        const { IDEMPOTENT_POST_RETRY } = await import('../query-client')

        expect(IDEMPOTENT_POST_RETRY.methods).toEqual(['post'])
    })

    // Why shouldRetry is needed on top of `methods`: past the method check,
    // ky's last-resort gate for a non-HTTP, non-timeout failure is its own
    // `isNetworkError`, which does not recognize React Native's plain-`Error`
    // network failures. Forcing `true` is what bypasses that gate.
    it.each([
        'fetch failed: java.net.ConnectException: Failed to connect to ...',
        'fetch failed: java.net.UnknownHostException: Unable to resolve host "mainnet.api.perawallet.app"',
        'Network request failed',
    ])('forces a retry for RN transport failure: %s', async message => {
        const { IDEMPOTENT_POST_RETRY } = await import('../query-client')

        expect(
            await IDEMPOTENT_POST_RETRY.shouldRetry?.({
                error: new Error(message),
                retryCount: 1,
            }),
        ).toBe(true)
    })

    // `undefined`, not `false`: `false` would suppress ky's own statusCodes
    // handling and stop 5xx/408 from retrying.
    it('defers to ky for anything that is not a transport failure', async () => {
        const { IDEMPOTENT_POST_RETRY } = await import('../query-client')

        expect(
            await IDEMPOTENT_POST_RETRY.shouldRetry?.({
                error: new Error('Attestation rejected'),
                retryCount: 1,
            }),
        ).toBeUndefined()
    })
})

describe('SINGLE_USE_POST_RETRY', () => {
    it('opts POST into retrying at all', async () => {
        const { SINGLE_USE_POST_RETRY } = await import('../query-client')

        expect(SINGLE_USE_POST_RETRY.methods).toEqual(['post'])
    })

    it('retries a request that never got a response', async () => {
        const { SINGLE_USE_POST_RETRY } = await import('../query-client')

        expect(
            await SINGLE_USE_POST_RETRY.shouldRetry?.({
                error: new Error('Network request failed'),
                retryCount: 1,
            }),
        ).toBe(true)
    })

    // false, not undefined: undefined would fall through to the client's
    // statusCodes and retry a 5xx, spending a token the server may have used.
    it('refuses everything else outright', async () => {
        const { SINGLE_USE_POST_RETRY } = await import('../query-client')

        expect(
            await SINGLE_USE_POST_RETRY.shouldRetry?.({
                error: new Error('Turnstile token was rejected'),
                retryCount: 1,
            }),
        ).toBe(false)
    })
})

describe('BACKUP_RETRY', () => {
    it('retries a backup request that never got a response', async () => {
        const { BACKUP_RETRY } = await import('../query-client')

        expect(
            await BACKUP_RETRY.shouldRetry?.({
                error: new Error('Network request failed'),
                retryCount: 1,
            }),
        ).toBe(true)
    })

    // The server has already accepted the signed nonce by the time it answers,
    // so a replayed 5xx comes back 401 and reads as bad credentials.
    it('refuses to replay a request the server answered', async () => {
        const { BACKUP_RETRY } = await import('../query-client')

        expect(
            await BACKUP_RETRY.shouldRetry?.({
                error: new MockHTTPError(503),
                retryCount: 1,
            }),
        ).toBe(false)
    })
})
