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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { fastArgon2idDerive } from '../../__tests__/fastArgon2'
import { calculateLockoutSeconds } from '../../lockout'
import {
    DuressPinMatchesPinError,
    PinMatchesDuressPinError,
} from '../../errors'
import {
    BiometricSlotNeedsPinError,
    HardwareSecretMissingError,
    KeystoreLockedError,
    VaultExistsError,
} from '../errors'
import { createHardwareSecret, removeHardwareSecret } from '../hardwareSecret'
import { dropMasterKey, requireMasterKeyCopy } from '../sessionMasterKey'
import { openWithPin } from '../openWithPin'
import { PIN_KDF_PARAMS, deriveSlotKey, openKey } from '../slotCrypto'
import { readSlotFile, writeSlotFile } from '../slotFile'
import {
    createVault,
    destroyVault,
    getAttemptState,
    getVaultState,
    isDuressArmed,
    openWithBiometricToken,
    openWithDevice,
    readBiometricSlotBlob,
    removeBiometricSlot,
    removePinSlot,
    resetAttempts,
    setBiometricSlot,
    setDuressSlot,
    setPinSlot,
    settleAttemptState,
} from '../vault'

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    argon2idDerive: fastArgon2idDerive,
}))

vi.mock('../slotCrypto', async importOriginal => {
    const actual = await importOriginal<typeof import('../slotCrypto')>()
    return {
        ...actual,
        deriveSlotKey: vi.fn(actual.deriveSlotKey),
        openKey: vi.fn(actual.openKey),
    }
})

vi.mock('../slotFile', async importOriginal => {
    const actual = await importOriginal<typeof import('../slotFile')>()
    return { ...actual, writeSlotFile: vi.fn(actual.writeSlotFile) }
})

const NOW = 1_700_000_000_000
const PIN = '123456'
const WRONG_PIN = '000000'
const DURESS_PIN = '999999'

const masterKey = () => new Uint8Array(32).fill(9)

const failTimes = async (count: number) => {
    for (let i = 0; i < count; i += 1) await openWithPin(WRONG_PIN)
}

const createWithPin = async () => {
    await createVault(masterKey())
    await setPinSlot(PIN)
    dropMasterKey()
}

const createWithDuress = async () => {
    await createVault(masterKey())
    await setPinSlot(PIN)
    await setDuressSlot(DURESS_PIN)
    dropMasterKey()
}

const biometricToken = () => new Uint8Array(32).fill(3)

const createWithBiometrics = async () => {
    await createVault(masterKey())
    await setPinSlot(PIN)
    await setBiometricSlot('blob', biometricToken())
    dropMasterKey()
}

describe('vault', () => {
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(NOW)
        await destroyVault()
        vi.mocked(deriveSlotKey).mockClear()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('opens a new vault with the device to the key it was created with', async () => {
        await createVault(masterKey())
        dropMasterKey()

        expect(await openWithDevice()).toBe(true)
        expect(requireMasterKeyCopy()).toEqual(masterKey())
    })

    it('holds a fresh 32-byte key when created without one', async () => {
        await createVault()

        expect(requireMasterKeyCopy()).toHaveLength(32)
        expect(await getAttemptState()).toEqual({
            failedAttempts: 0,
            lockoutEndTime: null,
            monotonicLockout: null,
        })
    })

    it('refuses to create over an existing slot file', async () => {
        await createVault(masterKey())

        await expect(createVault()).rejects.toThrow(VaultExistsError)
        dropMasterKey()
        expect(await openWithDevice()).toBe(true)
        expect(requireMasterKeyCopy()).toEqual(masterKey())
    })

    it('reuses the hardware secret an interrupted create left behind', async () => {
        await createHardwareSecret()

        await createVault(masterKey())
        dropMasterKey()

        expect(await openWithDevice()).toBe(true)
    })

    it('sends a vault without its hardware secret to recovery', async () => {
        await createVault(masterKey())
        dropMasterKey()
        await removeHardwareSecret()

        await expect(openWithDevice()).rejects.toThrow(
            HardwareSecretMissingError,
        )
    })

    it('keeps a disarmed duress slot shaped like an armed one', async () => {
        await createVault(masterKey())

        const file = readSlotFile()
        expect(file?.duressEnabled).toBe(0)
        expect(file?.duress.kdf).toEqual(PIN_KDF_PARAMS)
        expect(file?.duress.salt).toHaveLength(24)
        expect(isDuressArmed()).toBe(false)
    })

    it('replaces the device slot with a pin slot that opens to the same key', async () => {
        await createWithPin()

        expect(readSlotFile()?.device).toBeNull()
        expect(getVaultState()).toEqual({
            exists: true,
            hasPin: true,
            hasBiometric: false,
        })
        expect(await openWithDevice()).toBe(false)
        expect(await openWithPin(PIN)).toEqual({ kind: 'ok' })
        expect(requireMasterKeyCopy()).toEqual(masterKey())
    })

    it('refuses to write a pin slot while locked', async () => {
        await createVault(masterKey())
        dropMasterKey()

        await expect(setPinSlot(PIN)).rejects.toThrow(KeystoreLockedError)
    })

    it('charges a wrong pin and holds no key', async () => {
        await createWithPin()

        expect(await openWithPin(WRONG_PIN)).toEqual({ kind: 'fail' })
        expect((await getAttemptState()).failedAttempts).toBe(1)
        expect(() => requireMasterKeyCopy()).toThrow(KeystoreLockedError)
    })

    it('locks out on the fifth failure', async () => {
        await createWithPin()
        await failTimes(4)

        const lockoutMs = calculateLockoutSeconds(5) * 1000
        expect(await openWithPin(WRONG_PIN)).toEqual({
            kind: 'locked-out',
            remainingMs: lockoutMs,
        })
        expect(await getAttemptState()).toMatchObject({
            failedAttempts: 5,
            lockoutEndTime: NOW + lockoutMs,
        })
    })

    it('refuses the right pin during a lockout but still takes the duress pin for free', async () => {
        await createWithDuress()
        await failTimes(5)

        expect(await openWithPin(PIN)).toMatchObject({ kind: 'locked-out' })
        expect((await getAttemptState()).failedAttempts).toBe(6)
        expect(await openWithPin(DURESS_PIN)).toEqual({ kind: 'duress' })
        expect((await getAttemptState()).failedAttempts).toBe(6)
        expect(() => requireMasterKeyCopy()).toThrow(KeystoreLockedError)
    })

    it('settles an expired lockout into the counter and keeps the count', async () => {
        await createWithPin()
        await failTimes(5)
        vi.setSystemTime(NOW + calculateLockoutSeconds(5) * 1000)

        const settled = await settleAttemptState()

        const expected = {
            failedAttempts: 5,
            lockoutEndTime: null,
            monotonicLockout: null,
        }
        expect(settled).toEqual(expected)
        expect(await getAttemptState()).toEqual(expected)
    })

    it('settles a live lockout without changing it', async () => {
        await createWithPin()
        await failTimes(5)
        const before = await getAttemptState()

        expect(await settleAttemptState()).toEqual(before)
        expect(await getAttemptState()).toEqual(before)
    })

    it('charges a wrong pin made during a lockout', async () => {
        await createWithPin()
        await failTimes(5)

        expect(await openWithPin(WRONG_PIN)).toMatchObject({
            kind: 'locked-out',
        })
        expect((await getAttemptState()).failedAttempts).toBe(6)
    })

    it('starts the second lockout step on the tenth failure', async () => {
        await createWithPin()
        await failTimes(9)

        const lockoutMs = calculateLockoutSeconds(10) * 1000
        expect(await openWithPin(WRONG_PIN)).toEqual({
            kind: 'locked-out',
            remainingMs: lockoutMs,
        })
        expect(await getAttemptState()).toMatchObject({
            failedAttempts: 10,
            lockoutEndTime: NOW + lockoutMs,
        })
    })

    it('never decrypts the pin slot during a lockout', async () => {
        await createWithPin()
        await failTimes(5)
        const pinSealed = readSlotFile()?.pin?.sealed
        vi.mocked(openKey).mockClear()
        vi.mocked(deriveSlotKey).mockClear()

        await openWithPin(PIN)

        expect(deriveSlotKey).toHaveBeenCalledTimes(2)
        expect(
            vi.mocked(openKey).mock.calls.map(([, sealed]) => sealed),
        ).not.toContainEqual(pinSealed)
    })

    it('still reports duress when the attempt revert cannot be written', async () => {
        await createWithDuress()
        const { writeSlotFile: realWrite } =
            await vi.importActual<typeof import('../slotFile')>('../slotFile')
        vi.mocked(writeSlotFile)
            .mockImplementationOnce(realWrite)
            .mockImplementationOnce(() => {
                throw new Error('storage full')
            })

        expect(await openWithPin(DURESS_PIN)).toEqual({ kind: 'duress' })
        expect((await getAttemptState()).failedAttempts).toBe(1)
    })

    it('reverts a duress match to the count before it, not to zero', async () => {
        await createWithDuress()
        await failTimes(2)

        expect(await openWithPin(DURESS_PIN)).toEqual({ kind: 'duress' })
        expect((await getAttemptState()).failedAttempts).toBe(2)
    })

    it('resets the attempts on a successful open', async () => {
        await createWithPin()
        await failTimes(3)

        await openWithPin(PIN)

        expect((await getAttemptState()).failedAttempts).toBe(0)
    })

    it('opens the pin slot once the lockout has run out', async () => {
        await createWithPin()
        await failTimes(5)
        vi.setSystemTime(NOW + calculateLockoutSeconds(5) * 1000)

        expect(await openWithPin(PIN)).toEqual({ kind: 'ok' })
    })

    it('refuses to reset attempts while locked', async () => {
        await createWithPin()
        await failTimes(5)
        const before = await getAttemptState()

        await expect(resetAttempts()).rejects.toThrow(KeystoreLockedError)

        expect(await getAttemptState()).toEqual(before)
        expect(await openWithPin(PIN)).toMatchObject({ kind: 'locked-out' })
    })

    it('resets attempts once unlocked and reads them while locked', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await failTimes(5)

        await resetAttempts()
        dropMasterKey()

        expect(await getAttemptState()).toEqual({
            failedAttempts: 0,
            lockoutEndTime: null,
            monotonicLockout: null,
        })
    })

    it('refuses a duress pin without a pin slot', async () => {
        await createVault(masterKey())

        await expect(setDuressSlot(DURESS_PIN)).rejects.toThrow()
        expect(isDuressArmed()).toBe(false)
    })

    it('refuses a duress pin equal to the regular pin', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)

        await expect(setDuressSlot(PIN)).rejects.toThrow(
            DuressPinMatchesPinError,
        )
        expect(isDuressArmed()).toBe(false)
    })

    it('refuses to arm duress while locked, the same way for any pin', async () => {
        await createWithPin()
        vi.mocked(deriveSlotKey).mockClear()

        await expect(setDuressSlot(PIN)).rejects.toThrow(KeystoreLockedError)
        await expect(setDuressSlot(WRONG_PIN)).rejects.toThrow(
            KeystoreLockedError,
        )
        expect(deriveSlotKey).not.toHaveBeenCalled()
        expect(isDuressArmed()).toBe(false)
    })

    it('refuses to disarm duress while locked', async () => {
        await createWithDuress()

        await expect(setDuressSlot(null)).rejects.toThrow(KeystoreLockedError)

        expect(isDuressArmed()).toBe(true)
        expect(await openWithPin(DURESS_PIN)).toEqual({ kind: 'duress' })
    })

    it('refuses a regular pin equal to the armed duress pin', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await setDuressSlot(DURESS_PIN)

        await expect(setPinSlot(DURESS_PIN)).rejects.toThrow(
            PinMatchesDuressPinError,
        )
    })

    it('keeps an armed duress slot across a pin change', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await setDuressSlot(DURESS_PIN)

        await setPinSlot('246810')
        dropMasterKey()

        expect(isDuressArmed()).toBe(true)
        expect(await openWithPin(DURESS_PIN)).toEqual({ kind: 'duress' })
    })

    it('disarms and re-randomizes the duress slot when given null', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await setDuressSlot(DURESS_PIN)
        const armedSalt = readSlotFile()?.duress.salt

        await setDuressSlot(null)

        expect(isDuressArmed()).toBe(false)
        expect(readSlotFile()?.duress.salt).not.toBe(armedSalt)
        expect(await openWithPin(DURESS_PIN)).toEqual({ kind: 'fail' })
    })

    it('restores a device slot and disarms duress when the pin is removed', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await setDuressSlot(DURESS_PIN)
        await setBiometricSlot('blob', new Uint8Array(32).fill(3))

        await removePinSlot()
        dropMasterKey()

        expect(getVaultState()).toEqual({
            exists: true,
            hasPin: false,
            hasBiometric: false,
        })
        expect(isDuressArmed()).toBe(false)
        expect(await openWithDevice()).toBe(true)
        expect(requireMasterKeyCopy()).toEqual(masterKey())
    })

    it('opens the biometric slot only with its token', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await setBiometricSlot('os-wrapped', new Uint8Array(32).fill(3))
        dropMasterKey()

        expect(readSlotFile()?.biometric?.blob).toBe('os-wrapped')
        expect(
            await openWithBiometricToken(new Uint8Array(32).fill(4)),
        ).toEqual({ kind: 'fail' })
        expect(await openWithBiometricToken(biometricToken())).toEqual({
            kind: 'ok',
        })
        expect(requireMasterKeyCopy()).toEqual(masterKey())
    })

    it('refuses biometrics during a pin lockout without decrypting the slot', async () => {
        await createWithBiometrics()
        await failTimes(5)
        const before = await getAttemptState()
        vi.mocked(openKey).mockClear()

        expect(await openWithBiometricToken(biometricToken())).toEqual({
            kind: 'locked-out',
            remainingMs: calculateLockoutSeconds(5) * 1000,
        })

        expect(
            vi.mocked(openKey).mock.calls.map(([, sealed]) => sealed),
        ).not.toContainEqual(readSlotFile()?.biometric?.sealed)
        expect(() => requireMasterKeyCopy()).toThrow(KeystoreLockedError)
        expect(await getAttemptState()).toEqual(before)
    })

    it('counts a wrong pin already being checked before a biometric open', async () => {
        await createWithBiometrics()
        await failTimes(4)

        const pinAttempt = openWithPin(WRONG_PIN)
        const biometricOpen = openWithBiometricToken(biometricToken())

        expect((await pinAttempt).kind).toBe('locked-out')
        expect((await biometricOpen).kind).toBe('locked-out')
    })

    it('opens with biometrics once the lockout has run out and clears it', async () => {
        await createWithBiometrics()
        await failTimes(5)
        vi.setSystemTime(NOW + calculateLockoutSeconds(5) * 1000)

        expect(await openWithBiometricToken(biometricToken())).toEqual({
            kind: 'ok',
        })
        expect(await getAttemptState()).toEqual({
            failedAttempts: 0,
            lockoutEndTime: null,
            monotonicLockout: null,
        })
    })

    it('clears the pin attempts on a biometric open but not on a failed one', async () => {
        await createWithBiometrics()
        await failTimes(3)

        await openWithBiometricToken(new Uint8Array(32).fill(4))
        expect((await getAttemptState()).failedAttempts).toBe(3)

        await openWithBiometricToken(biometricToken())
        expect((await getAttemptState()).failedAttempts).toBe(0)
    })

    it('still opens with biometrics when the attempts cannot be cleared', async () => {
        await createWithBiometrics()
        await failTimes(2)
        vi.mocked(writeSlotFile).mockImplementationOnce(() => {
            throw new Error('storage full')
        })

        expect(await openWithBiometricToken(biometricToken())).toEqual({
            kind: 'ok',
        })
        expect(requireMasterKeyCopy()).toEqual(masterKey())
        expect((await getAttemptState()).failedAttempts).toBe(2)
    })

    it('hands back the stored biometric blob without the master key', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        expect(readBiometricSlotBlob()).toBeNull()
        await setBiometricSlot('os-wrapped', new Uint8Array(32).fill(3))
        dropMasterKey()

        expect(readBiometricSlotBlob()).toBe('os-wrapped')
    })

    it('seals a carried-over attempt state in the same write as the pin slot', async () => {
        await createVault(masterKey())
        vi.mocked(writeSlotFile).mockClear()

        await setPinSlot(PIN, {
            failedAttempts: 3,
            lockoutEndTime: NOW + 60_000,
        })

        expect(writeSlotFile).toHaveBeenCalledTimes(1)
        expect(await getAttemptState()).toEqual({
            failedAttempts: 3,
            lockoutEndTime: NOW + 60_000,
            monotonicLockout: null,
        })
    })

    it('refuses a biometric slot without a pin slot', async () => {
        await createVault(masterKey())

        await expect(
            setBiometricSlot('blob', new Uint8Array(32).fill(3)),
        ).rejects.toBeInstanceOf(BiometricSlotNeedsPinError)
        expect(getVaultState().hasBiometric).toBe(false)
    })

    it('forgets the biometric slot once removed', async () => {
        await createVault(masterKey())
        await setPinSlot(PIN)
        await setBiometricSlot('blob', new Uint8Array(32).fill(3))

        removeBiometricSlot()

        expect(getVaultState().hasBiometric).toBe(false)
        expect(await openWithBiometricToken(biometricToken())).toEqual({
            kind: 'fail',
        })
    })

    it('derives both slot keys on every attempt', async () => {
        await createWithPin()
        const derived = vi.mocked(deriveSlotKey)
        derived.mockClear()

        await openWithPin(PIN)
        expect(derived).toHaveBeenCalledTimes(2)
        dropMasterKey()

        await failTimes(5)
        expect(derived).toHaveBeenCalledTimes(12)

        await openWithPin(PIN)
        expect(derived).toHaveBeenCalledTimes(14)
    })

    it('leaves nothing behind once destroyed', async () => {
        await createWithPin()
        await openWithPin(PIN)

        await destroyVault()

        expect(getVaultState().exists).toBe(false)
        expect(() => requireMasterKeyCopy()).toThrow(KeystoreLockedError)
        expect(
            await getProvider().secureItem.read('pera.hardwareSecret'),
        ).toBeNull()
    })
})
