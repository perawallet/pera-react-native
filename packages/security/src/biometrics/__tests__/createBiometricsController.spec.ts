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

import { describe, test, expect, beforeEach, vi } from 'vitest'
import { createHash } from 'crypto'
import type { BiometricsService } from '@perawallet/wallet-extension-platform'
import { bytesToHex, type Nullable } from '@perawallet/wallet-core-shared'
import { MemoryMonotonicClockService } from '@test-utils/monotonic-clock'

import {
    createBiometricsController,
    type BiometricSecrets,
    type BiometricsController,
    type BiometricUnlockOutcome,
} from '../createBiometricsController'
import {
    BIOMETRIC_BLOB_KEY_ID,
    BIOMETRIC_TOKEN_HASH_METADATA_KEY,
    LEGACY_BIOMETRIC_BLOB_KEY_ID,
    MAX_BIOMETRIC_UNWRAP_FAILURES,
} from '../../constants'
import {
    readLockoutClocks,
    type LockoutClocks,
    type LockoutDeadline,
} from '../../lockout'
import { useSecurityStore } from '../../store'

const sha256Hex = (bytes: Uint8Array): string =>
    bytesToHex(new Uint8Array(createHash('sha256').update(bytes).digest()))

const PROMPT = { title: 'Unlock', cancelLabel: 'Cancel' }

type StoredSecret = {
    bytes: Uint8Array
    metadata?: Record<string, unknown>
}

const createFakeSecrets = () => {
    const records = new Map<string, StoredSecret>()
    return {
        records,
        commitSecret: vi.fn(
            async ({
                id,
                bytes,
                metadata,
            }: {
                id: string
                bytes: Uint8Array
                metadata?: Record<string, unknown>
            }) => {
                records.set(id, { bytes: new Uint8Array(bytes), metadata })
            },
        ),
        withSecret: vi.fn(
            async (id: string, handler: (bytes: Uint8Array) => unknown) => {
                const record = records.get(id)
                if (!record) return null
                const bytes = new Uint8Array(record.bytes)
                try {
                    return await handler(bytes)
                } finally {
                    bytes.fill(0)
                }
            },
        ),
        hasSecret: vi.fn((id: string) => records.has(id)),
        removeSecret: vi.fn(async (id: string) => {
            records.delete(id)
        }),
        getSecretMetadata: vi.fn(
            (id: string) => records.get(id)?.metadata ?? null,
        ),
    }
}

// What a device with a strong (class-3) biometric reports, still matching the
// set bound at opt-in; tests covering unavailable / weak / revoked /
// re-enrolled devices override these.
const createFakeBiometrics = () => ({
    checkBiometricsAvailable: vi.fn().mockResolvedValue(true),
    getAvailability: vi.fn().mockResolvedValue('available'),
    getSecurityLevel: vi.fn().mockResolvedValue('strong'),
    getSupportedBiometricType: vi.fn(),
    checkEnrollmentBinding: vi.fn().mockResolvedValue('valid'),
    // What an upgrade from a build that never armed a binding reads.
    checkLegacyEnrollmentBinding: vi.fn().mockResolvedValue('absent'),
    clearEnrollmentBinding: vi.fn().mockResolvedValue(undefined),
    armBiometricBinding: vi.fn().mockResolvedValue(null),
    unwrapBiometricToken: vi
        .fn()
        .mockResolvedValue({ success: false, reason: 'unavailable' }),
    beginBiometricUnwrap: vi.fn(),
})

type CeremonyResult = { success: true } | { success: false; reason: string }
type ReleaseResult =
    | { success: true; token: Uint8Array }
    | { success: false; reason: string }

const pending = <T>() => {
    let release: (value: T) => void = () => undefined
    let fail: (error: Error) => void = () => undefined
    const promise = new Promise<T>((resolve, reject) => {
        release = resolve
        fail = reject
    })
    return { promise, release, fail }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

let secrets: ReturnType<typeof createFakeSecrets>
let biometrics: ReturnType<typeof createFakeBiometrics>
let keystoreReady: ReturnType<typeof vi.fn<() => Promise<unknown>>>
let readRecordLockout: ReturnType<
    typeof vi.fn<() => Promise<Nullable<LockoutDeadline>>>
>
let clocks: () => LockoutClocks
let controller: BiometricsController

/**
 * Stands in for the native session: `authenticated` settles with `ceremony`,
 * and `finish` releases `released`. A cancel settles a still-pending ceremony
 * as the OS dismissal it is.
 */
const unlockSession = (
    ceremony: CeremonyResult | Promise<CeremonyResult>,
    released: ReleaseResult = { success: false, reason: 'unknown' },
) => {
    let dismiss: (result: CeremonyResult) => void = () => undefined
    const session = {
        authenticated: Promise.race([
            Promise.resolve(ceremony),
            new Promise<CeremonyResult>(resolve => {
                dismiss = resolve
            }),
        ]),
        finish: vi.fn().mockResolvedValue(released),
        cancel: vi.fn(async () => {
            dismiss({ success: false, reason: 'system-cancel' })
        }),
    }
    biometrics.beginBiometricUnwrap.mockReturnValue(session)
    return session
}

// A framed v2 blob, as `encodeBiometricBlob` writes it.
const framed = (blob: string) =>
    Uint8Array.from([2, ...new TextEncoder().encode(blob)])

const storeBlob = (tokenHash = 'deadbeef', bytes = framed('ct')) => {
    secrets.records.set(BIOMETRIC_BLOB_KEY_ID, {
        bytes,
        metadata: { [BIOMETRIC_TOKEN_HASH_METADATA_KEY]: tokenHash },
    })
}

const storeLegacyBlob = () => {
    secrets.records.set(LEGACY_BIOMETRIC_BLOB_KEY_ID, { bytes: framed('old') })
}

const hasBlob = () => secrets.records.has(BIOMETRIC_BLOB_KEY_ID)

const security = () => useSecurityStore.getState()

/** Arms a binding whose confirmation ceremony releases the matching token. */
const armable = () => {
    const token = new Uint8Array([7, 7, 7])
    // Hashed up front: the controller zeroes the released token once checked.
    const armed = { blob: 'ct', tokenHash: sha256Hex(token) }
    biometrics.armBiometricBinding.mockResolvedValue(armed)
    biometrics.unwrapBiometricToken.mockResolvedValue({ success: true, token })
    return armed
}

describe('createBiometricsController', () => {
    beforeEach(() => {
        useSecurityStore.getState().resetState()
        secrets = createFakeSecrets()
        biometrics = createFakeBiometrics()
        keystoreReady = vi.fn(async () => undefined)
        readRecordLockout = vi.fn(async () => null)
        clocks = readLockoutClocks
        controller = createBiometricsController({
            biometrics: () => biometrics as unknown as BiometricsService,
            keystoreReady,
            secrets: () => secrets as unknown as BiometricSecrets,
            securityState: security,
            readRecordLockout,
            readLockoutClocks: () => clocks(),
        })
        unlockSession({ success: false, reason: 'unavailable' })
    })

    test('reads nothing when it is built', () => {
        const unread = vi.fn(() => {
            throw new Error('read too early')
        })

        createBiometricsController({
            biometrics: unread,
            keystoreReady: unread,
            secrets: unread,
            securityState: unread,
            readRecordLockout: unread,
            readLockoutClocks: unread,
        })

        expect(unread).not.toHaveBeenCalled()
    })

    describe('reconcile', () => {
        test('waits for keystore hydration before reading the blob', async () => {
            // On the first launch after an update the metadata hydration sits
            // behind the keystore migrations, so it lands after the check starts.
            const hydration = pending<void>()
            keystoreReady.mockReturnValue(hydration.promise)

            const enabled = controller.checkBiometricsEnabled()
            storeBlob()
            hydration.release()

            expect(await enabled).toBe(true)
        })

        test('treats a rejected keystore hydration as nothing to read', async () => {
            keystoreReady.mockRejectedValue(new Error('migration'))

            await expect(controller.reconcile()).resolves.toBe(false)
            await expect(controller.readAvailability()).resolves.toBe(true)
            expect(secrets.removeSecret).not.toHaveBeenCalled()
        })

        test('reports enabled when biometric data exists', async () => {
            storeBlob()

            expect(await controller.checkBiometricsEnabled()).toBe(true)
            expect(security().isBiometricsEnabled).toBe(true)
        })

        test('reports disabled when there is no biometric data', async () => {
            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(secrets.hasSecret).toHaveBeenCalledWith(
                BIOMETRIC_BLOB_KEY_ID,
            )
        })

        test('clears isEnabled when the blob disappears underneath it', async () => {
            storeBlob()
            await controller.checkBiometricsEnabled()

            secrets.records.clear()
            await controller.checkBiometricsEnabled()

            expect(security().isBiometricsEnabled).toBe(false)
        })

        // `checkBiometricsAvailable` is false for a lockout, a busy sensor and
        // a pending security update as well as for "nothing enrolled", and a
        // lockout clears itself, so it must not cost the user the opt-in.
        test('keeps the blob when biometrics are merely unavailable', async () => {
            storeBlob()
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(secrets.removeSecret).not.toHaveBeenCalled()
            expect(hasBlob()).toBe(true)
            expect(security().isBiometricsEnabled).toBe(false)
        })

        test('re-arms the opt-in once availability returns', async () => {
            storeBlob()
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)
            await controller.checkBiometricsEnabled()

            biometrics.checkBiometricsAvailable.mockResolvedValue(true)

            expect(await controller.checkBiometricsEnabled()).toBe(true)
            expect(security().isBiometricsEnabled).toBe(true)
        })

        test('drops the blob when the remaining enrollment is only weak', async () => {
            storeBlob()
            biometrics.getSecurityLevel.mockResolvedValue('weak')

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(secrets.removeSecret).toHaveBeenCalledWith(
                BIOMETRIC_BLOB_KEY_ID,
            )
            expect(security().isBiometricsEnabled).toBe(false)
        })

        // Neither level is a revocation report. iOS reads 'secret' during a
        // biometry lockout, and 'none' is what the service returns when the
        // level could not be read at all.
        test.each(['secret', 'none'] as const)(
            'reports disabled but keeps the blob at level %s',
            async level => {
                storeBlob()
                biometrics.getSecurityLevel.mockResolvedValue(level)

                expect(await controller.checkBiometricsEnabled()).toBe(false)
                expect(security().isBiometricsEnabled).toBe(false)
                expect(secrets.removeSecret).not.toHaveBeenCalled()
                expect(hasBlob()).toBe(true)
            },
        )

        test('a downgrade to an unconfirmable level clears isEnabled', async () => {
            storeBlob()
            await controller.checkBiometricsEnabled()
            expect(security().isBiometricsEnabled).toBe(true)

            biometrics.getSecurityLevel.mockResolvedValue('secret')
            await controller.checkBiometricsEnabled()

            expect(security().isBiometricsEnabled).toBe(false)
        })

        // Remove-then-re-add of a fingerprint leaves every other signal
        // reporting a healthy strong enrollment, so the binding is all that
        // stands between an unapproved biometric and the wallet.
        test('drops the opt-in when the enrolled set changed', async () => {
            storeBlob()
            biometrics.checkEnrollmentBinding.mockResolvedValue('changed')

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(hasBlob()).toBe(false)
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(false)
            expect(security().biometricsDisabledReason).toBe(
                'enrollment-changed',
            )
        })

        test('drops with rebind-required when no key pair backs the blob', async () => {
            storeBlob()
            biometrics.checkEnrollmentBinding.mockResolvedValue('absent')

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(secrets.removeSecret).toHaveBeenCalledWith(
                BIOMETRIC_BLOB_KEY_ID,
            )
            expect(security().biometricsDisabledReason).toBe('rebind-required')
        })

        test('keeps the blob when the probe cannot answer', async () => {
            storeBlob()
            biometrics.checkEnrollmentBinding.mockResolvedValue('unavailable')

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(secrets.removeSecret).not.toHaveBeenCalled()
            expect(security().biometricsDisabledReason).toBeNull()
        })

        test.each([
            ['changed enrollment', 'changed', 'strong', 'enrollment-changed'],
            ['class-2 downgrade', 'valid', 'weak', 'weak-biometric'],
        ] as const)(
            'records %s as the reason it disabled biometrics',
            async (_label, binding, level, expected) => {
                storeBlob()
                biometrics.checkEnrollmentBinding.mockResolvedValue(binding)
                biometrics.getSecurityLevel.mockResolvedValue(level)

                await controller.checkBiometricsEnabled()

                expect(security().biometricsDisabledReason).toBe(expected)
            },
        )

        test.each(['none-enrolled', 'denied'] as const)(
            'explains a persistent %s state without destroying the opt-in',
            async availability => {
                storeBlob()
                biometrics.checkBiometricsAvailable.mockResolvedValue(false)
                biometrics.getAvailability.mockResolvedValue(availability)

                await controller.checkBiometricsEnabled()

                expect(security().biometricsDisabledReason).toBe(
                    'not-available',
                )
                expect(secrets.removeSecret).not.toHaveBeenCalled()
                expect(hasBlob()).toBe(true)
            },
        )

        // An Android fingerprint lockout lands here. It clears itself, so
        // sending the user to their device settings would be wrong.
        test.each(['unavailable', 'unknown'] as const)(
            'stays silent while biometrics are transiently %s',
            async availability => {
                storeBlob()
                biometrics.checkBiometricsAvailable.mockResolvedValue(false)
                biometrics.getAvailability.mockResolvedValue(availability)

                await controller.checkBiometricsEnabled()

                expect(security().biometricsDisabledReason).toBeNull()
                expect(hasBlob()).toBe(true)
            },
        )

        // The blob survives a `not-available` state, so the user can recover in
        // device settings without ever touching the app.
        test('drops the explanation once biometrics work again', async () => {
            storeBlob()
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)
            biometrics.getAvailability.mockResolvedValue('denied')
            await controller.checkBiometricsEnabled()
            expect(security().biometricsDisabledReason).toBe('not-available')

            biometrics.checkBiometricsAvailable.mockResolvedValue(true)
            biometrics.getAvailability.mockResolvedValue('available')
            await controller.checkBiometricsEnabled()

            expect(security().isBiometricsEnabled).toBe(true)
            expect(security().biometricsDisabledReason).toBeNull()
        })

        test('does not re-offer a persistent state the user declined', async () => {
            storeBlob()
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)
            biometrics.getAvailability.mockResolvedValue('none-enrolled')
            await controller.checkBiometricsEnabled()

            controller.acknowledgeBiometricsDisabled('not-available')
            await controller.checkBiometricsEnabled()

            expect(security().biometricsDisabledReason).toBeNull()
        })

        test('acknowledging with no reason keeps the one already declined', () => {
            security().setAcknowledgedBiometricsDisabledReason('not-available')

            controller.acknowledgeBiometricsDisabled(null)

            expect(security().acknowledgedBiometricsDisabledReason).toBe(
                'not-available',
            )
        })

        test('decides with the acknowledgement it started with', async () => {
            storeBlob()
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)
            biometrics.getAvailability.mockResolvedValue('none-enrolled')
            const hydration = pending<void>()
            keystoreReady.mockReturnValue(hydration.promise)

            const run = controller.reconcile()
            controller.acknowledgeBiometricsDisabled('not-available')
            hydration.release()
            await run

            expect(security().biometricsDisabledReason).toBe('not-available')
        })

        // A drop that destroys the opt-in is a new event, so an earlier decline
        // must not silence it.
        test('offers again when a later drop destroys the opt-in', async () => {
            storeBlob()
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)
            biometrics.getAvailability.mockResolvedValue('none-enrolled')
            await controller.checkBiometricsEnabled()
            controller.acknowledgeBiometricsDisabled('not-available')

            biometrics.checkBiometricsAvailable.mockResolvedValue(true)
            biometrics.getAvailability.mockResolvedValue('available')
            biometrics.checkEnrollmentBinding.mockResolvedValue('changed')
            await controller.checkBiometricsEnabled()

            expect(security().biometricsDisabledReason).toBe(
                'enrollment-changed',
            )
            expect(security().acknowledgedBiometricsDisabledReason).toBeNull()
        })

        test('shares one run and one availability read while in flight', async () => {
            storeBlob()

            const runs = await Promise.all([
                controller.reconcile(),
                controller.reconcile(),
                controller.readAvailability(),
            ])

            expect(runs).toEqual([true, true, true])
            expect(biometrics.checkEnrollmentBinding).toHaveBeenCalledTimes(1)
            expect(biometrics.checkBiometricsAvailable).toHaveBeenCalledTimes(1)
        })

        test('an explicit check runs afresh while a reconcile is in flight', async () => {
            storeBlob()
            const binding = pending<string>()
            biometrics.checkEnrollmentBinding.mockReturnValueOnce(
                binding.promise,
            )
            biometrics.checkEnrollmentBinding.mockResolvedValue('changed')

            const run = controller.reconcile()
            await flush()
            const enabled = await controller.checkBiometricsEnabled()
            binding.release('valid')
            await run

            expect(enabled).toBe(false)
            expect(biometrics.checkEnrollmentBinding).toHaveBeenCalledTimes(2)
        })

        test('hands a rejection to everyone waiting and runs afresh next time', async () => {
            storeBlob()
            biometrics.checkEnrollmentBinding.mockRejectedValueOnce(
                new Error('bridge'),
            )

            const first = controller.reconcile()
            const second = controller.reconcile()

            await expect(first).rejects.toThrow('bridge')
            await expect(second).rejects.toThrow('bridge')
            await expect(controller.reconcile()).resolves.toBe(true)
        })

        test.each([true, false])(
            'checkBiometricsAvailable reports %s from the service',
            async available => {
                biometrics.checkBiometricsAvailable.mockResolvedValue(available)

                expect(await controller.checkBiometricsAvailable()).toBe(
                    available,
                )
            },
        )
    })

    describe('legacy sweep', () => {
        test('sweeps a blob left under the legacy id and leaves a re-arm pending instead of an offer', async () => {
            storeLegacyBlob()

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(secrets.removeSecret).toHaveBeenCalledWith(
                LEGACY_BIOMETRIC_BLOB_KEY_ID,
            )
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(biometrics.checkEnrollmentBinding).not.toHaveBeenCalled()
            expect(security().biometricsDisabledReason).toBeNull()
            expect(security().isBiometricRearmPending).toBe(true)
        })

        test('drops the opt-in with an explanation when a biometric was enrolled since the old build armed its binding', async () => {
            storeLegacyBlob()
            biometrics.checkLegacyEnrollmentBinding.mockResolvedValue('changed')

            expect(await controller.checkBiometricsEnabled()).toBe(false)
            expect(security().biometricsDisabledReason).toBe(
                'enrollment-changed',
            )
            expect(security().isBiometricRearmPending).toBe(false)
            expect(secrets.removeSecret).toHaveBeenCalledWith(
                LEGACY_BIOMETRIC_BLOB_KEY_ID,
            )
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()

            await controller.completePendingBiometricRearm()
            expect(biometrics.armBiometricBinding).not.toHaveBeenCalled()
        })

        test('persists the explanation before destroying anything on a changed reading', async () => {
            storeLegacyBlob()
            biometrics.checkLegacyEnrollmentBinding.mockResolvedValue('changed')
            const reasonAtRemoval: unknown[] = []
            secrets.removeSecret.mockImplementation(async id => {
                reasonAtRemoval.push(security().biometricsDisabledReason)
                secrets.records.delete(id)
            })

            await controller.checkBiometricsEnabled()

            expect(reasonAtRemoval[0]).toBe('enrollment-changed')
        })

        test.each(['valid', 'absent', 'unavailable'] as const)(
            'keeps the silent re-arm when the old evidence reads %j',
            async reading => {
                storeLegacyBlob()
                biometrics.checkLegacyEnrollmentBinding.mockResolvedValue(
                    reading,
                )

                await controller.checkBiometricsEnabled()

                expect(security().biometricsDisabledReason).toBeNull()
                expect(security().isBiometricRearmPending).toBe(true)
                expect(secrets.removeSecret).toHaveBeenCalledWith(
                    LEGACY_BIOMETRIC_BLOB_KEY_ID,
                )
            },
        )

        test('keeps the silent re-arm when the old evidence cannot be read', async () => {
            storeLegacyBlob()
            biometrics.checkLegacyEnrollmentBinding.mockRejectedValue(
                new Error('bridge'),
            )

            await controller.checkBiometricsEnabled()

            expect(security().biometricsDisabledReason).toBeNull()
            expect(security().isBiometricRearmPending).toBe(true)
        })

        test('reads the old evidence before the sweep touches the blob or the binding', async () => {
            storeLegacyBlob()
            let pendingAtRead: Nullable<boolean> = null
            biometrics.checkLegacyEnrollmentBinding.mockImplementation(
                async () => {
                    pendingAtRead = security().isBiometricRearmPending
                    return 'absent'
                },
            )

            await controller.checkBiometricsEnabled()

            const [readOrder] =
                biometrics.checkLegacyEnrollmentBinding.mock.invocationCallOrder
            expect(readOrder).toBeLessThan(
                secrets.removeSecret.mock.invocationCallOrder[0],
            )
            expect(readOrder).toBeLessThan(
                biometrics.clearEnrollmentBinding.mock.invocationCallOrder[0],
            )
            expect(pendingAtRead).toBe(false)
        })

        test('flags the re-arm before removing the legacy blob', async () => {
            storeLegacyBlob()
            const pendingAtRemoval: boolean[] = []
            secrets.removeSecret.mockImplementation(async id => {
                pendingAtRemoval.push(security().isBiometricRearmPending)
                secrets.records.delete(id)
            })

            await controller.checkBiometricsEnabled()

            expect(pendingAtRemoval).toEqual([true])
        })

        test('a check that lands mid-sweep waits for it instead of starting another', async () => {
            storeLegacyBlob()
            const clear = pending<void>()
            biometrics.clearEnrollmentBinding.mockReturnValueOnce(clear.promise)
            const settled = vi.fn()

            const sweep = controller.checkBiometricsEnabled()
            await flush()
            const check = controller.checkBiometricsEnabled().then(settled)
            await flush()

            expect(settled).not.toHaveBeenCalled()
            clear.release()
            await Promise.all([sweep, check])
            expect(
                biometrics.checkLegacyEnrollmentBinding,
            ).toHaveBeenCalledTimes(1)
        })

        test('does not prompt for an unlock that lands mid-sweep', async () => {
            storeLegacyBlob()
            storeBlob()
            const clear = pending<void>()
            biometrics.clearEnrollmentBinding.mockReturnValueOnce(clear.promise)

            const sweep = controller.reconcile()
            await flush()
            const unlock = controller.unlockWithBiometrics(PROMPT)
            await flush()

            expect(biometrics.beginBiometricUnwrap).not.toHaveBeenCalled()
            clear.release()
            await sweep
            expect(await unlock).toEqual({
                kind: 'failed',
                reason: 'unavailable',
            })
        })
    })

    describe('enableBiometrics', () => {
        test('arms, confirms by unwrapping, then stores the blob with its hash', async () => {
            const { tokenHash } = armable()

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: true,
            })
            expect(secrets.commitSecret).toHaveBeenCalledWith({
                id: BIOMETRIC_BLOB_KEY_ID,
                bytes: expect.any(Uint8Array),
                metadata: { biometricTokenHash: tokenHash },
            })
            expect(security().isBiometricsEnabled).toBe(true)
        })

        test('forwards the prompt to the biometrics service', async () => {
            armable()

            await controller.enableBiometrics(PROMPT)

            expect(biometrics.unwrapBiometricToken).toHaveBeenCalledWith(
                'ct',
                PROMPT,
            )
        })

        test('frames the stored blob with the current version byte', async () => {
            armable()

            await controller.enableBiometrics(PROMPT)

            expect(secrets.records.get(BIOMETRIC_BLOB_KEY_ID)?.bytes).toEqual(
                framed('ct'),
            )
        })

        test('zeroes the token the confirmation releases', async () => {
            armable()
            const token = new Uint8Array([7, 7, 7])
            biometrics.unwrapBiometricToken.mockResolvedValue({
                success: true,
                token,
            })

            await controller.enableBiometrics(PROMPT)

            expect(token).toEqual(new Uint8Array(3))
        })

        test('clears the binding when the released token does not match the armed one', async () => {
            armable()
            const token = new Uint8Array([9, 9, 9])
            biometrics.unwrapBiometricToken.mockResolvedValue({
                success: true,
                token,
            })

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'error',
            })
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(secrets.commitSecret).not.toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(false)
            expect(token).toEqual(new Uint8Array(3))
        })

        test('succeeds with no PIN record at all', async () => {
            armable()

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: true,
            })
            expect(secrets.withSecret).not.toHaveBeenCalled()
        })

        test('returns error on an unexpected failure', async () => {
            biometrics.armBiometricBinding.mockRejectedValue(
                new Error('Arming error'),
            )

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'error',
            })
        })

        test('returns unavailable when biometrics are not available', async () => {
            biometrics.checkBiometricsAvailable.mockResolvedValue(false)

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'unavailable',
            })
            expect(biometrics.armBiometricBinding).not.toHaveBeenCalled()
        })

        test('returns weak-biometric and does not prompt when only a weak biometric is enrolled', async () => {
            biometrics.getSecurityLevel.mockResolvedValue('weak')

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'weak-biometric',
            })
            expect(biometrics.armBiometricBinding).not.toHaveBeenCalled()
            expect(secrets.commitSecret).not.toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(false)
        })

        // The toggle reads OFF for a weak enrollment, so an explicit enable is
        // the one user-driven moment that can clear the stranded blob.
        test('clears a blob it refuses to bind for a weak enrollment', async () => {
            storeBlob()
            biometrics.getSecurityLevel.mockResolvedValue('weak')

            await controller.enableBiometrics(PROMPT)

            expect(secrets.removeSecret).toHaveBeenCalledWith(
                BIOMETRIC_BLOB_KEY_ID,
            )
            expect(hasBlob()).toBe(false)
        })

        // Clearing the reason here would dismiss the prompt that triggered the
        // enable, leaving nothing to retry against.
        test('keeps the offer open when an enable is refused for a weak enrollment', async () => {
            storeBlob()
            biometrics.getSecurityLevel.mockResolvedValue('weak')
            await controller.checkBiometricsEnabled()

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'weak-biometric',
            })
            expect(security().biometricsDisabledReason).toBe('weak-biometric')
        })

        test('preserves the opt-in for an unconfirmed level (iOS Face ID lockout)', async () => {
            storeBlob()
            biometrics.getSecurityLevel.mockResolvedValue('secret')

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'unconfirmed',
            })
            expect(secrets.removeSecret).not.toHaveBeenCalled()
            expect(hasBlob()).toBe(true)
        })

        test('clears the reason once biometrics are enabled again', async () => {
            storeBlob()
            biometrics.checkEnrollmentBinding.mockResolvedValue('changed')
            await controller.checkBiometricsEnabled()
            expect(security().biometricsDisabledReason).toBe(
                'enrollment-changed',
            )

            armable()
            await controller.enableBiometrics(PROMPT)

            expect(security().biometricsDisabledReason).toBeNull()
        })

        test('a fresh key starts with a clean decrypt-failure count', async () => {
            security().setBiometricUnwrapFailures(
                MAX_BIOMETRIC_UNWRAP_FAILURES - 1,
            )
            armable()

            await controller.enableBiometrics(PROMPT)

            expect(security().biometricUnwrapFailures).toBe(0)
        })

        test('supersedes a pending re-arm', async () => {
            security().setBiometricRearmPending(true)
            armable()

            await controller.enableBiometrics(PROMPT)

            expect(security().isBiometricRearmPending).toBe(false)
        })

        test('clears the binding when the confirmation ceremony is declined', async () => {
            armable()
            biometrics.unwrapBiometricToken.mockResolvedValue({
                success: false,
                reason: 'user-cancel',
            })

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'declined',
            })
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(secrets.commitSecret).not.toHaveBeenCalled()
        })

        // Arming deletes the old key before minting a new one, so a blob left
        // behind would be dropped as 'rebind-required' on the next reconcile.
        test('drops a stale blob left behind by a prior key once arming succeeds, even if the ceremony is declined', async () => {
            storeBlob('deadbeef', new TextEncoder().encode('stale-blob'))
            armable()
            biometrics.unwrapBiometricToken.mockResolvedValue({
                success: false,
                reason: 'user-cancel',
            })

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'declined',
            })
            expect(secrets.removeSecret).toHaveBeenCalledWith(
                BIOMETRIC_BLOB_KEY_ID,
            )
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(hasBlob()).toBe(false)
        })

        test('fails without writing a blob when arming is refused', async () => {
            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'error',
            })
            expect(secrets.commitSecret).not.toHaveBeenCalled()
        })

        // Left armed with no blob, the reconcile's early return on a missing
        // blob would never reach the key.
        test('clears the binding when the write fails after a successful ceremony', async () => {
            armable()
            secrets.commitSecret.mockRejectedValueOnce(new Error('boom'))

            expect(await controller.enableBiometrics(PROMPT)).toEqual({
                ok: false,
                reason: 'error',
            })
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(false)
        })
    })

    describe('disableBiometrics', () => {
        test('removes the biometric data and turns biometrics off', async () => {
            armable()
            await controller.enableBiometrics(PROMPT)
            expect(security().isBiometricsEnabled).toBe(true)

            await controller.disableBiometrics()

            expect(secrets.removeSecret).toHaveBeenCalledWith(
                BIOMETRIC_BLOB_KEY_ID,
            )
            expect(hasBlob()).toBe(false)
            expect(security().isBiometricsEnabled).toBe(false)
        })

        test('clears the binding along with the blob', async () => {
            storeBlob()

            await controller.disableBiometrics()

            expect(hasBlob()).toBe(false)
            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
        })

        test('records no reason when the user disables biometrics themselves', async () => {
            storeBlob()

            await controller.disableBiometrics()

            expect(security().biometricsDisabledReason).toBeNull()
        })

        test('cancels a pending re-arm', async () => {
            security().setBiometricRearmPending(true)

            await controller.disableBiometrics()

            expect(security().isBiometricRearmPending).toBe(false)
        })
    })

    describe('completePendingBiometricRearm', () => {
        test('arms and writes a fresh blob without a ceremony when a re-arm is pending', async () => {
            security().setBiometricRearmPending(true)
            const { tokenHash } = armable()

            await controller.completePendingBiometricRearm()

            expect(secrets.commitSecret).toHaveBeenCalledWith({
                id: BIOMETRIC_BLOB_KEY_ID,
                bytes: expect.any(Uint8Array),
                metadata: { biometricTokenHash: tokenHash },
            })
            expect(biometrics.unwrapBiometricToken).not.toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(true)
            expect(security().biometricsDisabledReason).toBeNull()
            expect(security().isBiometricRearmPending).toBe(false)
        })

        test('falls back to the offer when arming is refused', async () => {
            security().setBiometricRearmPending(true)

            await controller.completePendingBiometricRearm()

            expect(secrets.commitSecret).not.toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(false)
            expect(security().biometricsDisabledReason).toBe('rebind-required')
            expect(security().isBiometricRearmPending).toBe(false)
        })

        test('falls back to the offer and clears the binding when the write fails', async () => {
            security().setBiometricRearmPending(true)
            armable()
            secrets.commitSecret.mockRejectedValueOnce(new Error('boom'))

            await controller.completePendingBiometricRearm()

            expect(biometrics.clearEnrollmentBinding).toHaveBeenCalled()
            expect(security().isBiometricsEnabled).toBe(false)
            expect(security().biometricsDisabledReason).toBe('rebind-required')
            expect(security().isBiometricRearmPending).toBe(false)
        })

        test('arms once for two callers while a re-arm is in flight', async () => {
            security().setBiometricRearmPending(true)
            armable()

            await Promise.all([
                controller.completePendingBiometricRearm(),
                controller.completePendingBiometricRearm(),
            ])

            expect(biometrics.armBiometricBinding).toHaveBeenCalledTimes(1)
        })

        test('does nothing when no re-arm is pending', async () => {
            await controller.completePendingBiometricRearm()

            expect(biometrics.armBiometricBinding).not.toHaveBeenCalled()
            expect(secrets.commitSecret).not.toHaveBeenCalled()
        })

        test('an opt-in started mid re-arm waits for it instead of arming over it', async () => {
            security().setBiometricRearmPending(true)
            const armed = armable()
            const arm = pending<typeof armed>()
            biometrics.armBiometricBinding.mockReturnValueOnce(arm.promise)

            const rearm = controller.completePendingBiometricRearm()
            const enable = controller.enableBiometrics(PROMPT)
            arm.release(armed)
            await rearm

            expect(await enable).toEqual({ ok: true })
            expect(biometrics.armBiometricBinding).toHaveBeenCalledTimes(1)
            expect(biometrics.unwrapBiometricToken).not.toHaveBeenCalled()
        })

        // The PIN is the only proof that re-arms a swept opt-in; a ceremony
        // alone would let any face or fingerprint the OS accepts unlock.
        test('does not unlock or re-arm without the PIN', async () => {
            security().setBiometricRearmPending(true)
            armable()

            const outcome = await controller.unlockWithBiometrics(PROMPT)

            expect(outcome).toEqual({ kind: 'failed', reason: 'unavailable' })
            expect(biometrics.armBiometricBinding).not.toHaveBeenCalled()
            expect(biometrics.unwrapBiometricToken).not.toHaveBeenCalled()
            expect(secrets.commitSecret).not.toHaveBeenCalled()
            expect(security().isBiometricRearmPending).toBe(true)
        })
    })

    describe('unlockWithBiometrics', () => {
        const releasing = (token: Uint8Array) =>
            unlockSession({ success: true }, { success: true, token })

        /** Stores a blob sealed for the token the session will release. */
        const sealed = () => {
            const token = new Uint8Array([4, 2])
            storeBlob(sha256Hex(token))
            return token
        }

        test('zeroes the released token', async () => {
            const token = sealed()
            releasing(token)

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'ok',
            })
            expect(token).toEqual(new Uint8Array(2))
        })

        const holdBlobRead = () => {
            const reads = pending<void>()
            const read = secrets.withSecret.getMockImplementation()!
            secrets.withSecret.mockImplementation(async (id, handler) => {
                await reads.promise
                return read(id, handler)
            })
            return reads
        }

        const lockedUntil = (lockoutEndTime: number) => {
            const lockout = { lockoutEndTime, monotonicLockout: null }
            readRecordLockout.mockResolvedValue(lockout)
            return lockout
        }

        test('reports ok when the released token matches the stored hash', async () => {
            const session = releasing(sealed())

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'ok',
            })
            expect(biometrics.beginBiometricUnwrap).toHaveBeenCalledWith(PROMPT)
            expect(session.finish).toHaveBeenCalledWith('ct')
            expect(session.cancel).not.toHaveBeenCalled()
        })

        test('reports mismatch and drops the blob when the hash disagrees', async () => {
            storeBlob('not-the-right-hash')
            releasing(new Uint8Array([9]))

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'mismatch',
            })
            expect(security().biometricsDisabledReason).toBe('rebind-required')
        })

        // A pre-binding blob held serialized JSON, so it starts 0x7B and never
        // the version byte.
        test('rejects a pre-binding blob at the version-byte guard before it reaches the enclave', async () => {
            storeBlob(
                'deadbeef',
                new TextEncoder().encode(JSON.stringify({ version: 2 })),
            )
            const session = unlockSession({ success: true })

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'mismatch',
            })
            expect(security().biometricsDisabledReason).toBe('rebind-required')
            expect(session.finish).not.toHaveBeenCalled()
            expect(session.cancel).toHaveBeenCalled()
        })

        test('shows the prompt before the reconcile and the keystore reads settle', async () => {
            const token = sealed()
            const binding = pending<string>()
            biometrics.checkEnrollmentBinding.mockReturnValue(binding.promise)
            const reads = holdBlobRead()
            const ceremony = pending<CeremonyResult>()
            const session = unlockSession(ceremony.promise, {
                success: true,
                token,
            })

            const unlock = controller.unlockWithBiometrics(PROMPT)
            await flush()
            expect(biometrics.beginBiometricUnwrap).toHaveBeenCalled()
            // The user authenticates before anything else has answered.
            ceremony.release({ success: true })
            await flush()
            expect(session.finish).not.toHaveBeenCalled()

            binding.release('valid')
            reads.release()
            expect(await unlock).toEqual({ kind: 'ok' })
            expect(session.finish).toHaveBeenCalledTimes(1)
        })

        test('waits for keystore hydration, then prompts ahead of the reconcile', async () => {
            const token = new Uint8Array([4, 2])
            releasing(token)
            const hydration = pending<void>()
            keystoreReady.mockReturnValue(hydration.promise)
            const binding = pending<string>()
            biometrics.checkEnrollmentBinding.mockReturnValue(binding.promise)

            const unlock = controller.unlockWithBiometrics(PROMPT)
            // On a cold start the blob is not readable until hydration lands.
            storeBlob(sha256Hex(token))
            hydration.release()
            await flush()
            expect(biometrics.beginBiometricUnwrap).toHaveBeenCalled()

            binding.release('valid')
            expect(await unlock).toEqual({ kind: 'ok' })
        })

        test('reports a passed ceremony before the unlock checks settle', async () => {
            const token = sealed()
            const reads = holdBlobRead()
            const session = releasing(token)
            const onAuthenticated = vi.fn()

            const unlock = controller.unlockWithBiometrics(PROMPT, {
                onAuthenticated,
            })
            await flush()
            expect(onAuthenticated).toHaveBeenCalledTimes(1)
            expect(session.finish).not.toHaveBeenCalled()

            reads.release()
            expect(await unlock).toEqual({ kind: 'ok' })
            expect(onAuthenticated).toHaveBeenCalledTimes(1)
        })

        test('does not report a ceremony the user did not pass', async () => {
            storeBlob()
            unlockSession({ success: false, reason: 'user-cancel' })
            const onAuthenticated = vi.fn()

            await controller.unlockWithBiometrics(PROMPT, { onAuthenticated })

            expect(onAuthenticated).not.toHaveBeenCalled()
        })

        test('joins a reconcile already in flight rather than queueing a second', async () => {
            releasing(sealed())
            const binding = pending<string>()
            biometrics.checkEnrollmentBinding.mockReturnValueOnce(
                binding.promise,
            )

            const run = controller.reconcile()
            await flush()
            const unlock = controller.unlockWithBiometrics(PROMPT)
            binding.release('valid')

            expect(await unlock).toEqual({ kind: 'ok' })
            await run
            expect(biometrics.checkEnrollmentBinding).toHaveBeenCalledTimes(1)
        })

        test('dismisses a prompt still up when the record is locked out', async () => {
            storeBlob()
            const lockout = lockedUntil(Date.now() + 60_000)
            // Never settles on its own: only the dismissal ends it.
            const session = unlockSession(new Promise(() => undefined))

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'locked',
                lockout,
            })
            expect(session.cancel).toHaveBeenCalled()
            expect(session.finish).not.toHaveBeenCalled()
            expect(secrets.removeSecret).not.toHaveBeenCalled()
        })

        test('returns a refusal without waiting on a dismissed ceremony to report back', async () => {
            storeBlob()
            const lockout = lockedUntil(Date.now() + 60_000)
            const session = {
                authenticated: new Promise<CeremonyResult>(() => undefined),
                finish: vi.fn(),
                cancel: vi.fn().mockResolvedValue(undefined),
            }
            biometrics.beginBiometricUnwrap.mockReturnValue(session)

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'locked',
                lockout,
            })
            expect(session.cancel).toHaveBeenCalled()
        })

        test('refuses a passed ceremony while the record is locked out', async () => {
            storeBlob()
            const lockout = lockedUntil(Date.now() + 60_000)
            const session = unlockSession({ success: true })

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'locked',
                lockout,
            })
            expect(session.finish).not.toHaveBeenCalled()
            // Releases the key the ceremony authorised.
            expect(session.cancel).toHaveBeenCalled()
        })

        test('dismisses a prompt still up when the reconcile says no', async () => {
            storeBlob()
            biometrics.checkEnrollmentBinding.mockResolvedValue('unavailable')
            const session = unlockSession(new Promise(() => undefined))

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'failed',
                reason: 'unavailable',
            })
            expect(session.cancel).toHaveBeenCalled()
            expect(session.finish).not.toHaveBeenCalled()
        })

        const unlockWithStoreLockoutDuringCeremony = async (
            lockout: LockoutDeadline,
        ) => {
            const token = sealed()
            const ceremony = pending<CeremonyResult>()
            const session = unlockSession(ceremony.promise, {
                success: true,
                token,
            })

            const unlock = controller.unlockWithBiometrics(PROMPT)
            await flush()
            // A wrong PIN on the live pad lands after the record read.
            security().setLockout(lockout)

            ceremony.release({ success: true })
            return { outcome: await unlock, session }
        }

        test('refuses when a lockout lands in the store during the ceremony', async () => {
            const lockout = {
                lockoutEndTime: Date.now() + 60_000,
                monotonicLockout: null,
            }

            const { outcome, session } =
                await unlockWithStoreLockoutDuringCeremony(lockout)

            expect(outcome).toEqual({ kind: 'locked', lockout })
            expect(session.finish).not.toHaveBeenCalled()
            expect(session.cancel).toHaveBeenCalled()
        })

        test('refuses a store lockout whose monotonic deadline holds, though the wall clock has passed it', async () => {
            const monotonic = new MemoryMonotonicClockService({
                bootId: 'boot-1',
                elapsedMs: 1000,
            })
            clocks = () => ({
                wallNowMs: Date.now(),
                monotonic: monotonic.now(),
            })
            const lockout = {
                lockoutEndTime: Date.now() - 1000,
                monotonicLockout: { bootId: 'boot-1', endElapsedMs: 60_000 },
            }

            const { outcome, session } =
                await unlockWithStoreLockoutDuringCeremony(lockout)

            expect(outcome).toEqual({ kind: 'locked', lockout })
            expect(session.finish).not.toHaveBeenCalled()
        })

        test('an expired store lockout does not block the unlock', async () => {
            const { outcome, session } =
                await unlockWithStoreLockoutDuringCeremony({
                    lockoutEndTime: Date.now() - 1000,
                    monotonicLockout: null,
                })

            expect(outcome).toEqual({ kind: 'ok' })
            expect(session.finish).toHaveBeenCalledTimes(1)
        })

        test('ignores what the reads returned when the reconcile says no', async () => {
            storeBlob()
            lockedUntil(Date.now() + 60_000)
            biometrics.checkEnrollmentBinding.mockResolvedValue('unavailable')
            const session = unlockSession({ success: true })

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'failed',
                reason: 'unavailable',
            })
            expect(session.finish).not.toHaveBeenCalled()
        })

        test('a read abandoned by a refusal rejects without surfacing', async () => {
            storeBlob()
            readRecordLockout.mockRejectedValue(new Error('keychain'))
            secrets.withSecret.mockRejectedValue(new Error('keychain'))
            biometrics.checkEnrollmentBinding.mockResolvedValue('unavailable')
            unlockSession({ success: true })

            const outcome = await controller.unlockWithBiometrics(PROMPT)
            await flush()

            expect(outcome).toEqual({ kind: 'failed', reason: 'unavailable' })
        })

        test.each(['record', 'blob'] as const)(
            'fails closed and releases the key when the %s read rejects',
            async read => {
                storeBlob()
                if (read === 'record') {
                    readRecordLockout.mockRejectedValue(new Error('keychain'))
                } else {
                    secrets.withSecret.mockRejectedValue(new Error('keychain'))
                }
                const session = unlockSession({ success: true })

                expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                    kind: 'failed',
                    reason: 'unknown',
                })
                expect(session.finish).not.toHaveBeenCalled()
                expect(session.cancel).toHaveBeenCalled()
            },
        )

        test('neither prompts nor reads when there is no blob', async () => {
            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'failed',
                reason: 'unavailable',
            })
            expect(secrets.withSecret).not.toHaveBeenCalled()
            expect(readRecordLockout).not.toHaveBeenCalled()
            expect(biometrics.beginBiometricUnwrap).not.toHaveBeenCalled()
        })

        test('still unlocks when the blob lands after the pre-check', async () => {
            releasing(sealed())
            secrets.hasSecret.mockImplementationOnce(() => false)
            secrets.hasSecret.mockImplementationOnce(() => false)

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'ok',
            })
        })

        test('preserves the opt-in when the ceremony is cancelled', async () => {
            storeBlob()
            unlockSession({ success: false, reason: 'system-cancel' })

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'failed',
                reason: 'system-cancel',
            })
            expect(secrets.removeSecret).not.toHaveBeenCalled()
        })

        test.each([
            ['the ceremony', { success: false, reason: 'invalidated' }],
            ['the finish', { success: true }],
        ] as const)(
            'drops the opt-in when the OS reports the key invalidated at %s',
            async (_step, ceremony) => {
                storeBlob()
                unlockSession(ceremony, {
                    success: false,
                    reason: 'invalidated',
                })

                expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                    kind: 'mismatch',
                })
                expect(secrets.removeSecret).toHaveBeenCalledWith(
                    BIOMETRIC_BLOB_KEY_ID,
                )
                expect(security().biometricsDisabledReason).toBe(
                    'enrollment-changed',
                )
            },
        )

        test('preserves the opt-in and releases the key when the keystore read itself fails', async () => {
            // The record exists but the read resolves null: ambiguous, unlike a
            // decode failure on bytes that came back.
            storeBlob()
            secrets.withSecret.mockResolvedValue(null)
            const session = unlockSession({ success: true })

            expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                kind: 'failed',
                reason: 'unavailable',
            })
            expect(secrets.removeSecret).not.toHaveBeenCalled()
            expect(session.cancel).toHaveBeenCalled()
        })

        describe('decrypt failures', () => {
            // A decrypt failure is the finish refusing; anything else is the
            // ceremony's outcome.
            const unwrapFails = (reason: string) => {
                storeBlob()
                if (reason === 'decrypt-failed') {
                    unlockSession({ success: true }, { success: false, reason })
                } else {
                    unlockSession({ success: false, reason })
                }
            }

            const oneFromTheLimit = () =>
                security().setBiometricUnwrapFailures(
                    MAX_BIOMETRIC_UNWRAP_FAILURES - 1,
                )

            test('keeps the opt-in and counts a single decrypt failure', async () => {
                unwrapFails('decrypt-failed')

                expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                    kind: 'failed',
                    reason: 'decrypt-failed',
                })
                expect(secrets.removeSecret).not.toHaveBeenCalled()
                expect(security().biometricUnwrapFailures).toBe(1)
            })

            test('drops with rebind-required once decrypt failures reach the limit', async () => {
                oneFromTheLimit()
                unwrapFails('decrypt-failed')

                const outcome: BiometricUnlockOutcome =
                    await controller.unlockWithBiometrics(PROMPT)

                expect(outcome).toEqual({ kind: 'mismatch' })
                expect(secrets.removeSecret).toHaveBeenCalledWith(
                    BIOMETRIC_BLOB_KEY_ID,
                )
                expect(security().biometricsDisabledReason).toBe(
                    'rebind-required',
                )
                expect(security().biometricUnwrapFailures).toBe(0)
            })

            test('a cancelled ceremony leaves the count alone', async () => {
                oneFromTheLimit()
                unwrapFails('user-cancel')

                expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                    kind: 'failed',
                    reason: 'user-cancel',
                })
                expect(secrets.removeSecret).not.toHaveBeenCalled()
                expect(security().biometricUnwrapFailures).toBe(
                    MAX_BIOMETRIC_UNWRAP_FAILURES - 1,
                )
            })

            test('a released token resets the count', async () => {
                oneFromTheLimit()
                releasing(sealed())

                expect(await controller.unlockWithBiometrics(PROMPT)).toEqual({
                    kind: 'ok',
                })
                expect(security().biometricUnwrapFailures).toBe(0)
            })
        })
    })
})
