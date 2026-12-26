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

// @vitest-environment jsdom
import { describe, test, expect, vi, beforeEach } from 'vitest'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { renderHook, act } from '@testing-library/react'
import { createWrapper } from '@test-utils'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import type { DeviceAccountRegistration } from '../../models'
import type { DeviceSecretStatus } from '../../secret'

// Mock the registration transport and the raw endpoint separately:
// `registerDevice` (the hook return value) always goes through the mutation,
// `clearDevicePushToken` deliberately bypasses it to target a network that
// isn't the current one (see the JSDoc on that function in useDevice.ts).
const mockedRegisterDeviceMutation = vi.fn()
const mockedRegisterDeviceEndpoint = vi.fn()
const mockedIsChainServed = vi.fn((_chainId: string) => true)

vi.mock('../useRegisterDeviceMutation', () => ({
    useRegisterDeviceMutation: () => ({
        mutateAsync: mockedRegisterDeviceMutation,
    }),
}))

const mockedIsRegistrationV4 = vi.fn(() => true)

vi.mock('../endpoints', () => ({
    registerDevice: (...args: unknown[]) =>
        mockedRegisterDeviceEndpoint(...args),
    // The v3 API carries only Algorand here.
    isOnV3DevicesApi: (chainId: string) => chainId === 'algorand',
}))

vi.mock('../registrationApi', () => ({
    isDeviceRegistrationV4Enabled: () => mockedIsRegistrationV4(),
}))

const mockedReadStatus = vi.fn<() => Promise<DeviceSecretStatus>>()

vi.mock('../../registrations/registrationChain', () => ({
    registrationChainOf: (_chains: unknown, chainId: string) =>
        mockedIsChainServed(chainId) ? `test:${chainId}` : null,
}))

//'s orphaning telemetry: replacing a migrated device id loses its
// device-keyed server state, and the only signal is this event.
const mockLogEvent = vi.fn()

vi.mock('../../analytics/log', () => ({
    logEvent: (...args: unknown[]) => mockLogEvent(...args),
}))

// Mock device info service via provider. The API no longer takes `model`, but
// requires `appVersion` on every payload.
const mockDeviceInfoService = {
    getDevicePlatform: vi.fn().mockReturnValue('ios'),
    getDeviceLocale: vi.fn().mockReturnValue('en-US'),
    getAppVersion: vi.fn().mockReturnValue('7.0.1'),
}

const mockListedKeys: { id: string }[] = []

vi.mock('@perawallet/wallet-extension-provider', () => ({
    DEVICE_SECRET_PREFIX: 'device-secret/',
    getKeystoreStore: () => ({ state: { keys: mockListedKeys } }),
    getProvider: () => ({
        deviceInfo: mockDeviceInfoService,
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useWalletDeployment: vi.fn().mockReturnValue('live'),
}))

vi.mock('@perawallet/wallet-core-config', () => ({
    config: {
        defaultNetwork: 'mainnet',
    },
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...original,
        registerStore: vi.fn(),
        createPersistStorage: createMockPersistStorage,
    }
})

const accounts: DeviceAccountRegistration[] = [
    {
        chainId: 'algorand',
        address: 'ADDR_A',
        accountType: 'signing-kind',
        rank: 2,
        receiveNotifications: true,
    },
]

/** Seed helpers written against the real store surface (`useDeviceStore.getState()`). */
const seedDeviceId = async (
    deployment: WalletMode,
    id: string,
): Promise<void> => {
    const { useDeviceStore } = await import('../../store')
    useDeviceStore.getState().setDeviceID(deployment, id)
}

const seedPushToken = async (token: string | null): Promise<void> => {
    const { useDeviceStore } = await import('../../store')
    useDeviceStore.getState().setPushToken(token)
}

/**
 * Per-test setup shared by everything that registers.
 *
 * 1. The registration queue is module scope — shared across every
 * `useDevice()` consumer, not just the instance a test mounts — so a
 * leaked, never-settled entry from an earlier test would wedge every later
 * registration on the same network.
 * 2. The mocked `useWalletDeployment` is a module-scope `vi.fn()`.
 * `vi.clearAllMocks()` clears its recorded calls but keeps its return value,
 * and `vi.resetModules()` does not re-run the `vi.mock` factory — so a test
 * that switches to developer leaks developer into every test after it. Pin
 * it back to live here; the tests that need a switch set it themselves
 * afterwards.
 */
const importUseDevice = async () => {
    const { useWalletDeployment } =
        await import('@perawallet/wallet-core-chain-shared')
    vi.mocked(useWalletDeployment).mockReturnValue('live')

    // Not hoisted: the rest of the module has to share this test's store.
    vi.doMock('../../secret', async importOriginal => ({
        ...(await importOriginal<object>()),
        readDeviceSecretStatus: () => mockedReadStatus(),
    }))
    const { useDevice, clearRegistrationQueuesForTests } =
        await import('../useDevice')
    clearRegistrationQueuesForTests()
    return useDevice
}

describe('services/device/hooks', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockedRegisterDeviceMutation.mockResolvedValue({ id: 'new-device-id' })
        mockedRegisterDeviceEndpoint.mockResolvedValue({ id: 'cleared' })
        mockedIsChainServed.mockImplementation(() => true)
        mockedIsRegistrationV4.mockReturnValue(true)
        mockedReadStatus.mockReset().mockResolvedValue('none')
        mockListedKeys.length = 0
    })

    test('useFcmToken exposes fcmToken and setter', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const { usePushToken } = await import('../usePushToken')

        useDeviceStore.getState().resetState()

        const { result } = renderHook(() => usePushToken())

        act(() => {
            result.current.setPushToken('OLD_TOKEN')
        })

        expect(result.current.pushToken).toBe('OLD_TOKEN')

        act(() => {
            result.current.setPushToken('NEW_TOKEN')
        })

        expect(result.current.pushToken).toBe('NEW_TOKEN')
    })

    // The only test here that re-imports the whole graph AND drains a queued
    // registration: far slower than its siblings, and Bitrise runs this
    // package several times slower than a dev machine, so the 5s default is
    // under the slow case and the nightly gate fails on it.
    test('registers without an id when no device id is stored', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedPushToken('test-fcm-token')

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let outcome: { createdNew: boolean } | undefined
        await act(async () => {
            outcome = await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledWith({
            deployment: 'live',
            data: {
                accounts,
                platform: 'ios',
                pushToken: 'test-fcm-token',
                locale: 'en',
                appVersion: '7.0.1',
                currency: 'USD',
                mutedChainIds: [],
            },
        })
        // This is the no-id create path's own `createdNew: true` return —
        // distinct from the 404-recreate path's, which has its own coverage
        // below. Tasks 8/12 branch on this flag.
        expect(outcome).toEqual({ createdNew: true })
    }, 20_000)

    test('sends the muted chains the store holds when the queued task runs', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()
        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')

        let settleFirst: (value: unknown) => void = () => undefined
        mockedRegisterDeviceMutation.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    settleFirst = resolve
                }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let first: Promise<unknown> = Promise.resolve()
        let second: Promise<unknown> = Promise.resolve()
        await act(async () => {
            first = result.current.registerDevice(accounts)
            second = result.current.registerDevice(accounts)
        })
        useDeviceStore.getState().setChainMuted('ethereum', true)
        await act(async () => {
            settleFirst({ id: 'DEV-1' })
            await Promise.all([first, second])
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                data: expect.objectContaining({ mutedChainIds: [] }),
            }),
        )
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                data: expect.objectContaining({ mutedChainIds: ['ethereum'] }),
            }),
        )
    })

    test('registers the fallback fiat when the user prefers ALGO', async () => {
        vi.resetModules()

        const { useCurrenciesStore } =
            await import('@perawallet/wallet-core-currencies')
        const useDevice = await importUseDevice()

        await seedPushToken('test-fcm-token')
        // Raw state: the setters keep the preference fiat.
        useCurrenciesStore.setState({
            preferredCurrency: 'ALGO',
            fallbackCurrency: 'EUR',
        })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ currency: 'EUR' }),
            }),
        )

        useCurrenciesStore.getState().resetState()
    })

    test("registers the app's language rather than the phone's", async () => {
        vi.resetModules()

        const { setActiveLocale } =
            await import('@perawallet/wallet-core-shared')
        const useDevice = await importUseDevice()

        await seedPushToken('test-fcm-token')
        mockDeviceInfoService.getDeviceLocale.mockReturnValue('de-DE')
        setActiveLocale('en')

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ locale: 'en' }),
            }),
        )

        mockDeviceInfoService.getDeviceLocale.mockReturnValue('en-US')
    })

    test('sends the stored id on every subsequent registration', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledWith({
            deployment: 'live',
            data: expect.objectContaining({ id: 'DEV-1' }),
        })
    })

    test('sends an empty push token rather than omitting the field', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedPushToken(null)

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledWith({
            deployment: 'live',
            data: expect.objectContaining({ pushToken: '' }),
        })
    })

    test('rejects when the create response carries no id', async () => {
        vi.resetModules()
        mockedRegisterDeviceMutation.mockResolvedValue({})

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        // Rejecting (instead of storing a null id) keeps the registration on
        // the pending/retry path rather than reporting a healed device.
        await expect(result.current.registerDevice(accounts)).rejects.toThrow(
            'Device create response carried no id',
        )
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet') ?? null,
        ).toBeNull()
    })

    test('re-registers without an id when the stored id 404s', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'STALE')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            .mockResolvedValueOnce({ id: 'FRESH' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let outcome: { createdNew: boolean } | undefined
        await act(async () => {
            outcome = await result.current.registerDevice(accounts)
        })

        expect(outcome).toEqual({ createdNew: true })
        expect(mockedRegisterDeviceMutation).toHaveBeenLastCalledWith({
            deployment: 'live',
            data: expect.not.objectContaining({ id: expect.anything() }),
        })
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('FRESH')
    })

    // Carried onto the v3 flow: only the 404 recreate can replace
    // an id under v3 — a 400 is a push-token race that retries with the same
    // id (see `isPushTokenClaimedError`), so `device_already_exists` is no
    // longer a replacement reason and the two tests asserting it were dropped.
    test('emits the replacement event and flips the origin when the 404 recreate replaces a migrated id', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'MIGRATED-1')
        useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            .mockResolvedValueOnce({ id: 'FRESH-1' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('FRESH-1')
        expect(
            useDeviceStore.getState().deviceIdOrigins['algorand/mainnet'],
        ).toBe('recreated')
        expect(mockLogEvent).toHaveBeenCalledExactlyOnceWith(
            'migrated_device_id_replaced',
            { network: 'mainnet', reason: 'not_found' },
        )
    })

    test('flips the origin and emits the replacement event when the 404 recreate is refused on its only chain', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'MIGRATED-1')
        useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')

        const refusal = new PeraNetworkError('client', {
            status: 422,
            backendCode: 'chain_not_enabled',
        })
        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            .mockRejectedValueOnce(refusal)
            .mockResolvedValueOnce({ id: 'FRESH-1' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(accounts)
            }),
        ).rejects.toBe(refusal)

        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('FRESH-1')
        expect(
            useDeviceStore.getState().deviceIdOrigins['algorand/mainnet'],
        ).toBe('recreated')
        expect(mockLogEvent).toHaveBeenCalledExactlyOnceWith(
            'migrated_device_id_replaced',
            { network: 'mainnet', reason: 'not_found' },
        )
    })

    test('leaves the migrated origin alone when the 404 recreate fails before saving an id', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'MIGRATED-1')
        useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            .mockRejectedValueOnce(
                new PeraNetworkError('server', { status: 500 }),
            )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(accounts)
            }),
        ).rejects.toThrow()

        expect(
            useDeviceStore.getState().deviceIdOrigins['algorand/mainnet'],
        ).toBe('migrated')
        expect(mockLogEvent).not.toHaveBeenCalled()
    })

    test('the replacement event on the developer deployment carries the testnet tier', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()
        const { useWalletDeployment } =
            await import('@perawallet/wallet-core-chain-shared')
        vi.mocked(useWalletDeployment).mockReturnValue('developer')

        useDeviceStore.getState().resetState()
        await seedDeviceId('developer', 'MIGRATED-2')
        useDeviceStore.getState().setDeviceIdOrigin('developer', 'migrated')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            .mockResolvedValueOnce({ id: 'FRESH-2' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledWith({
            deployment: 'developer',
            data: expect.objectContaining({ id: 'MIGRATED-2' }),
        })
        expect(mockLogEvent).toHaveBeenCalledExactlyOnceWith(
            'migrated_device_id_replaced',
            { network: 'testnet', reason: 'not_found' },
        )
    })

    test('emits no replacement event when the recreated id did not come from migration', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'stale-id')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            .mockResolvedValueOnce({ id: 'FRESH-3' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('FRESH-3')
        expect(mockLogEvent).not.toHaveBeenCalled()
        expect(
            useDeviceStore.getState().deviceIdOrigins['algorand/mainnet'],
        ).toBeUndefined()
    })

    test('a successful registration preserves the migrated id and its origin without emitting', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'MIGRATED-1')
        useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let outcome: { createdNew: boolean } | undefined
        await act(async () => {
            outcome = await result.current.registerDevice(accounts)
        })

        expect(outcome).toEqual({ createdNew: false })
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('MIGRATED-1')
        expect(
            useDeviceStore.getState().deviceIdOrigins['algorand/mainnet'],
        ).toBe('migrated')
        expect(mockLogEvent).not.toHaveBeenCalled()
    })

    // A 400 retries with the SAME id, so a migrated id survives it untouched
    // and nothing is orphaned — the inverse of the 404 case above.
    test('a push-token race does not replace or re-flag a migrated id', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'MIGRATED-1')
        useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 400 }),
            )
            .mockResolvedValueOnce({ id: 'MIGRATED-1' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('MIGRATED-1')
        expect(
            useDeviceStore.getState().deviceIdOrigins['algorand/mainnet'],
        ).toBe('migrated')
        expect(mockLogEvent).not.toHaveBeenCalled()
    })

    test('retries once with the same id when the push token was claimed in a race', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')
        await seedPushToken('test-fcm-token')

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 400 }),
            )
            .mockResolvedValueOnce({ id: 'DEV-1' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let outcome: { createdNew: boolean } | undefined
        await act(async () => {
            outcome = await result.current.registerDevice(accounts)
        })

        const expectedPayload = {
            deployment: 'live',
            data: {
                accounts,
                platform: 'ios',
                pushToken: 'test-fcm-token',
                locale: 'en',
                appVersion: '7.0.1',
                currency: 'USD',
                mutedChainIds: [],
                id: 'DEV-1',
            },
        }

        expect(outcome).toEqual({ createdNew: false })
        // Exactly two calls — not a third, and not a re-create (which would
        // have sent a payload without `id`). Both calls carry the identical
        // payload, proving the retry replays the same write rather than
        // building a fresh one.
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(
            1,
            expectedPayload,
        )
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(
            2,
            expectedPayload,
        )
    })

    // (final review, Finding 5): the Global Constraint reads
    // "400 → retry once", unqualified, but the retry lived only on the
    // id-carrying update path. The id-less create path is the one every
    // upgrading user traverses — a v1-issued id v3 doesn't recognise 404s,
    // the re-create then collides with the old device row still holding this
    // FCM token and comes back 400. Without the retry there is no self-heal:
    // every reconnect and foreground repeats the same create and the same
    // 400, forever.
    test('retries once when the id-less re-create after a 404 hits a claimed push token', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'V1-ISSUED')
        await seedPushToken('test-fcm-token')

        mockedRegisterDeviceMutation
            // the v1-issued id is unknown to v3
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404 }),
            )
            // the id-less re-create races the old row's push-token claim
            .mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 400 }),
            )
            .mockResolvedValueOnce({ id: 'FRESH' })

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let outcome: { createdNew: boolean } | undefined
        await act(async () => {
            outcome = await result.current.registerDevice(accounts)
        })

        expect(outcome).toEqual({ createdNew: true })
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(3)
        // The retry replays the same id-less create — not a fresh payload,
        // and emphatically not the stale id again.
        const idLessCreate = {
            deployment: 'live',
            data: {
                accounts,
                platform: 'ios',
                pushToken: 'test-fcm-token',
                locale: 'en',
                appVersion: '7.0.1',
                currency: 'USD',
                mutedChainIds: [],
            },
        }
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(
            2,
            idLessCreate,
        )
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(
            3,
            idLessCreate,
        )
        // The device healed: the id from the retry is persisted, so the next
        // registration takes the update path instead of creating again.
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('FRESH')
    })

    test('surfaces a 422 without retrying and without re-creating', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')
        useDeviceStore.setState({ secretRegistration: { live: 'due' } })

        mockedRegisterDeviceMutation.mockRejectedValueOnce(
            new PeraNetworkError('client', { status: 422 }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(accounts)
            }),
        ).rejects.toThrow()
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)
        expect(useDeviceStore.getState()).toMatchObject({
            refusedSecretDeployments: [],
            secretRegistration: { live: 'due' },
        })
    })

    const multiChainAccounts: DeviceAccountRegistration[] = [
        ...accounts,
        {
            chainId: 'ethereum',
            address: '0xabc',
            accountType: 'hdWallet',
            rank: 0,
            receiveNotifications: true,
        },
    ]

    const chainsSent = (call: number): string[] =>
        (
            mockedRegisterDeviceMutation.mock.calls[call][0] as {
                data: { accounts: DeviceAccountRegistration[] }
            }
        ).data.accounts.map(account => account.chainId)

    test.each(['unknown_chain', 'chain_not_enabled'])(
        'registers the oldest chain alone after a 422 %s refuses a newer one',
        async backendCode => {
            vi.resetModules()

            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()

            useDeviceStore.getState().resetState()
            await seedDeviceId('live', 'DEV-1')
            useDeviceStore.setState({ secretRegistration: { live: 'due' } })

            mockedRegisterDeviceMutation.mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 422, backendCode }),
            )

            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            })

            expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
            expect(chainsSent(0)).toEqual(['algorand', 'ethereum'])
            expect(chainsSent(1)).toEqual(['algorand'])
            expect(useDeviceStore.getState().deviceIDs.size).toBe(1)
            expect(useDeviceStore.getState()).toMatchObject({
                refusedSecretDeployments: [],
                secretRegistration: { live: 'due' },
            })
        },
    )

    test('leaves a chain the deployment does not serve out of the first request', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')
        mockedIsChainServed.mockImplementation(
            chainId => chainId !== 'ethereum',
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(multiChainAccounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)
        expect(chainsSent(0)).toEqual(['algorand'])
    })

    test('sends an update with no accounts, once, when the deployment serves none of their chains', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')
        mockedIsChainServed.mockImplementation(() => false)

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(multiChainAccounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)
        expect(mockedRegisterDeviceMutation.mock.calls[0][0]).toMatchObject({
            deployment: 'live',
            data: { id: 'DEV-1', accounts: [] },
        })
    })

    test('leaves a refused chain out of later registrations on that deployment', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')

        mockedRegisterDeviceMutation.mockRejectedValueOnce(
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'unknown_chain',
            }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(multiChainAccounts)
        })
        await act(async () => {
            await result.current.registerDevice(multiChainAccounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(3)
        expect(chainsSent(2)).toEqual(['algorand'])
    })

    test('remembers only the chain whose removal let the registration through', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')

        const refusal = new PeraNetworkError('client', {
            status: 422,
            backendCode: 'unknown_chain',
        })
        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(refusal)
            .mockRejectedValueOnce(refusal)

        const threeChains: DeviceAccountRegistration[] = [
            ...multiChainAccounts,
            {
                chainId: 'base',
                address: '0xbase',
                accountType: 'watch',
                rank: 0,
                receiveNotifications: true,
            },
        ]

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.registerDevice(threeChains)
        })
        await act(async () => {
            await result.current.registerDevice(threeChains)
        })

        expect(chainsSent(2)).toEqual(['algorand'])
        expect(chainsSent(3)).toEqual(['algorand', 'base'])
    })

    test('does not narrow the registration on a 422 with another code', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')
        useDeviceStore.setState({ secretRegistration: { live: 'due' } })

        mockedRegisterDeviceMutation.mockRejectedValueOnce(
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'invalid_address',
            }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            }),
        ).rejects.toThrow()
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)
        expect(useDeviceStore.getState()).toMatchObject({
            refusedSecretDeployments: [],
            secretRegistration: { live: 'due' },
        })
    })

    test('creates the device with no accounts when its only chain is refused, and still fails the attempt', async () => {
        vi.resetModules()

        const { useDeviceStore, deviceIdForDeployment } =
            await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        mockedRegisterDeviceMutation.mockRejectedValueOnce(
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'chain_not_enabled',
            }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice([
                    {
                        chainId: 'ethereum',
                        address: '0xabc',
                        accountType: 'watch',
                        rank: 0,
                        receiveNotifications: true,
                    },
                ])
            }),
        ).rejects.toMatchObject({
            status: 422,
            backendCode: 'chain_not_enabled',
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        expect(chainsSent(1)).toEqual([])
        expect(deviceIdForDeployment(useDeviceStore.getState(), 'live')).toBe(
            'new-device-id',
        )
    })

    describe('registeredAccounts', () => {
        const registered = async (deployment: WalletMode = 'live') => {
            const { useDeviceStore } = await import('../../store')
            return useDeviceStore.getState().registeredAccounts[deployment]
        }

        test('an update records the accounts it carried', async () => {
            vi.resetModules()
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            await seedDeviceId('live', 'DEV-1')
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            })

            expect(await registered()).toEqual(multiChainAccounts)
        })

        test('a create records the accounts it carried', async () => {
            vi.resetModules()
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            })

            expect(await registered()).toEqual(multiChainAccounts)
        })

        test('records the narrowed list after a chain refusal', async () => {
            vi.resetModules()
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            await seedDeviceId('live', 'DEV-1')
            mockedRegisterDeviceMutation.mockRejectedValueOnce(
                new PeraNetworkError('client', {
                    status: 422,
                    backendCode: 'unknown_chain',
                }),
            )
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            })

            expect(await registered()).toEqual(accounts)
        })

        test('records nothing for a chain the deployment does not serve', async () => {
            vi.resetModules()
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            await seedDeviceId('live', 'DEV-1')
            mockedIsChainServed.mockImplementation(
                chainId => chainId !== 'ethereum',
            )
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            })

            expect(await registered()).toEqual(accounts)
        })

        test('a create refused on its only chain records an empty list', async () => {
            vi.resetModules()
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            mockedRegisterDeviceMutation.mockRejectedValueOnce(
                new PeraNetworkError('client', {
                    status: 422,
                    backendCode: 'chain_not_enabled',
                }),
            )
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await expect(
                act(async () => {
                    await result.current.registerDevice([multiChainAccounts[1]])
                }),
            ).rejects.toMatchObject({ status: 422 })

            expect(await registered()).toEqual([])
        })

        test('the v3 API leaves out the chains it does not carry', async () => {
            vi.resetModules()
            mockedIsRegistrationV4.mockReturnValue(false)
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            await seedDeviceId('live', 'DEV-1')
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })

            await act(async () => {
                await result.current.registerDevice(multiChainAccounts)
            })

            expect(await registered()).toEqual(accounts)
        })

        test('a failed registration keeps the previous value', async () => {
            vi.resetModules()
            const { useDeviceStore } = await import('../../store')
            const useDevice = await importUseDevice()
            useDeviceStore.getState().resetState()
            await seedDeviceId('live', 'DEV-1')
            const { result } = renderHook(() => useDevice(), {
                wrapper: createWrapper(),
            })
            await act(async () => {
                await result.current.registerDevice(accounts)
            })
            mockedRegisterDeviceMutation.mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 422 }),
            )

            await expect(
                act(async () => {
                    await result.current.registerDevice(multiChainAccounts)
                }),
            ).rejects.toThrow()

            expect(await registered()).toEqual(accounts)
        })
    })

    test('sends the chain again after a create that went through with no accounts', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        mockedRegisterDeviceMutation.mockRejectedValueOnce(
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'chain_not_enabled',
            }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(accounts)
            }),
        ).rejects.toThrow()
        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(3)
        expect(chainsSent(1)).toEqual([])
        expect(chainsSent(2)).toEqual(['algorand'])
        const [secondCall] = mockedRegisterDeviceMutation.mock.calls[2] as [
            { data: { id?: string } },
        ]
        expect(secondCall.data.id).toBe('new-device-id')
    })

    test('surfaces a chain refusal of a single-chain registration after one attempt', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')

        mockedRegisterDeviceMutation.mockRejectedValueOnce(
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'chain_not_enabled',
            }),
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(accounts)
            }),
        ).rejects.toThrow()
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)
    })

    test('does not retry timeouts or network errors at the application layer', async () => {
        vi.resetModules()

        mockedRegisterDeviceMutation.mockRejectedValue(
            Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
        )

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.registerDevice(accounts)
            }),
        ).rejects.toThrow('timeout')

        // One attempt, full stop. Note this is *not* "ky will retry it for
        // us": ky's shared pera client leaves `retry.methods` at its default,
        // which excludes `post`, and v3's only write verb is POST — so a
        // transient failure here gets no transport retry either. Recovery is
        // `useDeviceRegistration`'s reconnect/foreground re-fire. Adding
        // `'post'` to `peraRetryConfig` is not the fix: that config is shared
        // by every pera-backend POST, swap submission included.
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)
    })

    // `registerDevice` captures the deployment at *enqueue* time. Resolving it
    // at *execution* time instead would let a live registration queued behind
    // an in-flight request run after the user switched to developer, POST the
    // live device id to the developer backend (unknown id → 404 → re-create)
    // and write the resulting developer id back into the live store slot.
    test('targets the deployment captured when the call was enqueued, not the one current when it runs', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()
        const { useWalletDeployment } =
            await import('@perawallet/wallet-core-chain-shared')

        vi.mocked(useWalletDeployment).mockReturnValue('live')

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'MAINNET-DEV')

        let resolveFirst: (value: { id: string }) => void = () => {}
        const firstResponse = new Promise<{ id: string }>(resolve => {
            resolveFirst = resolve
        })

        mockedRegisterDeviceMutation
            .mockImplementationOnce(() => firstResponse) // hangs, holding the queue
            .mockResolvedValueOnce({ id: 'MAINNET-DEV' })

        const { result, rerender } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        // Both calls are made while the app is on mainnet; the second queues
        // behind the first.
        let firstAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        let secondAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        await act(async () => {
            firstAttempt = result.current.registerDevice(accounts)
            secondAttempt = result.current.registerDevice(accounts)
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)

        // The user switches deployments while the second call is still queued.
        vi.mocked(useWalletDeployment).mockReturnValue('developer')
        rerender()

        await act(async () => {
            resolveFirst({ id: 'MAINNET-DEV' })
            await firstAttempt
            await secondAttempt
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        // The queued write still goes to live, carrying the live id.
        // Resolving the deployment at execution time would send this id to the
        // developer backend instead.
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(2, {
            deployment: 'live',
            data: expect.objectContaining({ id: 'MAINNET-DEV' }),
        })
        // ...and no id leaked into the other deployment's slot.
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/testnet') ?? null,
        ).toBeNull()
    })

    // The one-create-per-network guarantee comes from the registration queue
    // (`runInRegistrationQueue`), not from any lock on the
    // create path: the second call is chained behind the first, so by the time
    // it runs the first has already persisted the id and it takes the update
    // branch.'s final review removed a separate `pendingDeviceCreates`
    // join lock that could never fire for exactly this reason — every caller
    // reaches the create path from inside a queue slot.
    test('queues a concurrent id-less registration from a separate hook instance behind the first, yielding one create plus a follow-up carrying the second call’s accounts', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        const accountsB: DeviceAccountRegistration[] = [
            {
                address: 'ADDR_B',
                accountType: 'watch-kind',
                rank: 1,
                receiveNotifications: false,
            },
        ]

        let resolveCreate: (value: { id: string }) => void = () => {}
        const createResponse = new Promise<{ id: string }>(resolve => {
            resolveCreate = resolve
        })

        mockedRegisterDeviceMutation
            .mockImplementationOnce(() => createResponse) // the shared create
            .mockResolvedValueOnce({ id: 'SHARED-ID' }) // instance B's follow-up update

        // Two DISTINCT mounted hook instances — e.g. the mount-time
        // registration and the notification toggle, each its own
        // component. The queue has to be shared across these, not just
        // within one, or this is exactly the race the fix was for.
        const { result: instanceA } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })
        const { result: instanceB } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        // Instance A fires the create and is left hanging.
        let firstOutcome: { createdNew: boolean } | undefined
        let firstAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        await act(async () => {
            firstAttempt = instanceA.current.registerDevice(accounts)
        })

        // Instance B arrives before instance A's create resolves.
        let secondOutcome: { createdNew: boolean } | undefined
        let secondAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        await act(async () => {
            secondAttempt = instanceB.current.registerDevice(accountsB)
        })

        // Only one POST has gone out so far — instance B is queued behind
        // instance A's in-flight create rather than issuing its own, even
        // though they are two completely separate mounted hook instances.
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)

        await act(async () => {
            resolveCreate({ id: 'SHARED-ID' })
            firstOutcome = await firstAttempt
            secondOutcome = await secondAttempt
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        // Exactly one id-less create...
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(1, {
            deployment: 'live',
            data: expect.not.objectContaining({ id: expect.anything() }),
        })
        // ...and instance B's own accounts still reach the backend, via a
        // follow-up carrying the id instance A's create minted — because B's
        // queued task re-reads the store and finds it.
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(2, {
            deployment: 'live',
            data: expect.objectContaining({
                id: 'SHARED-ID',
                accounts: accountsB,
            }),
        })
        expect(firstOutcome).toEqual({ createdNew: true })
        expect(secondOutcome).toEqual({ createdNew: false })
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('SHARED-ID')
    })

    // The queue must span the *whole*
    // registration, not just the id-less create. Once an id exists — the
    // steady state for every real toggle — `registerDevice` goes straight to
    // the update path. Two independent callers both hold the id already (e.g.
    // the account/network-driven registrar and a notification-preference
    // toggle, each its own `useDevice()` instance): without serialization
    // their writes can land in either order, and a later corrective call (a
    // toggle's rollback) can lose to an earlier, stale one still in flight.
    test('serializes registrations for an already-registered device, not just id-less creates', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('live', 'DEV-1')

        const accountsA: DeviceAccountRegistration[] = [
            {
                address: 'ADDR_A',
                accountType: 'signing-kind',
                rank: 2,
                receiveNotifications: false,
            },
        ]
        const accountsB: DeviceAccountRegistration[] = [
            {
                address: 'ADDR_A',
                accountType: 'signing-kind',
                rank: 2,
                receiveNotifications: true,
            },
        ]

        let resolveFirst: (value: { id: string }) => void = () => {}
        const firstResponse = new Promise<{ id: string }>(resolve => {
            resolveFirst = resolve
        })

        mockedRegisterDeviceMutation
            .mockImplementationOnce(() => firstResponse) // instance A, hangs
            .mockResolvedValueOnce({ id: 'DEV-1' }) // instance B's follow-up

        // Two DISTINCT mounted instances, both already holding the id — the
        // steady state a create-only lock would never cover.
        const { result: instanceA } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })
        const { result: instanceB } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        let firstOutcome: { createdNew: boolean } | undefined
        let firstAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        await act(async () => {
            firstAttempt = instanceA.current.registerDevice(accountsA)
        })

        let secondOutcome: { createdNew: boolean } | undefined
        let secondAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        await act(async () => {
            secondAttempt = instanceB.current.registerDevice(accountsB)
        })

        // The second, contradictory write must not fire while the first is
        // still in flight — without the fix this assertion fails (both
        // fire immediately, 2 calls here).
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(1)

        await act(async () => {
            resolveFirst({ id: 'DEV-1' })
            firstOutcome = await firstAttempt
            secondOutcome = await secondAttempt
        })

        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        // Strict arrival order: B's payload — the later, "corrective" one in
        // the scenario this guards — is always the last write the server
        // sees.
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(1, {
            deployment: 'live',
            data: expect.objectContaining({
                accounts: accountsA,
                id: 'DEV-1',
            }),
        })
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(2, {
            deployment: 'live',
            data: expect.objectContaining({
                accounts: accountsB,
                id: 'DEV-1',
            }),
        })
        expect(firstOutcome).toEqual({ createdNew: false })
        expect(secondOutcome).toEqual({ createdNew: false })
    })

    test('a failed id-less create does not wedge the queue for later hook instances', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        mockedRegisterDeviceMutation
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValueOnce({ id: 'RECOVERED' })

        // Two DISTINCT instances: the failure happens on instance A, the
        // retry comes from instance B — proving the queue's always-resolving
        // tail is not scoped to the instance that failed.
        const { result: instanceA } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })
        const { result: instanceB } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await instanceA.current.registerDevice(accounts)
            }),
        ).rejects.toThrow('boom')

        // If the queue tail propagated the rejection, instance B would hang
        // forever behind a promise that never settles.
        let outcome: { createdNew: boolean } | undefined
        await act(async () => {
            outcome = await instanceB.current.registerDevice(accounts)
        })

        expect(outcome).toEqual({ createdNew: true })
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('RECOVERED')
    })

    test('concurrent id-less creates for different deployments do not interfere with each other', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()
        const { useWalletDeployment } =
            await import('@perawallet/wallet-core-chain-shared')

        useDeviceStore.getState().resetState()
        vi.mocked(useWalletDeployment).mockReturnValue('live')

        let resolveMainnet: (value: { id: string }) => void = () => {}
        const mainnetCreate = new Promise<{ id: string }>(resolve => {
            resolveMainnet = resolve
        })

        mockedRegisterDeviceMutation
            .mockImplementationOnce(() => mainnetCreate) // mainnet's create
            .mockImplementationOnce(() => Promise.resolve({ id: 'TESTNET-ID' })) // testnet's create

        const { result, rerender } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        // Fire a slow mainnet create but don't await it yet.
        let mainnetAttempt: Promise<{ createdNew: boolean }> = Promise.resolve({
            createdNew: false,
        })
        await act(async () => {
            mainnetAttempt = result.current.registerDevice(accounts)
        })

        // The network switches to testnet — a different queue key, so this
        // fires its own independent (fast) create rather than waiting on
        // mainnet's.
        vi.mocked(useWalletDeployment).mockReturnValue('developer')
        rerender()

        await act(async () => {
            await result.current.registerDevice(accounts)
        })

        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/testnet'),
        ).toBe('TESTNET-ID')
        // Mainnet's create hasn't resolved yet — still pending, not
        // discarded.
        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet') ?? null,
        ).toBeNull()

        // Once it resolves, mainnet's id is persisted too. A late write for
        // a DIFFERENT network is never discarded: store writes are keyed by
        // network, and only one create can ever be in flight per network,
        // so there is no fresher write for this same slot to lose to.
        await act(async () => {
            resolveMainnet({ id: 'MAINNET-ID' })
            await mainnetAttempt
        })

        expect(
            useDeviceStore.getState().deviceIDs.get('algorand/mainnet'),
        ).toBe('MAINNET-ID')
    })

    test('reads the device id from the store at call time, not a stale captured closure', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        mockedRegisterDeviceMutation
            .mockResolvedValueOnce({ id: 'FRESH-ID' }) // the create
            .mockResolvedValueOnce({ id: 'FRESH-ID' }) // the follow-up update

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        // Capture this render's `registerDevice` once, before any store
        // write — simulating a caller that grabbed the function and calls
        // it again without an intervening re-render landing first (the
        // scenario the fix targets: the id can land in the store between
        // two calls issued off one closure).
        const registerDevice = result.current.registerDevice

        await act(async () => {
            await registerDevice(accounts)
        })

        let secondOutcome: { createdNew: boolean } | undefined
        await act(async () => {
            secondOutcome = await registerDevice(accounts)
        })

        // A closure-scoped `deviceId` frozen at null (this render's original
        // value) would send this second call down the id-less branch again,
        // minting a second device row. Reading the store fresh instead means
        // it correctly finds the id the first call just persisted.
        expect(secondOutcome).toEqual({ createdNew: false })
        expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2)
        expect(mockedRegisterDeviceMutation).toHaveBeenNthCalledWith(2, {
            deployment: 'live',
            data: expect.objectContaining({ id: 'FRESH-ID' }),
        })
    })

    test('clears the previous deployment push token via a register carrying that id', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('developer', 'OLD-DEV')

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.clearDevicePushToken('developer')
        })

        // Routed via the raw endpoint with the *target* deployment, not the
        // mutation hook (which captures the current deployment). `accounts` is
        // sent empty so the new deployment's address list can't accidentally
        // overwrite the old device record.
        expect(mockedRegisterDeviceEndpoint).toHaveBeenCalledWith('developer', {
            id: 'OLD-DEV',
            pushToken: '',
            platform: 'ios',
            locale: 'en',
            appVersion: '7.0.1',
            currency: 'USD',
            mutedChainIds: [],
            accounts: [],
        })
    })

    test('clearDevicePushToken and registrations on one deployment reach the backend in call order', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        const sent: string[] = []
        let finishCreate: () => void = () => {}
        let finishClear: () => void = () => {}
        mockedRegisterDeviceMutation
            .mockImplementationOnce(() => {
                sent.push('create')
                return new Promise(resolve => {
                    finishCreate = () => resolve({ id: 'NEW-ID' })
                })
            })
            .mockImplementationOnce(async () => {
                sent.push('update')
                return { id: 'NEW-ID' }
            })
        mockedRegisterDeviceEndpoint.mockImplementationOnce(
            (_deployment, { id }) => {
                sent.push(`clear ${id}`)
                return new Promise<void>(resolve => {
                    finishClear = resolve
                })
            },
        )

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })
        const attempts = [
            result.current.registerDevice(accounts),
            result.current.clearDevicePushToken('live'),
            result.current.registerDevice(accounts),
        ]

        await vi.waitFor(() => expect(sent).toEqual(['create']))
        await act(async () => finishCreate())
        // The clear carries the id the create in front of it just stored.
        expect(sent).toEqual(['create', 'clear NEW-ID'])
        await act(async () => {
            finishClear()
            await Promise.all(attempts)
        })
        expect(sent).toEqual(['create', 'clear NEW-ID', 'update'])
    })

    test('clearDevicePushToken is a no-op when the target deployment has no device ID', async () => {
        vi.resetModules()

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await act(async () => {
            await result.current.clearDevicePushToken('developer')
        })

        expect(mockedRegisterDeviceEndpoint).not.toHaveBeenCalled()
    })

    test('clearDevicePushToken swallows endpoint failures (best-effort)', async () => {
        vi.resetModules()
        mockedRegisterDeviceEndpoint.mockRejectedValueOnce(
            new PeraNetworkError('client', { status: 404 }),
        )

        const { useDeviceStore } = await import('../../store')
        const useDevice = await importUseDevice()

        useDeviceStore.getState().resetState()
        await seedDeviceId('developer', 'stale-id')

        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })

        await expect(
            act(async () => {
                await result.current.clearDevicePushToken('developer')
            }),
        ).resolves.not.toThrow()
    })

    const mountDevice = async (storedId?: string) => {
        vi.resetModules()
        const { useDeviceStore, deviceIdForDeployment } =
            await import('../../store')
        const useDevice = await importUseDevice()
        const queue = await import('../../registrations/registrationQueue')
        useDeviceStore.getState().resetState()
        if (storedId) await seedDeviceId('live', storedId)
        const { result } = renderHook(() => useDevice(), {
            wrapper: createWrapper(),
        })
        return {
            ...queue,
            result,
            state: () => useDeviceStore.getState(),
            setState: useDeviceStore.setState,
            liveId: () =>
                deviceIdForDeployment(useDeviceStore.getState(), 'live'),
            register: (sent = accounts) =>
                act(() => result.current.registerDevice(sent)),
        }
    }

    const refusedWith = (status: number, backendCode?: string) =>
        new PeraNetworkError('client', { status, backendCode })

    const idsSent = () =>
        mockedRegisterDeviceMutation.mock.calls.map(
            ([{ data }]) => (data as { id?: string }).id,
        )

    describe('what the app keeps about a device', () => {
        const GIVEN_UP = { at: 1, givenUpId: 'DEV-1' }
        const mountWithHandler = async (storedId?: string) => {
            const device = await mountDevice(storedId)
            const { setDeviceReplacedHandler } =
                await import('../../registrations')
            const idsAtCall: unknown[] = []
            const handler = vi.fn(async () => {
                idsAtCall.push(device.liveId())
            })
            setDeviceReplacedHandler(handler)
            return { ...device, handler, idsAtCall }
        }

        test('is cleared before the id of a re-created device is stored', async () => {
            const { register, handler, idsAtCall, liveId } =
                await mountWithHandler('DEV-1')
            mockedRegisterDeviceMutation
                .mockRejectedValueOnce(refusedWith(404))
                .mockResolvedValueOnce({ id: 'DEV-2' })

            await register()

            expect(handler).toHaveBeenCalledExactlyOnceWith('live')
            expect(idsAtCall).toEqual(['DEV-1'])
            expect(liveId()).toBe('DEV-2')
        })

        test('is cleared once for a device that was given up, also after a restart', async () => {
            const { register, handler, idsAtCall, setState } =
                await mountWithHandler()
            setState({ deviceReplacedAt: { live: GIVEN_UP } })
            mockedRegisterDeviceMutation.mockResolvedValue({ id: 'DEV-2' })

            await register()
            await register()

            expect(handler).toHaveBeenCalledExactlyOnceWith('live')
            expect(idsAtCall).toEqual([null])
        })

        test.each([
            ['a first registration', undefined, {}],
            ['the same device', 'DEV-1', { live: { at: 1 } }],
            [
                'the server answers with the device that was given up',
                undefined,
                { live: GIVEN_UP },
            ],
            [
                'the last replacement was answered long ago',
                undefined,
                { live: { at: 1 } },
            ],
            [
                'a replacement on the other deployment',
                undefined,
                { developer: GIVEN_UP },
            ],
        ])('stays: %s', async (_, storedId, deviceReplacedAt) => {
            const { register, handler, setState } =
                await mountWithHandler(storedId)
            setState({ deviceReplacedAt })
            mockedRegisterDeviceMutation.mockResolvedValue({ id: 'DEV-1' })

            await register()

            expect(handler).not.toHaveBeenCalled()
        })

        test.each([
            ['fails', () => Promise.reject(new Error('disk full'))],
            ['hangs', () => new Promise<void>(() => undefined)],
        ])(
            'does not hold up the new device when clearing %s',
            async (_, clear) => {
                const { register, handler, liveId } =
                    await mountWithHandler('DEV-1')
                handler.mockImplementation(clear)
                mockedRegisterDeviceMutation
                    .mockRejectedValueOnce(refusedWith(404))
                    .mockResolvedValueOnce({ id: 'DEV-2' })

                await register()

                expect(liveId()).toBe('DEV-2')
            },
        )

        test('is not followed by the new id when a wipe came during the clearing', async () => {
            const { register, handler, liveId, setState, ...device } =
                await mountWithHandler()
            setState({ deviceReplacedAt: { live: GIVEN_UP } })
            mockedRegisterDeviceMutation.mockResolvedValue({ id: 'DEV-2' })
            handler.mockImplementation(async () => {
                void device.withRegistrationsPaused(async () => {
                    await device.whenRegistrationSettles('live', 1)
                    await new Promise(resolve => setTimeout(resolve, 100))
                })
                await new Promise(resolve => setTimeout(resolve, 50))
            })

            await expect(register()).rejects.toThrow('paused')

            expect(liveId()).toBeNull()
        })
    })

    describe('with a device secret', () => {
        test.each(['lost', 'unreadable'] as const)(
            'sends nothing for a stored device while the secret is %s',
            async status => {
                const device = await mountDevice('DEV-1')
                device.setState({ secretDeployments: ['live'] })
                mockedReadStatus.mockResolvedValue(status)

                await expect(device.register()).rejects.toMatchObject({
                    name: 'DeviceSecretUnavailableError',
                })

                expect(mockedRegisterDeviceMutation).not.toHaveBeenCalled()
                expect(device.liveId()).toBe('DEV-1')
            },
        )

        test('sends nothing while a listed secret without a marker is unreadable', async () => {
            const device = await mountDevice('DEV-1')
            mockListedKeys.push({ id: 'device-secret/live' })
            mockedReadStatus.mockResolvedValue('unreadable')

            await expect(device.register()).rejects.toMatchObject({
                name: 'DeviceSecretUnavailableError',
            })

            expect(mockedRegisterDeviceMutation).not.toHaveBeenCalled()
        })

        describe('that never existed, while the key store is unavailable', () => {
            const mountUnavailable = async () => {
                const device = await mountDevice('DEV-1')
                mockedReadStatus.mockResolvedValue('unreadable')
                return device
            }

            test('sends the update', async () => {
                const device = await mountUnavailable()

                expect(await device.register()).toEqual({ createdNew: false })

                expect(idsSent()).toEqual(['DEV-1'])
            })

            test.each([
                ['replays a 400', refusedWith(400)],
                [
                    'leaves out a refused chain',
                    refusedWith(422, 'unknown_chain'),
                ],
            ])('%s', async (_name, error) => {
                const device = await mountUnavailable()
                mockedRegisterDeviceMutation.mockRejectedValueOnce(error)

                await device.register(multiChainAccounts)

                expect(idsSent()).toEqual(['DEV-1', 'DEV-1'])
            })

            test('keeps the id and creates nothing after a 404', async () => {
                const device = await mountUnavailable()
                mockedRegisterDeviceMutation.mockRejectedValueOnce(
                    refusedWith(404),
                )

                await expect(device.register()).rejects.toMatchObject({
                    name: 'DeviceSecretUnavailableError',
                })

                expect(idsSent()).toEqual(['DEV-1'])
                expect(device.liveId()).toBe('DEV-1')
            })

            test('sends the push token clear', async () => {
                const device = await mountUnavailable()

                await device.result.current.clearDevicePushToken('live')

                expect(mockedRegisterDeviceEndpoint).toHaveBeenCalledOnce()
            })
        })

        test('reports a secret that locks right before the request as unavailable', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus.mockResolvedValue('ok')
            const { DeviceSecretUnreadableError } = await import('../../secret')
            mockedRegisterDeviceMutation.mockRejectedValueOnce(
                new DeviceSecretUnreadableError('locked'),
            )

            await expect(device.register()).rejects.toMatchObject({
                name: 'DeviceSecretUnavailableError',
            })
        })

        test.each(['none', 'lost', 'unreadable', 'ok'] as const)(
            'creates a device when none is stored and the secret is %s',
            async status => {
                const device = await mountDevice()
                mockedReadStatus.mockResolvedValue(status)

                expect(await device.register()).toEqual({ createdNew: true })

                expect(device.liveId()).toBe('new-device-id')
            },
        )

        test('asks for a new proof once a created device is stored', async () => {
            const device = await mountDevice()
            mockedReadStatus.mockResolvedValue('ok')
            device.setState({
                secretDeployments: ['live'],
                secretRegistration: { live: 'due' },
            })

            await device.register()

            expect(device.state().secretRegistration).toEqual({
                live: 'awaitingProof',
            })
        })

        test('keeps the device and every chain when the server refuses the secret', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus.mockResolvedValue('ok')
            const refusal = refusedWith(422, 'device_secret_mismatch')
            mockedRegisterDeviceMutation.mockRejectedValueOnce(refusal)
            device.setState({ secretRegistration: { live: 'due' } })

            await expect(device.register(multiChainAccounts)).rejects.toBe(
                refusal,
            )

            expect(mockedRegisterDeviceMutation).toHaveBeenCalledOnce()
            expect(device.liveId()).toBe('DEV-1')
            expect(device.state()).toMatchObject({
                refusedSecretDeployments: ['live'],
                secretRegistration: { live: 'awaitingProof' },
            })

            await device.register(multiChainAccounts)

            expect(chainsSent(1)).toEqual(['algorand', 'ethereum'])
            expect(device.state().refusedSecretDeployments).toEqual([])
        })

        test('does not hold a refusal against a device id that replaced the refused one', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus.mockResolvedValue('ok')
            mockedRegisterDeviceMutation.mockImplementationOnce(async () => {
                device.state().setDeviceID('live', 'DEV-2')
                throw refusedWith(422, 'device_secret_mismatch')
            })

            await expect(device.register()).rejects.toThrow()

            expect(device.state().refusedSecretDeployments).toEqual([])
        })

        test.each([
            ['awaitingProof', 'due', false],
            ['awaitingProof', undefined, false],
            [undefined, 'due', false],
            ['due', undefined, false],
            ['due', 'due', true],
            ['due', 'awaitingProof', true],
            ['awaitingProof', 'awaitingProof', true],
            [undefined, undefined, true],
        ] as const)(
            'for a request sent while %s and refused while %s, notes the refusal: %s',
            async (before, after, isRefused) => {
                const device = await mountDevice('DEV-1')
                mockedReadStatus.mockResolvedValue('ok')
                device.setState({
                    secretRegistration: before ? { live: before } : {},
                })
                const refusal = refusedWith(422, 'device_secret_mismatch')
                mockedRegisterDeviceMutation.mockImplementationOnce(
                    async () => {
                        device.setState({
                            secretRegistration: after ? { live: after } : {},
                        })
                        throw refusal
                    },
                )

                await expect(device.register()).rejects.toBe(refusal)

                expect(device.state().refusedSecretDeployments).toEqual(
                    isRefused ? ['live'] : [],
                )
                expect(device.state().secretRegistration.live).toBe(
                    isRefused ? 'awaitingProof' : after,
                )
            },
        )

        test('does not settle a due registration by creating a device', async () => {
            const device = await mountDevice('DEV-1')
            device.setState({
                secretDeployments: ['live'],
                secretRegistration: { live: 'due' },
            })
            mockedReadStatus.mockResolvedValue('ok')
            mockedRegisterDeviceMutation
                .mockRejectedValueOnce(refusedWith(404))
                .mockResolvedValueOnce({ id: 'DEV-2' })
            const { useDeviceStore } = await import('../../store')
            const seen = new Set<unknown>()
            const unsubscribe = useDeviceStore.subscribe(state =>
                seen.add(state.secretRegistration.live),
            )

            await device.register()
            unsubscribe()

            expect([...seen]).toEqual(['awaitingProof'])
            expect(device.state().secretRegistration).toEqual({
                live: 'awaitingProof',
            })
        })

        test('settles a due registration that carried the secret', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus.mockResolvedValue('ok')
            device.setState({ secretRegistration: { live: 'due' } })

            await device.register()

            expect(device.state().secretRegistration).toEqual({})
        })

        test('leaves a registration due that went out without the secret', async () => {
            const device = await mountDevice('DEV-1')
            device.setState({ secretRegistration: { live: 'due' } })

            await device.register()

            expect(device.state().secretRegistration).toEqual({ live: 'due' })
        })

        test('leaves a registration due that became due after this one started', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus.mockResolvedValue('ok')
            device.setState({ secretRegistration: { live: 'awaitingProof' } })
            mockedRegisterDeviceMutation.mockImplementationOnce(async () => {
                device.setState({ secretRegistration: { live: 'due' } })
                return { id: 'DEV-1' }
            })

            await device.register()

            expect(device.state().secretRegistration).toEqual({ live: 'due' })
        })

        test('re-creates the device after a 404 that carried the secret, and asks for a new proof', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus.mockResolvedValue('ok')
            device.setState({ secretDeployments: ['live'] })
            mockedRegisterDeviceMutation.mockRejectedValueOnce(refusedWith(404))

            expect(await device.register()).toEqual({ createdNew: true })

            expect(idsSent()).toEqual(['DEV-1', undefined])
            expect(device.state()).toMatchObject({
                secretDeployments: ['live'],
                secretRegistration: { live: 'awaitingProof' },
            })
        })

        test('sends once more, without re-creating, when a secret turned up behind a 404', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus
                .mockResolvedValueOnce('none')
                .mockResolvedValue('ok')
            mockedRegisterDeviceMutation.mockRejectedValueOnce(refusedWith(404))

            expect(await device.register()).toEqual({ createdNew: false })

            expect(idsSent()).toEqual(['DEV-1', 'DEV-1'])
            expect(device.liveId()).toBe('DEV-1')
        })

        test('re-creates when the second try, with the secret, gets a 404 too', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus
                .mockResolvedValueOnce('none')
                .mockResolvedValue('ok')
            mockedRegisterDeviceMutation
                .mockRejectedValueOnce(refusedWith(404))
                .mockRejectedValueOnce(refusedWith(404))

            expect(await device.register()).toEqual({ createdNew: true })

            expect(idsSent()).toEqual(['DEV-1', 'DEV-1', undefined])
        })

        test.each(['lost', 'unreadable'] as const)(
            'never re-creates behind a 404 while the secret is %s',
            async status => {
                const device = await mountDevice('DEV-1')
                mockedReadStatus
                    .mockResolvedValueOnce('none')
                    .mockResolvedValue(status)
                mockedRegisterDeviceMutation.mockRejectedValueOnce(
                    refusedWith(404),
                )

                await expect(device.register()).rejects.toMatchObject({
                    name: 'DeviceSecretUnavailableError',
                })

                expect(idsSent()).toEqual(['DEV-1'])
                expect(device.liveId()).toBe('DEV-1')
            },
        )

        describe('replaced by another window during its request', () => {
            const mountReplaced = async (
                newId: string | null,
                before: DeviceSecretStatus,
            ) => {
                const device = await mountDevice('DEV-1')
                mockedReadStatus
                    .mockResolvedValueOnce(before)
                    .mockResolvedValue('ok')
                mockedRegisterDeviceMutation.mockImplementationOnce(
                    async () => {
                        device.state().setDeviceID('live', newId)
                        throw refusedWith(404)
                    },
                )
                return device
            }

            // Without a secret at first: the other window has forgotten the old
            // one and made another by the time the answer is here.
            test.each(['ok', 'none'] as const)(
                'registers against the new device, secret at first: %s',
                async before => {
                    const device = await mountReplaced('DEV-2', before)

                    expect(await device.register()).toEqual({
                        createdNew: false,
                    })

                    expect(idsSent()).toEqual(['DEV-1', 'DEV-2'])
                    expect(device.liveId()).toBe('DEV-2')
                },
            )

            test('creates nothing while that window still registers its own', async () => {
                const device = await mountReplaced(null, 'ok')

                await expect(device.register()).rejects.toMatchObject({
                    status: 404,
                })

                expect(idsSent()).toEqual(['DEV-1'])
            })

            test('still creates a device when the new one is unknown too', async () => {
                const device = await mountReplaced('DEV-2', 'ok')
                mockedRegisterDeviceMutation.mockRejectedValueOnce(
                    refusedWith(404),
                )

                expect(await device.register()).toEqual({ createdNew: true })

                expect(idsSent()).toEqual(['DEV-1', 'DEV-2', undefined])
            })
        })

        test('clears a push token once more when a secret turned up behind a 404', async () => {
            const device = await mountDevice('DEV-1')
            mockedReadStatus
                .mockResolvedValueOnce('none')
                .mockResolvedValue('ok')
            mockedRegisterDeviceEndpoint.mockRejectedValueOnce(refusedWith(404))

            await device.result.current.clearDevicePushToken('live')

            expect(mockedRegisterDeviceEndpoint).toHaveBeenCalledTimes(2)
            expect(mockedRegisterDeviceMutation).not.toHaveBeenCalled()
        })

        test.each(['lost', 'unreadable'] as const)(
            'sends no push token clear while the secret is %s',
            async status => {
                const device = await mountDevice('DEV-1')
                device.setState({ secretDeployments: ['live'] })
                mockedReadStatus.mockResolvedValue(status)

                await device.result.current.clearDevicePushToken('live')

                expect(mockedRegisterDeviceEndpoint).not.toHaveBeenCalled()
            },
        )
    })

    test('clears the push token of the device that a registration before it re-created', async () => {
        const device = await mountDevice('DEV-1')
        mockedRegisterDeviceMutation.mockRejectedValueOnce(refusedWith(404))

        await act(async () => {
            await Promise.all([
                device.result.current.registerDevice(accounts),
                device.result.current.clearDevicePushToken('live'),
            ])
        })

        expect(mockedRegisterDeviceEndpoint).toHaveBeenCalledExactlyOnceWith(
            'live',
            expect.objectContaining({ id: 'new-device-id' }),
        )
    })

    test('stores a registration that outlasts a wait with no pause', async () => {
        const device = await mountDevice()
        let answer: (response: unknown) => void = () => undefined
        mockedRegisterDeviceMutation.mockReturnValueOnce(
            new Promise(resolve => {
                answer = resolve
            }),
        )
        const registered = device.result.current.registerDevice(accounts)

        await device.whenRegistrationSettles('live', 1)
        answer({ id: 'SLOW' })

        expect(await registered).toEqual({ createdNew: true })
        expect(device.liveId()).toBe('SLOW')
    })

    test('ends with the full account list after live, developer and live again', async () => {
        const device = await mountDevice('DEV-1')
        const heldByServer: unknown[] = []
        let finishClear: () => void = () => undefined
        mockedRegisterDeviceEndpoint.mockImplementation(
            async (_deployment, { accounts: sent }) => {
                await new Promise<void>(resolve => {
                    finishClear = resolve
                })
                heldByServer.push(sent)
            },
        )
        mockedRegisterDeviceMutation.mockImplementation(async ({ data }) => {
            heldByServer.push(data.accounts)
            return { id: 'DEV-1' }
        })

        const cleared = device.result.current.clearDevicePushToken('live')
        const registered = device.result.current.registerDevice(accounts)
        await vi.waitFor(() =>
            expect(mockedRegisterDeviceEndpoint).toHaveBeenCalled(),
        )
        finishClear()
        await act(async () => {
            await Promise.all([cleared, registered])
        })

        expect(heldByServer).toEqual([[], accounts])
    })

    describe('while registrations are paused', () => {
        const PAUSED = { name: 'RegistrationsPausedError' }

        /** Holds the first request until it is answered. */
        const holdFirstRequest = () => {
            let resolve: (value: unknown) => void = () => undefined
            let reject: (error: unknown) => void = () => undefined
            mockedRegisterDeviceMutation.mockImplementationOnce(
                () =>
                    new Promise((settle, fail) => {
                        resolve = settle
                        reject = fail
                    }),
            )
            return {
                started: () =>
                    vi.waitFor(() =>
                        expect(mockedRegisterDeviceMutation).toHaveBeenCalled(),
                    ),
                resolve: (value: unknown) => resolve(value),
                reject: (error: unknown) => reject(error),
            }
        }

        test('starts no registration and no push token clear', async () => {
            const device = await mountDevice('DEV-1')

            await device.withRegistrationsPaused(async () => {
                await expect(
                    device.result.current.registerDevice(accounts),
                ).rejects.toMatchObject(PAUSED)
                await expect(
                    device.result.current.clearDevicePushToken('live'),
                ).rejects.toMatchObject(PAUSED)
            })

            expect(mockedRegisterDeviceMutation).not.toHaveBeenCalled()
            expect(mockedRegisterDeviceEndpoint).not.toHaveBeenCalled()
        })

        test('sends nothing when the pause starts while the secret is being read', async () => {
            const device = await mountDevice('DEV-1')
            let answer: (status: DeviceSecretStatus) => void = () => undefined
            mockedReadStatus.mockReturnValueOnce(
                new Promise(resolve => {
                    answer = resolve
                }),
            )
            const registered = device.result.current.registerDevice(accounts)

            await device.withRegistrationsPaused(async () => {
                answer('none')
                await expect(registered).rejects.toMatchObject(PAUSED)
            })

            expect(mockedRegisterDeviceMutation).not.toHaveBeenCalled()
        })

        test.each([
            ['the replay after a 400', refusedWith(400)],
            [
                'a request without the refused chain',
                refusedWith(422, 'unknown_chain'),
            ],
            ['the re-create after a 404', refusedWith(404)],
        ])('a running registration does not send %s', async (_name, error) => {
            const device = await mountDevice('DEV-1')
            const request = holdFirstRequest()
            const registered =
                device.result.current.registerDevice(multiChainAccounts)
            await request.started()

            await device.withRegistrationsPaused(async () => {
                request.reject(error)
                await expect(registered).rejects.toMatchObject(PAUSED)
            })

            expect(mockedRegisterDeviceMutation).toHaveBeenCalledOnce()
            expect(device.liveId()).toBe('DEV-1')
        })

        test('stores a device that is created before the wait for it ends', async () => {
            const device = await mountDevice()
            const request = holdFirstRequest()
            const registered = device.result.current.registerDevice(accounts)
            await request.started()

            await device.withRegistrationsPaused(async () => {
                const settled = device.whenRegistrationSettles('live', 5000)
                request.resolve({ id: 'IN-FLIGHT' })
                await settled
                expect(device.liveId()).toBe('IN-FLIGHT')
            })
            expect(await registered).toEqual({ createdNew: true })
        })

        test.each([
            ['a created device', undefined, { id: 'TOO-LATE' }],
            ['an update', 'DEV-1', { id: 'DEV-1' }],
        ])(
            'does not store %s that lands after the wait for it ended',
            async (_name, storedId, response) => {
                const device = await mountDevice(storedId)
                const request = holdFirstRequest()
                const registered =
                    device.result.current.registerDevice(accounts)
                await request.started()

                await device.withRegistrationsPaused(async () => {
                    await device.whenRegistrationSettles('live', 1)
                    device.state().resetState()
                })
                request.resolve(response)

                await expect(registered).rejects.toMatchObject(PAUSED)
                expect(device.liveId()).toBeNull()
                expect(device.state().registeredAccounts).toEqual({})
            },
        )

        test('leaves the cleared store alone when a migrated device was being re-created', async () => {
            const device = await mountDevice('MIGRATED-1')
            device.state().setDeviceIdOrigin('live', 'migrated')
            mockedRegisterDeviceMutation.mockRejectedValueOnce(refusedWith(404))
            const create = holdFirstRequest()
            const registered = device.result.current.registerDevice(accounts)
            await vi.waitFor(() =>
                expect(mockedRegisterDeviceMutation).toHaveBeenCalledTimes(2),
            )

            await device.withRegistrationsPaused(async () => {
                await device.whenRegistrationSettles('live', 1)
                device.state().resetState()
            })
            create.resolve({ id: 'TOO-LATE' })

            await expect(registered).rejects.toMatchObject(PAUSED)
            expect(device.state().deviceIdOrigins).toEqual({})
            expect(mockLogEvent).not.toHaveBeenCalled()
        })
    })
})
