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

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// Ordered log of the passes, so the assertions below are about *sequence*, not
// just "was it called". `keystore.ready` now already sits behind
// `provider.migrations.ready` (see singletonMigrationsWiring.spec.ts), so this
// function no longer sequences a migration itself — it only has to reconcile
// after hydration and run the quantum repair.
const calls: string[] = []

const mocks = vi.hoisted(() => ({
    runMaterialRepair: vi.fn(),
    readPersistedKeys: vi.fn(),
    runPasskeyCredentialSplit: vi.fn(),
    maintainKeystoreSnapshot: vi.fn(),
    hasSealedMaterial: vi.fn(),
    isOnlyDeviceSecretSealed: vi.fn(() => false),
    readMasterKeyStatus: vi.fn(),
    discardUnreadableMasterKey: vi.fn(),
    isReplacementKeystore: vi.fn(() => false),
    recoverMasterKeyFromSpare: vi.fn(),
    openReplacementKeystore: vi.fn(),
    createEngine: vi.fn(() => ({ ready: Promise.resolve() })),
}))

vi.mock('react-native-quick-crypto', () => ({ subtle: {} }))

vi.mock('@algorandfoundation/react-native-keystore', async () => ({
    ...(await import('../keystore/migrations/__fixtures__/storageFiles'))
        .storageFiles,
    METADATA_PREFIX: 'k/',
    nameInGeneration: (name: string) => name,
    WithKeyStore: () => ({ key: { store: {} } }),
    createReactNativeKeyStore: mocks.createEngine,
    decode: vi.fn(),
    storage: { getAllKeys: () => [], getString: vi.fn() },
}))

vi.mock('../keystore/maintenance', () => ({
    runMaterialRepair: mocks.runMaterialRepair,
    readPersistedKeys: mocks.readPersistedKeys,
    runPasskeyCredentialSplit: mocks.runPasskeyCredentialSplit,
    hasSealedMaterial: mocks.hasSealedMaterial,
    isOnlyDeviceSecretSealed: mocks.isOnlyDeviceSecretSealed,
    readMasterKeyStatus: mocks.readMasterKeyStatus,
    discardUnreadableMasterKey: mocks.discardUnreadableMasterKey,
    isReplacementKeystore: mocks.isReplacementKeystore,
    recoverMasterKeyFromSpare: mocks.recoverMasterKeyFromSpare,
    openReplacementKeystore: mocks.openReplacementKeystore,
}))

vi.mock('../keystore/migrations/keystoreSnapshot', async importOriginal => ({
    ...(await importOriginal<
        typeof import('../keystore/migrations/keystoreSnapshot')
    >()),
    maintainKeystoreSnapshot: mocks.maintainKeystoreSnapshot,
}))

vi.mock('@tanstack/store', () => ({
    Store: class {
        state: { keys: unknown[]; status: string }
        constructor(initial: { keys: unknown[]; status: string }) {
            this.state = { ...initial }
        }
        setState(
            updater: (prev: { keys: unknown[]; status: string }) => {
                keys: unknown[]
                status: string
            },
        ) {
            this.state = updater(this.state)
        }
    },
}))

vi.mock('before-after-hook', () => ({
    default: {
        Collection: class {
            before() {}
        },
    },
}))

import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    KeystoreMasterKeyError,
    canOpenReplacementKeystore,
    getProvider,
    runKeystoreMaintenance,
    startReplacementKeystore,
} from '../singleton'

const NO_REPAIR = { repaired: 0, failed: 0 }

const deps = { deriveKeygenSeed: (entropy: Uint8Array) => entropy }

describe('runKeystoreMaintenance', () => {
    beforeEach(() => {
        calls.length = 0
        mocks.runMaterialRepair.mockReset()
        mocks.readPersistedKeys.mockReset()
        mocks.runPasskeyCredentialSplit.mockReset()
        mocks.maintainKeystoreSnapshot.mockReset()
        mocks.hasSealedMaterial.mockReset().mockReturnValue(false)
        mocks.readMasterKeyStatus.mockReset()

        mocks.runMaterialRepair.mockImplementation(async () => {
            calls.push('repair')
            return NO_REPAIR
        })
        // `reconcileKeystore` is internal; this is how it announces itself.
        mocks.readPersistedKeys.mockImplementation(() => {
            calls.push('reconcile')
            return { keys: [{ id: 'k1' }], failedIds: [] }
        })
        mocks.runPasskeyCredentialSplit.mockImplementation(async () => {
            calls.push('split')
            return { split: [], normalized: [], failed: [] }
        })
    })

    test('reconciles once after ready, then runs the quantum repair', async () => {
        const result = await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'repair'])
        expect(result).toEqual({
            repair: NO_REPAIR,
            passkeySplit: { split: [], normalized: [], failed: [] },
            failedDecodeIds: [],
        })
    })

    test('reports a healthy launch to the snapshot retention when nothing failed to decode', async () => {
        await runKeystoreMaintenance(deps)

        expect(mocks.maintainKeystoreSnapshot).toHaveBeenCalledExactlyOnceWith({
            isHealthy: true,
        })
    })

    test('reports an unhealthy launch to the snapshot retention when the first reconcile finds undecodable records', async () => {
        mocks.readPersistedKeys.mockImplementationOnce(() => {
            calls.push('reconcile')
            return { keys: [{ id: 'k1' }], failedIds: ['k/bad'] }
        })

        await runKeystoreMaintenance(deps)

        expect(mocks.maintainKeystoreSnapshot).toHaveBeenCalledExactlyOnceWith({
            isHealthy: false,
        })
    })

    // A record the reconcile could not decode is invisible in the reactive
    // store but guaranteed to fail the engine's strict hydration on the next
    // launch — the caller needs the ids to report it while the app still boots.
    test('surfaces undecodable record ids from every reconcile pass, deduplicated', async () => {
        mocks.readPersistedKeys
            .mockImplementationOnce(() => {
                calls.push('reconcile')
                return { keys: [{ id: 'k1' }], failedIds: ['k/bad'] }
            })
            .mockImplementationOnce(() => {
                calls.push('reconcile')
                return { keys: [{ id: 'k1' }], failedIds: ['k/bad', 'k/worse'] }
            })
        mocks.runMaterialRepair.mockImplementation(async () => {
            calls.push('repair')
            return { repaired: 1, failed: 0 }
        })

        const result = await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'repair', 'reconcile'])
        expect(result.failedDecodeIds).toEqual(['k/bad', 'k/worse'])
    })

    // A quantum account minted before custody moved into the keystore has a
    // child with no sealed material, and repairing it must reach the store.
    test('reconciles again when the repair reports work done', async () => {
        mocks.runMaterialRepair.mockImplementation(async () => {
            calls.push('repair')
            return { repaired: 1, failed: 0 }
        })

        const result = await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'repair', 'reconcile'])
        expect(result.repair.repaired).toBe(1)
    })

    // Left-behind work still has to reach the store, and still has to be
    // visible to the caller.
    test('reconciles again when the repair reports a failure', async () => {
        mocks.runMaterialRepair.mockImplementation(async () => {
            calls.push('repair')
            return { repaired: 0, failed: 1 }
        })

        const result = await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'repair', 'reconcile'])
        expect(result.repair.failed).toBe(1)
    })

    // An unreadable master key still on disk must not boot into an empty
    // wallet — that is what prompts a destructive re-onboard. The caller
    // (`useAppBootstrap`) turns this into a failed bootstrap.
    test('propagates a throw from the repair pass, without reconciling again', async () => {
        mocks.runMaterialRepair.mockImplementation(async () => {
            calls.push('repair')
            throw new Error('master key unreadable')
        })

        await expect(runKeystoreMaintenance(deps)).rejects.toThrow(
            'master key unreadable',
        )
        expect(calls).toEqual(['reconcile', 'repair'])
    })

    test('does not split passkey credentials off Android', async () => {
        await runKeystoreMaintenance(deps)

        expect(mocks.runPasskeyCredentialSplit).not.toHaveBeenCalled()
    })

    // A split writes k/ records the reactive store has not seen yet.
    test('splits passkey credentials on Android and reconciles when something moved', async () => {
        vi.spyOn(
            getProvider().deviceInfo,
            'getDevicePlatform',
        ).mockReturnValueOnce('android')
        mocks.runPasskeyCredentialSplit.mockImplementation(async () => {
            calls.push('split')
            return { split: ['cred-1'], normalized: [], failed: [] }
        })

        const result = await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'split', 'repair', 'reconcile'])
        expect(result.passkeySplit.split).toEqual(['cred-1'])
    })

    test('does not reconcile again when the Android split moved nothing', async () => {
        vi.spyOn(
            getProvider().deviceInfo,
            'getDevicePlatform',
        ).mockReturnValueOnce('android')

        await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'split', 'repair'])
    })

    // The split must never block startup; the rest of maintenance still runs.
    test('keeps maintenance going when the Android split throws', async () => {
        vi.spyOn(
            getProvider().deviceInfo,
            'getDevicePlatform',
        ).mockReturnValueOnce('android')
        mocks.runPasskeyCredentialSplit.mockImplementation(async () => {
            calls.push('split')
            throw new Error('split failed')
        })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

        const result = await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'split', 'repair'])
        expect(result.passkeySplit).toEqual({
            split: [],
            normalized: [],
            failed: [],
        })
        warn.mockRestore()
    })
})

describe('runKeystoreMaintenance master-key check', () => {
    const events: MigrationOutcomeEvent[] = []

    beforeEach(() => {
        calls.length = 0
        events.length = 0
        // The singleton's own launch buffers revision events before any sink binds.
        setMigrationOutcomeSink(() => {})
        setMigrationOutcomeSink(event => events.push(event))
        mocks.runMaterialRepair.mockReset().mockImplementation(async () => {
            calls.push('repair')
            return NO_REPAIR
        })
        mocks.readPersistedKeys.mockReset().mockImplementation(() => {
            calls.push('reconcile')
            return { keys: [{ id: 'k1' }], failedIds: [] }
        })
        mocks.runPasskeyCredentialSplit
            .mockReset()
            .mockResolvedValue({ split: [], normalized: [], failed: [] })
        mocks.maintainKeystoreSnapshot.mockReset()
        mocks.hasSealedMaterial.mockReset().mockReturnValue(true)
        mocks.readMasterKeyStatus.mockReset().mockResolvedValue({
            result: { status: 'read', value: true },
            copyFaults: [],
        })
        mocks.discardUnreadableMasterKey.mockReset().mockResolvedValue(false)
        mocks.isReplacementKeystore.mockReset().mockReturnValue(false)
        mocks.recoverMasterKeyFromSpare.mockReset().mockResolvedValue('absent')
        mocks.openReplacementKeystore.mockReset().mockReturnValue(true)
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    const expectNothingRan = () => {
        expect(calls).toEqual([])
        expect(mocks.maintainKeystoreSnapshot).not.toHaveBeenCalled()
    }

    test('does not read the master key when no sealed material exists', async () => {
        mocks.hasSealedMaterial.mockReturnValue(false)

        await runKeystoreMaintenance(deps)

        expect(mocks.readMasterKeyStatus).not.toHaveBeenCalled()
        expect(events).toEqual([])
    })

    test('reports a delete and carries on when an unreadable key sealed nothing', async () => {
        mocks.hasSealedMaterial.mockReturnValue(false)
        mocks.discardUnreadableMasterKey.mockResolvedValue(true)

        await expect(runKeystoreMaintenance(deps)).resolves.toBeDefined()

        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/master-key',
                operation: 'delete',
                outcome: 'applied',
            },
        ])
    })

    test('reports a failed delete and still boots when the unreadable key cannot be removed', async () => {
        mocks.hasSealedMaterial.mockReturnValue(false)
        mocks.discardUnreadableMasterKey.mockRejectedValue(
            new Error('raw keychain message'),
        )

        await expect(runKeystoreMaintenance(deps)).resolves.toBeDefined()

        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/master-key',
                operation: 'delete',
                outcome: 'failed',
                reason: 'threw',
            },
        ])
    })

    test('reports nothing when there is no unreadable key to delete', async () => {
        mocks.hasSealedMaterial.mockReturnValue(false)

        await runKeystoreMaintenance(deps)

        expect(mocks.discardUnreadableMasterKey).toHaveBeenCalledTimes(1)
        expect(events).toEqual([])
    })

    test('never discards the key while sealed material exists', async () => {
        await runKeystoreMaintenance(deps)

        expect(mocks.discardUnreadableMasterKey).not.toHaveBeenCalled()
    })

    test('carries on without an event when the master key reads', async () => {
        await runKeystoreMaintenance(deps)

        expect(calls).toEqual(['reconcile', 'repair'])
        expect(events).toEqual([])
    })

    test('fails the boot and reports it when the master key is missing', async () => {
        mocks.readMasterKeyStatus.mockResolvedValue({
            result: { status: 'absent' },
            copyFaults: ['missing'],
        })

        const failure = await runKeystoreMaintenance(deps).catch(error => error)

        expect(failure).toBeInstanceOf(KeystoreMasterKeyError)
        expect(failure.reason).toBe('missing')
        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/master-key',
                operation: 'run',
                outcome: 'deferred',
                reason: 'undecryptable',
            },
        ])
        expectNothingRan()
    })

    test('fails the boot with the read reason when the key is unavailable', async () => {
        mocks.readMasterKeyStatus.mockResolvedValue({
            result: { status: 'failed', reason: 'locked' },
            copyFaults: ['locked'],
        })

        const failure = await runKeystoreMaintenance(deps).catch(error => error)

        expect(failure).toBeInstanceOf(KeystoreMasterKeyError)
        expect(failure.reason).toBe('locked')
        expect(events).toEqual([expect.objectContaining({ reason: 'locked' })])
        expectNothingRan()
    })

    test('boots on the next call without rebuilding the engine once the key reads', async () => {
        mocks.readMasterKeyStatus.mockResolvedValueOnce({
            result: { status: 'failed', reason: 'locked' },
            copyFaults: ['locked'],
        })
        await expect(runKeystoreMaintenance(deps)).rejects.toBeInstanceOf(
            KeystoreMasterKeyError,
        )
        const enginesBuilt = mocks.createEngine.mock.calls.length

        await expect(runKeystoreMaintenance(deps)).resolves.toBeDefined()

        expect(mocks.createEngine).toHaveBeenCalledTimes(enginesBuilt)
    })

    describe('spare key', () => {
        const keyIs = (fault: 'missing' | 'locked' | 'undecryptable') =>
            mocks.readMasterKeyStatus.mockResolvedValue({
                result:
                    fault === 'missing'
                        ? { status: 'absent' }
                        : { status: 'failed', reason: fault },
                copyFaults: [fault],
            })
        const fail = () => runKeystoreMaintenance(deps).catch(error => error)

        test.each(['restored', 'restored-some'])(
            'carries on and reports a restore when it is %s',
            async outcome => {
                keyIs('missing')
                mocks.recoverMasterKeyFromSpare.mockResolvedValue(outcome)

                await runKeystoreMaintenance(deps)

                expect(calls).toEqual(['reconcile', 'repair'])
                expect(events).toEqual([
                    expect.objectContaining({
                        operation: 'restore',
                        outcome: 'applied',
                    }),
                ])
            },
        )

        test('is left alone while the key may still come back', async () => {
            keyIs('locked')

            const failure = await fail()

            expect(mocks.recoverMasterKeyFromSpare).not.toHaveBeenCalled()
            expect(canOpenReplacementKeystore(failure)).toBe(false)
        })

        test('is not used for a second store, whose key it never was', async () => {
            keyIs('missing')
            mocks.isReplacementKeystore.mockReturnValue(true)

            const failure = await fail()

            expect(mocks.recoverMasterKeyFromSpare).not.toHaveBeenCalled()
            expect(failure.message).toContain('(replacement store)')
        })

        test('tells a whole lost Keychain from a spare that never existed', async () => {
            keyIs('missing')
            expect((await fail()).spareKey).toBe('absent')

            vi.mocked(
                getProvider().passkeyAutofill.getMainKeyId,
            ).mockResolvedValueOnce('main-key')

            const failure = await fail()
            expect(failure.spareKey).toBe('lost')
            expect(failure.message).toContain('(spare: lost)')
        })
    })

    describe('second store', () => {
        const platform = (os: 'ios' | 'android') =>
            vi
                .spyOn(getProvider().deviceInfo, 'getDevicePlatform')
                .mockReturnValue(os)

        afterEach(() => {
            vi.restoreAllMocks()
        })

        test.each([
            ['ios', 'missing', 'lost', true],
            ['ios', 'missing', 'opens-none', true],
            ['ios', 'missing', 'unreadable', false],
            ['ios', 'missing', 'not-stored', false],
            ['ios', 'undecryptable', 'absent', false],
            ['android', 'missing', 'absent', false],
        ] as const)(
            'on %s with the key %s and the spare %s is offered: %s',
            (os, reason, spare, isOffered) => {
                platform(os)

                expect(
                    canOpenReplacementKeystore(
                        new KeystoreMasterKeyError(reason, [reason], spare),
                    ),
                ).toBe(isOffered)
            },
        )

        test('opens only after the caller has prepared for it', async () => {
            mocks.readMasterKeyStatus.mockResolvedValue({
                result: { status: 'absent' },
                copyFaults: ['missing'],
            })

            expect(await startReplacementKeystore(() => false)).toBe('failed')
            expect(mocks.openReplacementKeystore).not.toHaveBeenCalled()
            expect(await startReplacementKeystore(() => true)).toBe('opened')
        })

        test('is not opened when the key reads again', async () => {
            const beforeSwitch = vi.fn(() => true)

            expect(await startReplacementKeystore(beforeSwitch)).toBe(
                'key-readable',
            )
            expect(beforeSwitch).not.toHaveBeenCalled()
            expect(mocks.openReplacementKeystore).not.toHaveBeenCalled()
        })

        test('is not opened when the key cannot be read right now', async () => {
            mocks.readMasterKeyStatus.mockResolvedValue({
                result: { status: 'failed', reason: 'locked' },
                copyFaults: ['locked'],
            })

            expect(await startReplacementKeystore(() => true)).toBe('failed')
            expect(mocks.openReplacementKeystore).not.toHaveBeenCalled()
        })
    })
})
