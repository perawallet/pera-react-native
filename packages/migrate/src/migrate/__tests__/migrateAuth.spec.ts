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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    readAbsent,
    readFailed,
    readValue,
} from '@perawallet/wallet-core-shared'

const PIN_KEY = 'pera.pinCode'
const BIO_KEY = 'pera.biometricUnlockToken'

const {
    commitSecretMock,
    withSecretMock,
    biometricsMock,
    isReplacementKeystoreMock,
    securityState,
} = vi.hoisted(() => ({
    commitSecretMock: vi.fn(),
    isReplacementKeystoreMock: vi.fn(() => false),
    withSecretMock: vi.fn(),
    biometricsMock: { armBiometricBinding: vi.fn() },
    securityState: {
        legacyPinImport: null as null | 'owed' | 'settled',
        oweLegacyPinImport: vi.fn(),
        settleLegacyPinImport: vi.fn(),
        setBiometricsDisabledReason: vi.fn(),
    },
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    PIN_RECORD_KEY_ID: 'pera.pinCode',
    BIOMETRIC_BLOB_KEY_ID: 'pera.biometricUnlockToken',
    BIOMETRIC_TOKEN_HASH_METADATA_KEY: 'biometricTokenHash',
    createPinRecord: vi.fn(async (pin: string) => ({
        version: 1,
        salt: 'salt-' + pin,
        hash: 'hash-' + pin,
        failedAttempts: 0,
        lockoutEndTime: null,
    })),
    serializePinRecord: vi.fn(
        (r: unknown) => `serialized:${JSON.stringify(r)}`,
    ),
    encodeBiometricBlob: vi.fn((blob: string) =>
        new TextEncoder().encode(blob),
    ),
    useSecurityStore: { getState: () => securityState },
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    commitSecret: commitSecretMock,
    withSecret: withSecretMock,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        biometrics: biometricsMock,
    }),
    isReplacementKeystore: isReplacementKeystoreMock,
}))

import {
    createPinRecord,
    serializePinRecord,
} from '@perawallet/wallet-core-security'
import type {
    LegacyAuth,
    LegacyPreferences,
} from '@perawallet/wallet-extension-platform'
import { migrateAuth } from '../migrateAuth'

const buildPreferences = (
    overrides: Partial<LegacyPreferences> = {},
): LegacyPreferences =>
    ({
        biometricEnabled: false,
        lockAttemptCount: null,
        lockPenaltyRemainingMs: null,
        rawFlags: {},
        ...overrides,
    }) as LegacyPreferences

const encodePin = (pin: string): Uint8Array => new TextEncoder().encode(pin)

const commitCallFor = (id: string) =>
    commitSecretMock.mock.calls.find(c => c[0].id === id)

beforeEach(() => {
    securityState.legacyPinImport = null
    securityState.oweLegacyPinImport.mockImplementation(() => {
        securityState.legacyPinImport = 'owed'
    })
    securityState.settleLegacyPinImport.mockImplementation(() => {
        securityState.legacyPinImport = 'settled'
    })
    securityState.setBiometricsDisabledReason.mockReset()
    vi.mocked(createPinRecord).mockClear()
    vi.mocked(serializePinRecord).mockClear()
    commitSecretMock.mockReset()
    withSecretMock.mockReset()
    biometricsMock.armBiometricBinding.mockReset()
    withSecretMock.mockResolvedValue(null)
    commitSecretMock.mockResolvedValue(undefined)
    biometricsMock.armBiometricBinding.mockResolvedValue(null)
})

describe('migrateAuth', () => {
    it('returns all-false when pin is null', async () => {
        const auth = { pin: readAbsent() } as LegacyAuth

        const result = await migrateAuth(auth, buildPreferences(), 'ios')

        expect(result).toEqual({
            pinMigrated: false,
            biometricMigrated: false,
            lockoutMigrated: false,
        })
        expect(withSecretMock).not.toHaveBeenCalled()
        expect(createPinRecord).not.toHaveBeenCalled()
    })

    it.each(['locked', 'unavailable', 'unknown'] as const)(
        'owes the PIN and asks for a retry when its read failed as %s',
        async reason => {
            const result = await migrateAuth(
                { pin: readFailed(reason) },
                buildPreferences(),
                'ios',
            )

            expect(result).toMatchObject({ pinMigrated: false, unread: reason })
            expect(securityState.legacyPinImport).toBe('owed')
            expect(createPinRecord).not.toHaveBeenCalled()
        },
    )

    it.each(['corrupt', 'undecryptable'] as const)(
        'owes the PIN without a retry when its read failed as %s',
        async reason => {
            const result = await migrateAuth(
                { pin: readFailed(reason) },
                buildPreferences(),
                'ios',
            )

            expect(result.unread).toBeUndefined()
            expect(securityState.legacyPinImport).toBe('owed')
        },
    )

    it.each([
        ['absent', readAbsent()],
        ['empty', readValue(new Uint8Array(0))],
    ])(
        'stops owing a PIN and withdraws the biometrics offer once it reads %s',
        async (_, pin) => {
            securityState.legacyPinImport = 'owed'

            await migrateAuth({ pin }, buildPreferences(), 'ios')

            expect(securityState.legacyPinImport).toBe('settled')
            expect(
                securityState.setBiometricsDisabledReason.mock.lastCall,
            ).toEqual([null])
        },
    )

    it('keeps owing the PIN locked with a lost keystore', async () => {
        securityState.legacyPinImport = 'owed'
        isReplacementKeystoreMock.mockReturnValueOnce(true)

        await migrateAuth({ pin: readAbsent() }, buildPreferences(), 'ios')

        expect(securityState.legacyPinImport).toBe('owed')
    })

    it.each([
        ['ios', true, 1],
        ['ios', null, 1],
        ['ios', false, 0],
        ['android', true, 1],
        ['android', null, 0],
    ] as const)(
        'after an unread PIN on %s with the biometric flag %s, offers biometrics %i times',
        async (platform, biometricEnabled, offers) => {
            await migrateAuth(
                { pin: readFailed('locked') },
                buildPreferences({ biometricEnabled }),
                platform,
            )

            expect(
                securityState.setBiometricsDisabledReason.mock.calls,
            ).toEqual(Array(offers).fill(['rebind-required']))
        },
    )

    it('withdraws the biometrics offer when a retry imports the PIN with biometrics off', async () => {
        securityState.legacyPinImport = 'owed'

        await migrateAuth(
            { pin: readValue(encodePin('123456')) },
            buildPreferences({ biometricEnabled: false }),
            'ios',
        )

        expect(securityState.setBiometricsDisabledReason.mock.lastCall).toEqual(
            [null],
        )
    })

    it('settles an unread PIN when the wallet already has one', async () => {
        securityState.legacyPinImport = 'owed'
        withSecretMock.mockResolvedValueOnce(true)

        const result = await migrateAuth(
            { pin: readFailed('locked') },
            buildPreferences(),
            'ios',
        )

        expect(result.unread).toBeUndefined()
        expect(securityState.legacyPinImport).toBe('settled')
    })

    it('settles the PIN once a retry imports it', async () => {
        securityState.legacyPinImport = 'owed'

        const result = await migrateAuth(
            { pin: readValue(encodePin('123456')) },
            buildPreferences(),
            'ios',
        )

        expect(result.pinMigrated).toBe(true)
        expect(securityState.legacyPinImport).toBe('settled')
    })

    it('does not bring the old PIN back after the user replaced it and turned it off', async () => {
        securityState.legacyPinImport = 'settled'
        const pinBytes = encodePin('123456')

        const result = await migrateAuth(
            { pin: readValue(pinBytes) },
            buildPreferences(),
            'ios',
        )

        expect(result.pinMigrated).toBe(false)
        expect(commitSecretMock).not.toHaveBeenCalled()
        expect(Array.from(pinBytes)).toEqual(Array(pinBytes.length).fill(0))
    })

    it('still owes the PIN when storing it throws', async () => {
        commitSecretMock.mockRejectedValueOnce(new Error('disk full'))

        await expect(
            migrateAuth(
                { pin: readValue(encodePin('123456')) },
                buildPreferences(),
                'ios',
            ),
        ).rejects.toThrow('disk full')

        expect(securityState.legacyPinImport).toBe('owed')
    })

    it.each([
        ['ios', 1],
        ['android', 0],
    ] as const)(
        'offers biometrics again for a missing %s flag %i times, since only iOS reports an unread one as null',
        async (platform, offers) => {
            const result = await migrateAuth(
                { pin: readValue(encodePin('123456')) },
                buildPreferences({ biometricEnabled: null }),
                platform,
            )

            expect(result.pinMigrated).toBe(true)
            expect(biometricsMock.armBiometricBinding).not.toHaveBeenCalled()
            expect(
                securityState.setBiometricsDisabledReason.mock.calls,
            ).toEqual(Array(offers).fill(['rebind-required']))
        },
    )

    it('returns all-false when pin is empty', async () => {
        const auth: LegacyAuth = { pin: readValue(new Uint8Array(0)) }

        const result = await migrateAuth(auth, buildPreferences(), 'ios')

        expect(result.pinMigrated).toBe(false)
        expect(withSecretMock).not.toHaveBeenCalled()
    })

    it('skips when a PIN is already stored', async () => {
        withSecretMock.mockResolvedValueOnce(true)
        const auth: LegacyAuth = { pin: readValue(encodePin('1234')) }

        const result = await migrateAuth(auth, buildPreferences(), 'ios')

        expect(result.pinMigrated).toBe(false)
        expect(withSecretMock).toHaveBeenCalledWith(
            PIN_KEY,
            expect.any(Function),
        )
        expect(createPinRecord).not.toHaveBeenCalled()
        expect(commitSecretMock).not.toHaveBeenCalled()
    })

    it('hashes the decoded pin and persists the serialized record', async () => {
        const auth: LegacyAuth = { pin: readValue(encodePin('5678')) }

        const result = await migrateAuth(auth, buildPreferences(), 'ios')

        expect(createPinRecord).toHaveBeenCalledWith('5678')
        const pinWrite = commitCallFor(PIN_KEY)
        expect(pinWrite).toBeDefined()
        expect(pinWrite?.[0].bytes).toContain('serialized:')
        expect(result.pinMigrated).toBe(true)
    })

    it('applies failedAttempts and lockoutEndTime from preferences', async () => {
        const auth: LegacyAuth = { pin: readValue(encodePin('9999')) }
        const preferences = buildPreferences({
            lockAttemptCount: 3,
            lockPenaltyRemainingMs: 60_000,
        })
        const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)

        const result = await migrateAuth(auth, preferences, 'ios')

        expect(result.lockoutMigrated).toBe(true)
        const recordArg = vi.mocked(serializePinRecord).mock.calls[0][0] as {
            failedAttempts: number
            lockoutEndTime: number | null
        }
        expect(recordArg.failedAttempts).toBe(3)
        expect(recordArg.lockoutEndTime).toBe(1_060_000)

        dateSpy.mockRestore()
    })

    it('ignores non-positive lockPenaltyRemainingMs', async () => {
        const auth: LegacyAuth = { pin: readValue(encodePin('1111')) }
        const preferences = buildPreferences({
            lockAttemptCount: null,
            lockPenaltyRemainingMs: 0,
        })

        const result = await migrateAuth(auth, preferences, 'ios')

        expect(result.lockoutMigrated).toBe(false)
        const recordArg = vi.mocked(serializePinRecord).mock.calls[0][0] as {
            lockoutEndTime: number | null
        }
        expect(recordArg.lockoutEndTime).toBeNull()
    })

    it('arms an OS-bound binding instead of copying the PIN record', async () => {
        biometricsMock.armBiometricBinding.mockResolvedValue({
            blob: 'ct',
            tokenHash: 'abc',
        })
        const auth: LegacyAuth = { pin: readValue(encodePin('2468')) }
        const preferences = buildPreferences({ biometricEnabled: true })

        const result = await migrateAuth(auth, preferences, 'ios')

        expect(result.biometricMigrated).toBe(true)
        expect(biometricsMock.armBiometricBinding).toHaveBeenCalled()
        const bioWrite = commitCallFor(BIO_KEY)
        // `instanceof Uint8Array` is unreliable under jsdom, whose realm has
        // its own Uint8Array constructor; ArrayBuffer.isView is realm-agnostic.
        expect(ArrayBuffer.isView(bioWrite?.[0].bytes)).toBe(true)
        expect(bioWrite?.[0].metadata).toEqual({ biometricTokenHash: 'abc' })
    })

    it('skips the biometric write when biometricEnabled is not true', async () => {
        const auth: LegacyAuth = { pin: readValue(encodePin('3690')) }

        const result = await migrateAuth(
            auth,
            buildPreferences({ biometricEnabled: false }),
            'ios',
        )

        expect(result.biometricMigrated).toBe(false)
        expect(biometricsMock.armBiometricBinding).not.toHaveBeenCalled()
        expect(commitCallFor(BIO_KEY)).toBeUndefined()
    })

    it('leaves biometrics off when no key can be created', async () => {
        biometricsMock.armBiometricBinding.mockResolvedValue(null)
        const auth: LegacyAuth = { pin: readValue(encodePin('1357')) }
        const preferences = buildPreferences({ biometricEnabled: true })

        const result = await migrateAuth(auth, preferences, 'ios')

        expect(result.biometricMigrated).toBe(false)
        expect(commitCallFor(BIO_KEY)).toBeUndefined()
    })

    it('zeroes the pin bytes after migration succeeds', async () => {
        const pinBytes = encodePin('7777')
        const auth: LegacyAuth = { pin: readValue(pinBytes) }

        await migrateAuth(auth, buildPreferences(), 'ios')

        expect(Array.from(pinBytes)).toEqual(Array(pinBytes.length).fill(0))
    })

    it('zeroes the pin bytes even when commitSecret throws', async () => {
        const pinBytes = encodePin('5555')
        const auth: LegacyAuth = { pin: readValue(pinBytes) }
        commitSecretMock.mockRejectedValueOnce(new Error('disk full'))

        await expect(
            migrateAuth(auth, buildPreferences(), 'ios'),
        ).rejects.toThrow('disk full')
        expect(Array.from(pinBytes)).toEqual(Array(pinBytes.length).fill(0))
    })
})
