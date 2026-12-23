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

// The background proofs together with the registration, against a small server
// with the backend's rules for a device and its secret.

import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi,
} from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { focusManager, useQuery } from '@tanstack/react-query'
import { AppState, type AppStateStatus } from 'react-native'

// See device-registration-v4.spec.tsx for the two unmocks.
vi.unmock('@perawallet/wallet-extension-platform-driver')
vi.unmock('@perawallet/wallet-extension-platform')

// Its query reads the backend's chain list, which no test here serves.
vi.mock('../providers/PeraServedChainsSync', () => ({
    PeraServedChainsSync: () => null,
}))

import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { server, http, HttpResponse } from '@test-utils/msw-server'
import { render } from '@test-utils/render'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    clearRegistrationQueuesForTests,
    deviceIdForDeployment,
    ensureDeviceSecret,
    forgetDeviceSecret,
    readDeviceSecretHash,
    readDeviceSecretHeader,
    setDeviceReplacedHandler,
    useDeviceStore,
    type DeviceRegistrationRequest,
} from '@perawallet/wallet-core-device'
import {
    AssetsPeraSchema,
    updateAssetPeraMetadata,
} from '@perawallet/wallet-core-assets'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getDatabase } from '@perawallet/wallet-core-database'
import { useKMS } from '@perawallet/wallet-core-kms'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { usePinCode, useSecurityStore } from '@perawallet/wallet-core-security'
import { logger, setDeviceSecretProvider } from '@perawallet/wallet-core-shared'
import { clearProofSetbacksForTests } from '@perawallet/wallet-core-signing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { DeviceRegistrar } from '@components/DeviceRegistrar'
import { useDeviceProofLifecycle } from '@hooks/useDeviceProofLifecycle'
import { useAutoLockListener } from '@modules/security/components/AutoLockGuard/useAutoLockListener'
import { clearReplacedDevice } from '../bootstrap/clear-replaced-device'
import { QueryProvider, queryClient } from '../providers/QueryProvider'

import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
} from './__fixtures__/onboarding'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

const OTHER_HASH = 'ee'.repeat(32)

const backend = {
    devices: new Map<string, { hash: string | null; proven: Set<string> }>(),
    sent: [] as string[],
    registered: [] as string[][],
    /** As for a push token that the server knows already. */
    isCreateAnsweredWithSameId: false,
    /** The answer to every update that would be fine. */
    faultyUpdate: null as 404 | 422 | 'ifSecret' | null,
}

const storedMarks = async (asset: { assetId: string; scope: ChainScope }) => {
    const rows = await getDatabase().select().from(AssetsPeraSchema).all()
    const row = rows.find(
        ({ assetId, scope }) =>
            assetId === asset.assetId && scope === toScopeKey(asset.scope),
    )
    return JSON.parse(row?.peraMetadataJson ?? '{}')
}

const refusal = (code: string) =>
    HttpResponse.json(
        { status: 422, error: 'Refused.', details: { code } },
        { status: 422 },
    )
const hashOf = (secret: string | null) =>
    secret && bytesToHex(sha256(hexToBytes(secret)))

const handlers = [
    http.post('*/api/v4/devices/', async ({ request }) => {
        const { id, accounts } =
            (await request.json()) as DeviceRegistrationRequest
        const secret = request.headers.get('X-Device-Secret')
        backend.sent.push(secret ? 'register with secret' : 'register')
        backend.registered.push(accounts.map(({ address }) => address))
        if (!id) {
            const newId = backend.isCreateAnsweredWithSameId
                ? '990001'
                : String(990_001 + backend.devices.size)
            backend.devices.set(newId, { hash: null, proven: new Set() })
            return HttpResponse.json({ id: newId })
        }
        const device = backend.devices.get(id)
        const isFaulty =
            backend.faultyUpdate === 404 ||
            (backend.faultyUpdate === 'ifSecret' && secret)
        if (!device || (device.hash && !secret) || isFaulty) {
            return HttpResponse.json({ error: 'Not found' }, { status: 404 })
        }
        return backend.faultyUpdate === 422 ||
            (device.hash && device.hash !== hashOf(secret))
            ? refusal('device_secret_mismatch')
            : HttpResponse.json({ id })
    }),
    http.post(
        '*/api/v4/devices/:id/key-proofs/challenge/',
        async ({ params, request }) => {
            const { secret_hash, keys } = (await request.json()) as {
                secret_hash: string
                keys: { chain: string; address: string }[]
            }
            backend.sent.push('challenge')
            const device = backend.devices.get(String(params.id))
            if (!device) return refusal('unknown_device')
            return HttpResponse.json({
                nonce: 'ab'.repeat(32),
                missing: keys.filter(
                    ({ address }) =>
                        device.hash !== secret_hash ||
                        !device.proven.has(address),
                ),
            })
        },
    ),
    http.post(
        '*/api/v4/devices/:id/key-proofs/',
        async ({ params, request }) => {
            const { proofs } = (await request.json()) as {
                proofs: { chain: string; address: string }[]
            }
            backend.sent.push('proof')
            const device = backend.devices.get(String(params.id))!
            device.hash = hashOf(request.headers.get('X-Device-Secret'))
            proofs.forEach(({ address }) => device.proven.add(address))
            return HttpResponse.json({
                results: proofs.map(({ chain, address }) => ({
                    chain,
                    address,
                    result: 'proven',
                })),
            })
        },
    ),
]

const appStateListeners = new Set<(next: AppStateStatus) => void>()
const goThrough = (...states: AppStateStatus[]) =>
    states.forEach(next => [...appStateListeners].forEach(each => each(next)))

const persister = {
    persistClient: vi.fn(),
    restoreClient: vi.fn(async () => undefined),
    removeClient: vi.fn(),
}
/** The phone's own wiring of focus and lock, in the order the app has it. */
const PhoneHost = () => (
    <QueryProvider persister={persister}>
        <LockedHost />
    </QueryProvider>
)
const guard = { unlock: () => undefined as void }
const LockedHost = () => {
    const { unlock } = useAutoLockListener()
    guard.unlock = unlock
    useDeviceProofLifecycle({ isEnabled: true })
    return <DeviceRegistrar />
}

const Host = () => {
    useDeviceProofLifecycle({ isEnabled: true })
    useQuery({
        queryKey: ['notifications', 'inbox'],
        queryFn: () => {
            backend.sent.push('inbox')
            return []
        },
    })
    return <DeviceRegistrar />
}

const seedAlgo25 = async (): Promise<WalletAccount> => {
    const { result: kms } = renderHook(() => useKMS())
    const { seedKey } = await act(() =>
        kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        }),
    )
    return {
        id: 'algo25-1',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: ALGO25_TEST_ADDRESS,
                keyPairId: seedKey.id ?? '',
            },
        },
        name: 'Account',
    }
}

const ledgerAccount: WalletAccount = {
    id: 'ledger-1',
    custody: {
        kind: 'hardware',
        device: {
            manufacturer: 'ledger',
            transportType: 'ble',
            deviceId: 'ledger',
            deviceName: 'Ledger',
        },
        accountIndex: 0,
    },
    chains: { algorand: { address: HD_TEST_ADDRESS } },
    name: 'Ledger',
}

const watchedAccount: WalletAccount = {
    id: 'watch-1',
    custody: { kind: 'watch' },
    chains: { algorand: { address: HD_TEST_ADDRESS } },
    name: 'Watched account',
}

const state = () => useDeviceStore.getState()
const liveId = () => deviceIdForDeployment(state(), 'live')
const setFlag = (isOn: boolean) =>
    useRemoteConfigStore
        .getState()
        .setConfigOverride('enable_device_proofs', isOn)
const setLocked = (isLocked: boolean) =>
    act(() => useSecurityStore.getState().setAppLockActive(isLocked))

/** The requests once nothing more is sent. */
const settled = async (): Promise<string[]> => {
    let count = -1
    while (count !== backend.sent.length) {
        count = backend.sent.length
        await act(() => new Promise(resolve => setTimeout(resolve, 300)))
    }
    return backend.sent
}
const launch = async (...accounts: WalletAccount[]) => {
    useAccountsStore.getState().setAccounts(accounts)
    render(<Host />)
    await waitFor(() => expect(backend.sent).toContain('inbox'), {
        timeout: SLOW_WAIT_TIMEOUT_MS,
    })
    return settled()
}

/** A device of an earlier launch, whose secret the server knows as `hash`. */
const haveDevice = async (hash?: string, ...proven: string[]) => {
    state().setDeviceID('live', '990001')
    await ensureDeviceSecret('live')
    backend.devices.set('990001', {
        hash: hash ?? (await readDeviceSecretHash('live')),
        proven: new Set(proven),
    })
}

describe('device proofs in the background', () => {
    const reset = async () => {
        await forgetDeviceSecret('live')
        useAccountsStore.getState().setAccounts([])
        state().resetState()
        clearRegistrationQueuesForTests()
        clearProofSetbacksForTests()
        useRemoteConfigStore.getState().resetState()
        await resetTestKeystore()
    }

    beforeEach(async () => {
        await reset()
        backend.devices.clear()
        backend.sent = []
        backend.registered = []
        backend.faultyUpdate = null
        backend.isCreateAnsweredWithSameId = false
        server.use(...handlers)
        setDeviceSecretProvider(readDeviceSecretHeader)
        useRemoteConfigStore
            .getState()
            .setConfigOverride('enable_device_registration_v4', true)
        setFlag(true)
        setLocked(false)
        focusManager.setFocused(true)
    })

    afterEach(async () => {
        cleanup()
        focusManager.setFocused(undefined)
        await reset()
    })

    it('proves the key of a new wallet and reads the inbox again', async () => {
        const sent = await launch(await seedAlgo25())

        expect(sent.filter(each => each !== 'inbox')).toEqual([
            'register',
            'challenge',
            'proof',
            'register with secret',
        ])
        expect(sent.at(-1)).toBe('inbox')
        expect(state().secretRegistration).toEqual({})
        expect(state().pendingRegistrationDeployments).toEqual([])
    })

    it('sends only the registration while the flag is off', async () => {
        setFlag(false)

        expect(await launch(await seedAlgo25())).toEqual(['inbox', 'register'])
        expect(await readDeviceSecretHeader('live')).toBeNull()
    })

    it('sends no proof before the unlock', async () => {
        setLocked(true)
        const account = await seedAlgo25()
        expect(await launch(account)).toEqual(['inbox', 'register'])

        setLocked(false)
        await waitFor(() => expect(backend.sent).toContain('proof'), {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
    })

    it('only asks what is missing when all is proven', async () => {
        await haveDevice(undefined, ALGO25_TEST_ADDRESS)
        useDeviceStore.setState({ secretRegistration: {} })

        expect(await launch(await seedAlgo25())).toEqual([
            'inbox',
            'register with secret',
            'challenge',
        ])
    })

    it('registers and asks once more, not twice, when an unlock mounts all again', async () => {
        await launch(await seedAlgo25())
        cleanup()
        backend.sent = []
        setLocked(true)
        render(<Host />)
        setLocked(false)

        const sent = await settled()
        expect(sent.filter(each => each !== 'inbox').sort()).toEqual([
            'challenge',
            'register with secret',
        ])
    })

    it('settles a registration that was still due at the launch, once', async () => {
        await haveDevice(undefined, ALGO25_TEST_ADDRESS)
        state().markDeviceSecretHeld('live', '990001')
        expect(state().secretRegistration).toEqual({ live: 'due' })

        const sent = await launch(await seedAlgo25())

        expect(sent.filter(each => each !== 'inbox')).toEqual([
            'register with secret',
            'challenge',
        ])
        expect(sent.filter(each => each === 'inbox')).toHaveLength(2)
        expect(state().secretRegistration).toEqual({})
    })

    it('heals a refused registration without a reconnect or a return', async () => {
        await haveDevice(OTHER_HASH, ALGO25_TEST_ADDRESS)
        const account = await seedAlgo25()

        const sent = await launch(account, watchedAccount)

        // The last challenge follows the first list the server accepted.
        expect(sent.filter(each => each !== 'inbox')).toEqual([
            'register with secret',
            'challenge',
            'proof',
            'register with secret',
            'challenge',
        ])
        expect(backend.registered.at(-1)).toEqual([
            ALGO25_TEST_ADDRESS,
            HD_TEST_ADDRESS,
        ])
        expect(sent.lastIndexOf('inbox')).toBeGreaterThan(
            sent.lastIndexOf('register with secret'),
        )
        expect(state().pendingRegistrationDeployments).toEqual([])
        expect(liveId()).toBe('990001')
    })

    it('replaces the device of a Ledger-only wallet once when its secret is refused', async () => {
        await haveDevice(OTHER_HASH)

        const sent = await launch(ledgerAccount)

        expect(sent.filter(each => each !== 'inbox')).toEqual([
            'register with secret',
            'register',
        ])
        expect(liveId()).toBe('990002')
        expect(await readDeviceSecretHeader('live')).toBeNull()
        expect(state().pendingRegistrationDeployments).toEqual([])
    })

    it.each([
        ['given up', OTHER_HASH, null, () => ledgerAccount],
        ['unknown to the server', undefined, 404 as const, seedAlgo25],
    ])(
        'clears the favorites and price alerts of a device that is %s',
        async (_, hash, faultyUpdate, account) => {
            await setupTestDatabase()
            onTestFinished(teardownTestDatabase)
            const marked = { isFavorited: true, isPriceAlertEnabled: true }
            const cleared = { isFavorited: false, isPriceAlertEnabled: false }
            const asset = (networkId: string) => ({
                assetId: '31566704',
                scope: { chainId: 'algorand' as const, networkId },
            })
            await updateAssetPeraMetadata({
                ...asset('mainnet'),
                updates: marked,
            })
            await updateAssetPeraMetadata({
                ...asset('testnet'),
                updates: marked,
            })
            const keys = [
                ['assets', 'list'],
                ['accounts', 'holdings-page'],
            ]
            keys.forEach(key => queryClient.setQueryData(key, []))
            await haveDevice(hash)
            backend.faultyUpdate = faultyUpdate
            setDeviceReplacedHandler(clearReplacedDevice)
            try {
                await launch(await account())
                expect(liveId()).not.toBe('990001')
            } finally {
                setDeviceReplacedHandler(null)
            }

            expect(await storedMarks(asset('mainnet'))).toMatchObject(cleared)
            expect(await storedMarks(asset('testnet'))).toMatchObject(marked)
            for (const key of keys) {
                expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
            }
        },
    )

    it('keeps the favorites when the server answers with the device that was given up', async () => {
        await setupTestDatabase()
        onTestFinished(teardownTestDatabase)
        const asset = {
            assetId: '31566704',
            scope: { chainId: 'algorand' as const, networkId: 'mainnet' },
        }
        await updateAssetPeraMetadata({
            ...asset,
            updates: { isFavorited: true },
        })
        await haveDevice(OTHER_HASH)
        backend.isCreateAnsweredWithSameId = true
        setDeviceReplacedHandler(clearReplacedDevice)
        onTestFinished(() => setDeviceReplacedHandler(null))

        const sent = await launch(ledgerAccount)

        expect(sent).toContain('register')
        expect(liveId()).toBe('990001')
        expect(await storedMarks(asset)).toMatchObject({
            isFavorited: true,
        })
    })

    describe('with a server that never accepts what it was proven', () => {
        const realTimeout = globalThis.setTimeout
        const answered = () =>
            act(async () => {
                for (let count = -1; count !== backend.sent.length;) {
                    count = backend.sent.length
                    await new Promise(resolve => realTimeout(resolve, 25))
                }
            })
        const passAnHour = async (account: WalletAccount) => {
            vi.useFakeTimers({
                toFake: ['setTimeout', 'clearTimeout', 'Date'],
            })
            try {
                useAccountsStore.getState().setAccounts([account])
                render(<Host />)
                await answered()
                for (let halfMinute = 0; halfMinute < 120; halfMinute++) {
                    await act(() => vi.advanceTimersByTimeAsync(30_000))
                    await answered()
                }
            } finally {
                vi.useRealTimers()
            }
        }

        it.each([
            ['404 to an update with a secret', 'ifSecret', 10],
            ['404 to every update', 404, 10],
            ['422 to every update', 422, 1],
        ] as const)(
            'makes few devices in an hour: %s',
            async (_, faultyUpdate, devices) => {
                backend.faultyUpdate = faultyUpdate

                await passAnHour(await seedAlgo25())

                expect(backend.devices.size).toBe(devices)
                expect(backend.sent.length).toBeLessThan(60)
            },
            60_000,
        )

        it('replaces the device of a Ledger-only wallet once', async () => {
            await haveDevice(OTHER_HASH)
            backend.faultyUpdate = 422

            await passAnHour(ledgerAccount)

            expect(backend.devices.size).toBe(2)
        }, 60_000)
    })

    it('sends nothing on the return from the background before the PIN is entered', async () => {
        const listen = vi
            .spyOn(AppState, 'addEventListener')
            .mockImplementation((_event, listener) => {
                appStateListeners.add(listener as never)
                return {
                    remove: () => appStateListeners.delete(listener as never),
                }
            })
        const { result: pin } = renderHook(() => usePinCode())
        await act(() => pin.current.savePin('123456'))
        useAccountsStore.getState().setAccounts([await seedAlgo25()])
        render(<PhoneHost />)
        await settled()
        expect(backend.sent).toEqual(['register'])
        await act(async () => guard.unlock())
        await waitFor(() => expect(backend.sent).toContain('proof'), {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        await settled()
        // A pending registration makes a return start a run.
        await act(async () => state().setRegistrationPending('live', true))
        await settled()
        backend.sent = []

        await act(async () => goThrough('inactive', 'background'))
        const clock = getProvider().monotonicClock
        const now = clock.now()!
        const later = vi.spyOn(clock, 'now').mockReturnValue({
            ...now,
            elapsedMs: now.elapsedMs + 24 * 60 * 60 * 1000,
        })
        try {
            // Not in `act`, which renders the lock before anything else runs.
            const logs = (['info', 'warn'] as const).map(level =>
                vi.spyOn(logger, level),
            )
            goThrough('inactive', 'active')
            await settled()
            // Not even a run that the lock would then stop.
            const logged = JSON.stringify(logs.map(log => log.mock.calls))
            logs.forEach(log => log.mockRestore())
            expect(logged).not.toContain('stopped')
            expect(useSecurityStore.getState().isAppLockActive).toBe(true)
            expect(backend.sent).not.toContain('challenge')

            await act(async () => guard.unlock())
            await waitFor(() => expect(backend.sent).toContain('challenge'), {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })
        } finally {
            later.mockRestore()
            listen.mockRestore()
            await act(() => pin.current.savePin(null))
        }
    })

    it('replaces it as well when the refusal comes after the first run', async () => {
        await haveDevice()
        await launch(ledgerAccount)
        expect(liveId()).toBe('990001')
        backend.sent = []
        backend.devices.get('990001')!.hash = OTHER_HASH

        await act(async () => {
            state().requestRegistration()
        })
        await settled()

        expect(backend.sent).toEqual(['register with secret', 'register'])
        expect(liveId()).toBe('990002')
    })
})
