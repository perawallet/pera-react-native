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
import { vi, describe, test, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

const registerStoreMock = vi.fn()

vi.mock('@perawallet/wallet-core-config', () => ({
    config: {
        defaultNetwork: 'mainnet',
    },
    peraDeploymentOf: (scope: { networkId: string }) =>
        ({ mainnet: 'live', testnet: 'developer' })[scope.networkId],
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...original,
        registerStore: registerStoreMock,
        createPersistStorage: createMockPersistStorage,
    }
})

describe('device/store', () => {
    beforeEach(() => {
        vi.resetModules()
    })

    test('initial state is empty', async () => {
        const { useDeviceStore } = await import('../index')
        const { result } = renderHook(() => useDeviceStore())

        expect(result.current.deviceIDs).toBeInstanceOf(Map)
        expect(result.current.deviceIDs.size).toBe(0)
        expect(result.current.pushToken).toBeNull()
    })

    test('setRegistrationPending tracks pending registrations per deployment', async () => {
        const { useDeviceStore } = await import('../index')
        const { result } = renderHook(() => useDeviceStore())

        act(() => {
            result.current.setRegistrationPending('live', true)
            result.current.setRegistrationPending('developer', true)
        })
        expect(result.current.pendingRegistrationDeployments).toEqual([
            'live',
            'developer',
        ])

        act(() => {
            result.current.setRegistrationPending('live', true)
        })
        expect(result.current.pendingRegistrationDeployments).toEqual([
            'live',
            'developer',
        ])

        act(() => {
            result.current.setRegistrationPending('live', false)
        })
        expect(result.current.pendingRegistrationDeployments).toEqual([
            'developer',
        ])
    })

    test('setPushToken stores the token', async () => {
        const { useDeviceStore } = await import('../index')
        const { result } = renderHook(() => useDeviceStore())

        act(() => {
            result.current.setPushToken('test-token-123')
        })

        expect(result.current.pushToken).toBe('test-token-123')
    })

    test('setDeviceID overwrites existing and keeps other networks intact', async () => {
        const { useDeviceStore, deviceIdForDeployment } =
            await import('../index')
        const { result } = renderHook(() => useDeviceStore())

        act(() => {
            result.current.setDeviceID('live', 'live-1')
            result.current.setDeviceID('developer', 'developer-1')
            result.current.setDeviceID('live', 'live-2')
        })

        expect(deviceIdForDeployment(result.current, 'live')).toBe('live-2')
        expect(deviceIdForDeployment(result.current, 'developer')).toBe(
            'developer-1',
        )
    })

    test('a developer id is read back by deployment and persists under algorand/testnet', async () => {
        const { useDeviceStore, deviceIdForDeployment } =
            await import('../index')
        act(() => {
            useDeviceStore.getState().setDeviceID('developer', 'id-1')
        })

        const state = useDeviceStore.getState()
        expect(deviceIdForDeployment(state, 'developer')).toBe('id-1')
        const { partialize } = useDeviceStore.persist.getOptions()
        expect(partialize?.(state)).toMatchObject({
            deviceIDs: { 'algorand/testnet': 'id-1' },
        })
    })

    test('an id stored under algorand/mainnet reads as the live deployment', async () => {
        const { useDeviceStore, deviceIdForDeployment } =
            await import('../index')
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        getProvider().keyValueStorage.setItem(
            'device-store',
            JSON.stringify({
                state: { deviceIDs: { 'algorand/mainnet': 'stored-id' } },
                version: 2,
            }),
        )

        await useDeviceStore.persist.rehydrate()

        expect(deviceIdForDeployment(useDeviceStore.getState(), 'live')).toBe(
            'stored-id',
        )
    })

    test('setDeviceID produces a new Map reference (immutability)', async () => {
        const { useDeviceStore } = await import('../index')
        const { result } = renderHook(() => useDeviceStore())

        const original = result.current.deviceIDs
        act(() => {
            result.current.setDeviceID('live', 'id')
        })

        expect(result.current.deviceIDs).not.toBe(original)
    })

    test('setDeviceIdOrigin tracks origins per deployment', async () => {
        const { useDeviceStore } = await import('../index')
        const { result } = renderHook(() => useDeviceStore())

        expect(result.current.deviceIdOrigins).toEqual({})

        act(() => {
            result.current.setDeviceIdOrigin('live', 'migrated')
            result.current.setDeviceIdOrigin('developer', 'migrated')
            result.current.setDeviceIdOrigin('live', 'recreated')
        })

        expect(result.current.deviceIdOrigins).toEqual({
            'algorand/mainnet': 'recreated',
            'algorand/testnet': 'migrated',
        })
    })

    test('persists deviceIdOrigins', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => {
            useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')
        })

        const { partialize } = useDeviceStore.persist.getOptions()
        const persisted = partialize?.(useDeviceStore.getState())

        expect(persisted).toMatchObject({
            deviceIdOrigins: { 'algorand/mainnet': 'migrated' },
        })
    })

    test('resetState clears deviceIdOrigins', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => {
            useDeviceStore.getState().setDeviceIdOrigin('live', 'migrated')
        })

        act(() => useDeviceStore.getState().resetState())

        expect(useDeviceStore.getState().deviceIdOrigins).toEqual({})
    })

    test('does not persist pendingRegistrationDeployments', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => {
            useDeviceStore.getState().setRegistrationPending('live', true)
        })

        const { partialize } = useDeviceStore.persist.getOptions()
        const persisted = partialize?.(useDeviceStore.getState())

        expect(persisted).not.toHaveProperty('pendingRegistrationDeployments')
    })

    test('resetState clears pendingRegistrationDeployments', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => {
            useDeviceStore.getState().setRegistrationPending('live', true)
        })

        act(() => useDeviceStore.getState().resetState())

        expect(
            useDeviceStore.getState().pendingRegistrationDeployments,
        ).toEqual([])
    })

    test('setRegisteredAccounts keeps each deployment apart and is never persisted', async () => {
        const { useDeviceStore } = await import('../index')
        const live = [
            {
                chainId: 'ethereum' as const,
                address: '0xabc',
                accountType: 'hdWallet',
                rank: 0,
                receiveNotifications: true,
            },
        ]

        act(() => {
            useDeviceStore.getState().setRegisteredAccounts('live', live)
            useDeviceStore.getState().setRegisteredAccounts('developer', [])
        })

        expect(useDeviceStore.getState().registeredAccounts).toEqual({
            live,
            developer: [],
        })
        const { partialize } = useDeviceStore.persist.getOptions()
        expect(partialize?.(useDeviceStore.getState())).not.toHaveProperty(
            'registeredAccounts',
        )
    })

    test('setRegisteredAccounts writes a new object even for an equal list, and resetState clears it', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => useDeviceStore.getState().setRegisteredAccounts('live', []))
        const first = useDeviceStore.getState().registeredAccounts

        act(() => useDeviceStore.getState().setRegisteredAccounts('live', []))
        expect(useDeviceStore.getState().registeredAccounts).not.toBe(first)

        act(() => useDeviceStore.getState().resetState())
        expect(useDeviceStore.getState().registeredAccounts).toEqual({})
    })

    test('setChainMuted adds a chain once and removes it', async () => {
        const { useDeviceStore } = await import('../index')

        act(() => {
            useDeviceStore.getState().setChainMuted('ethereum', true)
            useDeviceStore.getState().setChainMuted('ethereum', true)
        })
        expect(useDeviceStore.getState().mutedChainIds).toEqual(['ethereum'])

        act(() => useDeviceStore.getState().setChainMuted('ethereum', false))
        expect(useDeviceStore.getState().mutedChainIds).toEqual([])
    })

    test('persists mutedChainIds and rehydrates them', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useDeviceStore } = await import('../index')
        act(() => useDeviceStore.getState().setChainMuted('ethereum', true))

        const { partialize } = useDeviceStore.persist.getOptions()
        expect(partialize?.(useDeviceStore.getState())).toMatchObject({
            mutedChainIds: ['ethereum'],
        })

        act(() => useDeviceStore.setState({ mutedChainIds: [] }))
        getProvider().keyValueStorage.setItem(
            'device-store',
            JSON.stringify({
                state: { mutedChainIds: ['base'] },
                version: 2,
            }),
        )
        await useDeviceStore.persist.rehydrate()

        expect(useDeviceStore.getState().mutedChainIds).toEqual(['base'])
    })

    test('a persisted blob without mutedChainIds merges to none muted', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useDeviceStore } = await import('../index')
        getProvider().keyValueStorage.setItem(
            'device-store',
            JSON.stringify({
                state: { deviceIDs: { 'algorand/mainnet': 'stored-id' } },
                version: 2,
            }),
        )

        await useDeviceStore.persist.rehydrate()

        expect(useDeviceStore.getState().mutedChainIds).toEqual([])
    })

    test('resetState clears mutedChainIds', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => useDeviceStore.getState().setChainMuted('ethereum', true))

        act(() => useDeviceStore.getState().resetState())

        expect(useDeviceStore.getState().mutedChainIds).toEqual([])
    })

    test('persists what is known of the device secrets, but not this session only state', async () => {
        const { useDeviceStore } = await import('../index')
        const hardwareProofs = {
            'algorand/mainnet': {
                deviceId: 'id-1',
                provenAt: { 'algorand:ADDR': 1 },
            },
        }
        act(() => {
            useDeviceStore.getState().markDeviceSecretMade('live')
            useDeviceStore.setState({
                hardwareProofs,
                refusedSecretDeployments: ['live'],
                registrationRequests: 2,
            })
        })
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const stored = JSON.parse(
            getProvider().keyValueStorage.getItem('device-store') as string,
        ).state

        expect(stored).toMatchObject({
            secretDeployments: ['live'],
            hardwareProofs,
            secretRegistration: { live: 'awaitingProof' },
        })
        expect(stored).not.toHaveProperty('refusedSecretDeployments')
        expect(stored).not.toHaveProperty('registrationRequests')
    })

    test('the secret marker is set once and cleared per deployment', async () => {
        const { useDeviceStore } = await import('../index')
        const state = () => useDeviceStore.getState()
        act(() => {
            state().resetState()
            state().markDeviceSecretMade('live')
            state().markDeviceSecretMade('live')
            state().markDeviceSecretMade('developer')
        })
        expect(state().secretDeployments).toEqual(['live', 'developer'])

        act(() => state().markDeviceSecretForgotten('live'))

        expect(state().secretDeployments).toEqual(['developer'])
        expect(state().secretRegistration).toEqual({
            developer: 'awaitingProof',
        })
    })

    test('resetState clears everything known of the device secrets', async () => {
        const { useDeviceStore } = await import('../index')
        act(() => {
            useDeviceStore.getState().markDeviceSecretMade('live')
            useDeviceStore.setState({
                hardwareProofs: {
                    'algorand/mainnet': { deviceId: 'id-1', provenAt: {} },
                },
                refusedSecretDeployments: ['live'],
                registrationRequests: 2,
            })
        })

        act(() => useDeviceStore.getState().resetState())

        expect(useDeviceStore.getState()).toMatchObject({
            secretDeployments: [],
            hardwareProofs: {},
            secretRegistration: {},
            refusedSecretDeployments: [],
            registrationRequests: 0,
        })
    })

    test('a rehydrate drops the refusal of a device another window replaced, and keeps the others', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useDeviceStore } = await import('../index')
        const state = () => useDeviceStore.getState()
        act(() => {
            state().resetState()
            state().setDeviceID('live', 'refused-live')
            state().setDeviceID('developer', 'refused-developer')
            state().markDeviceSecretRefused('live', 'refused-live')
            state().markDeviceSecretRefused('developer', 'refused-developer')
        })
        getProvider().keyValueStorage.setItem(
            'device-store',
            JSON.stringify({
                state: {
                    deviceIDs: {
                        'algorand/mainnet': 'replaced-live',
                        'algorand/testnet': 'refused-developer',
                    },
                },
                version: 2,
            }),
        )

        await useDeviceStore.persist.rehydrate()

        expect(state().refusedSecretDeployments).toEqual(['developer'])
    })

    test('a new device id drops the old refusal and needs a new proof if there is a secret', async () => {
        const { useDeviceStore } = await import('../index')
        const state = () => useDeviceStore.getState()
        act(() => {
            state().resetState()
            state().setDeviceID('live', 'old')
            state().markDeviceSecretMade('live')
            state().markDeviceSecretRefused('live', 'old')
            useDeviceStore.setState({ secretRegistration: { live: 'due' } })
        })

        act(() => state().setDeviceID('live', 'old'))
        expect(state().secretRegistration).toEqual({ live: 'due' })
        expect(state().refusedSecretDeployments).toEqual(['live'])

        act(() => {
            state().setDeviceID('live', 'new')
            state().setDeviceID('developer', 'without-secret')
        })
        expect(state().secretRegistration).toEqual({ live: 'awaitingProof' })
        expect(state().refusedSecretDeployments).toEqual([])
    })

    test('a held secret becomes due only while it awaits a proof of this device', async () => {
        const { useDeviceStore } = await import('../index')
        const state = () => useDeviceStore.getState()
        act(() => {
            state().resetState()
            state().setDeviceID('live', 'id-1')
            state().markDeviceSecretHeld('live', 'id-1')
        })
        expect(state().secretRegistration).toEqual({})

        act(() => {
            state().markDeviceSecretMade('live')
            state().markDeviceSecretHeld('live', 'id-0')
            state().markDeviceSecretHeld('developer', 'id-1')
        })
        expect(state().secretRegistration).toEqual({ live: 'awaitingProof' })

        act(() => state().markDeviceSecretHeld('live', 'id-1'))
        expect(state().secretRegistration).toEqual({ live: 'due' })
    })

    test('forgets single hardware proofs of the current device only', async () => {
        const { hardwareProofDateOf, useDeviceStore, verifiedHardwareKeysOf } =
            await import('../index')
        const state = () => useDeviceStore.getState()
        const keys = () => verifiedHardwareKeysOf(state(), 'live')
        const dateOfB = (deployment: 'live' | 'developer' = 'live') =>
            hardwareProofDateOf(state(), deployment, {
                chain: 'two',
                address: 'B',
            })
        act(() => {
            state().resetState()
            state().setDeviceID('live', 'id-1')
        })
        expect(keys()).toEqual([])
        act(() =>
            useDeviceStore.setState({
                hardwareProofs: {
                    'algorand/mainnet': {
                        deviceId: 'id-1',
                        provenAt: { 'one:A': 1, 'two:B': 2 },
                    },
                },
            }),
        )
        expect(verifiedHardwareKeysOf(state(), 'developer')).toEqual([])
        expect(dateOfB()).toBe(2)
        expect(dateOfB('developer')).toBeNull()

        act(() => state().forgetHardwareProofs('live', 'id-0', ['one:A']))
        expect(keys()).toEqual([
            { chain: 'one', address: 'A' },
            { chain: 'two', address: 'B' },
        ])

        act(() => state().forgetHardwareProofs('live', 'id-1', ['one:A']))
        expect(keys()).toEqual([{ chain: 'two', address: 'B' }])

        act(() => state().setDeviceID('live', 'id-2'))
        expect(keys()).toEqual([])
        expect(dateOfB()).toBeNull()
    })

    test('registers a resetState and clearStorage callback with the store registry', async () => {
        await import('../index')
        const registration = registerStoreMock.mock.calls.at(-1)?.[0]
        expect(registration?.name).toBe('device-store')

        const { useDeviceStore } = await import('../index')
        act(() => {
            useDeviceStore.getState().setDeviceID('live', 'id')
            useDeviceStore.getState().setPushToken('tok')
        })

        act(() => registration.resetState())
        expect(useDeviceStore.getState().deviceIDs.size).toBe(0)
        expect(useDeviceStore.getState().pushToken).toBeNull()

        expect(() => registration.clearStorage()).not.toThrow()
    })

    test('hydrates a v1 mainnet device id under the Algorand mainnet key', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useDeviceStore, deviceIdForDeployment } =
            await import('../index')
        getProvider().keyValueStorage.setItem(
            'device-store',
            JSON.stringify({
                state: {
                    deviceIDs: { mainnet: 'device-main', testnet: null },
                    pushToken: 'tok',
                    deviceIdOrigins: { mainnet: 'migrated' },
                },
                version: 1,
            }),
        )

        await useDeviceStore.persist.rehydrate()

        const state = useDeviceStore.getState()
        expect(state.deviceIDs).toEqual(
            new Map([
                ['algorand/mainnet', 'device-main'],
                ['algorand/testnet', null],
            ]),
        )
        expect(deviceIdForDeployment(state, 'live')).toBe('device-main')
        expect(state.deviceIdOrigins).toEqual({
            'algorand/mainnet': 'migrated',
        })
        expect(state.pushToken).toBe('tok')
        const rewritten = JSON.parse(
            getProvider().keyValueStorage.getItem('device-store') as string,
        )
        expect(rewritten.version).toBe(2)
        expect(rewritten.state.deviceIDs).toEqual({
            'algorand/mainnet': 'device-main',
            'algorand/testnet': null,
        })
    })
})

describe('device/store - migrateDeviceState', () => {
    test('re-keys v1 ids and origins by scope key, values unchanged', async () => {
        const { migrateDeviceState } = await import('../store')

        const migrated = migrateDeviceState(
            {
                deviceIDs: { mainnet: 'device-main', testnet: 'device-test' },
                pushToken: 'tok',
                deviceIdOrigins: { mainnet: 'migrated', testnet: 'recreated' },
            },
            1,
        )

        expect(migrated).toEqual({
            deviceIDs: {
                'algorand/mainnet': 'device-main',
                'algorand/testnet': 'device-test',
            },
            pushToken: 'tok',
            deviceIdOrigins: {
                'algorand/mainnet': 'migrated',
                'algorand/testnet': 'recreated',
            },
        })
    })

    test('migrates a v1 state persisted before origins were tracked', async () => {
        const { migrateDeviceState } = await import('../store')

        const migrated = migrateDeviceState(
            { deviceIDs: { mainnet: 'device-main' }, pushToken: null },
            1,
        )

        expect(migrated.deviceIDs).toEqual({
            'algorand/mainnet': 'device-main',
        })
        expect(migrated.deviceIdOrigins).toEqual({})
    })

    test('leaves v2 state untouched', async () => {
        const { migrateDeviceState } = await import('../store')
        const state = {
            deviceIDs: { 'algorand/mainnet': 'device-main' },
            pushToken: null,
            deviceIdOrigins: {},
        }

        expect(migrateDeviceState(state, 2)).toEqual(state)
    })
})
