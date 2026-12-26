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

// @vitest-environment node

import { beforeEach, describe, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    readMasterKey: vi.fn(),
    destroyMasterKey: vi.fn(),
    getAllKeys: vi.fn(() => [] as string[]),
    getString: vi.fn(),
    decode: vi.fn(),
    set: vi.fn(),
    remove: vi.fn(),
}))

vi.mock('react-native-quick-crypto', () => ({ subtle: {} }))

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    METADATA_PREFIX: 'k/',
    MATERIAL_PREFIX: 'm/',
    MasterKeyNotFoundError: class MasterKeyNotFoundError extends Error {},
    decode: mocks.decode,
    destroyMasterKey: mocks.destroyMasterKey,
    readMasterKey: mocks.readMasterKey,
    storage: {
        getAllKeys: mocks.getAllKeys,
        getString: mocks.getString,
        set: mocks.set,
        remove: mocks.remove,
    },
}))

import { MasterKeyNotFoundError } from '@algorandfoundation/react-native-keystore'
import {
    discardUnreadableMasterKey,
    hasKeyMaterial,
    hasSealedMaterial,
    isOnlyDeviceSecretSealed,
    readMasterKeyStatus,
    readPersistedKeys,
    removeUnreadableDeviceSecrets,
    writePasskeyCredential,
    type MasterKeyFault,
} from '../maintenance'

const keychainError = (code: string): Error =>
    Object.assign(new Error('raw keychain message'), { code })

describe('readPersistedKeys', () => {
    beforeEach(() => {
        mocks.getAllKeys.mockReset().mockReturnValue([])
        mocks.getString.mockReset()
        mocks.decode.mockReset()
    })

    test('decodes every k/ record and ignores the material bucket', () => {
        mocks.getAllKeys.mockReturnValue(['m/a', 'k/a', 'k/b'])
        mocks.getString.mockImplementation((key: string) => `{"id":"${key}"}`)
        mocks.decode.mockImplementation((raw: string) => JSON.parse(raw))

        const result = readPersistedKeys()

        expect(result.keys).toEqual([{ id: 'k/a' }, { id: 'k/b' }])
        expect(result.failedIds).toEqual([])
        expect(mocks.getString).not.toHaveBeenCalledWith('m/a')
    })

    test('reports an undecodable record in failedIds and keeps the rest', () => {
        mocks.getAllKeys.mockReturnValue(['k/good', 'k/bad'])
        mocks.getString.mockReturnValue('{"meta":true}')
        mocks.decode.mockImplementationOnce(() => ({ id: 'good' }))
        mocks.decode.mockImplementationOnce(() => {
            throw new Error('decode failed')
        })

        const result = readPersistedKeys()

        expect(result.keys).toEqual([{ id: 'good' }])
        expect(result.failedIds).toEqual(['k/bad'])
    })

    // `decode` also tolerates the pre-unification legacy payload, but the
    // engine's hydration does not: a record accepted here would still fail
    // `keystore.ready` on the next launch, so it must be rejected now.
    test('rejects a legacy-format record without handing it to decode', () => {
        mocks.getAllKeys.mockReturnValue(['k/legacy'])
        mocks.getString.mockReturnValue('bGVnYWN5LXBheWxvYWQ')

        const result = readPersistedKeys()

        expect(result.keys).toEqual([])
        expect(result.failedIds).toEqual(['k/legacy'])
        expect(mocks.decode).not.toHaveBeenCalled()
    })

    test('skips a record that vanished between getAllKeys and getString', () => {
        mocks.getAllKeys.mockReturnValue(['k/gone'])
        mocks.getString.mockReturnValue(undefined)

        const result = readPersistedKeys()

        expect(result.keys).toEqual([])
        expect(result.failedIds).toEqual([])
    })
})

describe('hasKeyMaterial', () => {
    test('reports whether m/<id> holds anything', () => {
        mocks.getString.mockImplementation((key: string) =>
            key === 'm/with' ? 'sealed' : undefined,
        )

        expect(hasKeyMaterial('with')).toBe(true)
        expect(hasKeyMaterial('without')).toBe(false)
    })
})

describe('writePasskeyCredential', () => {
    test('refuses a record the provider could never list, before writing anything', async () => {
        await expect(
            writePasskeyCredential(new Uint8Array(32), 'cred-1', {
                type: 'hd-derived-p256',
                publicKey: new Uint8Array(4).fill(4),
                metadata: {},
            }),
        ).rejects.toThrow('cannot be stored in the split layout')
        expect(mocks.set).not.toHaveBeenCalled()
    })
})

describe('hasSealedMaterial', () => {
    beforeEach(() => {
        mocks.getAllKeys.mockReset().mockReturnValue([])
    })

    test('is true only when an m/ record exists', () => {
        mocks.getAllKeys.mockReturnValue(['k/a', 'k/b'])
        expect(hasSealedMaterial()).toBe(false)

        mocks.getAllKeys.mockReturnValue(['k/a', 'm/a'])
        expect(hasSealedMaterial()).toBe(true)
    })
})

describe('readMasterKeyStatus', () => {
    beforeEach(() => {
        mocks.readMasterKey.mockReset()
    })

    test('reports a readable key and zeroes the buffer it read', async () => {
        const key = Buffer.alloc(32, 7)
        mocks.readMasterKey.mockResolvedValue(key)

        const status = await readMasterKeyStatus()

        expect(status).toEqual({
            result: { status: 'read', value: true },
            copyFaults: [],
        })
        expect(key.every(byte => byte === 0)).toBe(true)
    })

    test('reports a missing key as absent', async () => {
        mocks.readMasterKey.mockRejectedValue(new MasterKeyNotFoundError())

        await expect(readMasterKeyStatus()).resolves.toEqual({
            result: { status: 'absent' },
            copyFaults: ['missing'],
        })
    })

    test('reports a missing key from a duplicated package as absent', async () => {
        mocks.readMasterKey.mockRejectedValue(
            Object.assign(new Error('not found'), {
                name: 'MasterKeyNotFoundError',
            }),
        )

        await expect(readMasterKeyStatus()).resolves.toEqual({
            result: { status: 'absent' },
            copyFaults: ['missing'],
        })
    })

    test.each([
        ['-25308', 'locked'],
        ['-34018', 'unavailable'],
        ['-26275', 'corrupt'],
        ['E_CRYPTO_FAILED', 'undecryptable'],
        ['E_KEYSTORE_ACCESS_ERROR', 'unavailable'],
        ['SOMETHING_ELSE', 'unknown'],
        ['constructor', 'unknown'],
    ])('maps Keychain code %s to %s', async (code, reason) => {
        mocks.readMasterKey.mockRejectedValue(keychainError(code))

        await expect(readMasterKeyStatus()).resolves.toEqual({
            result: { status: 'failed', reason },
            copyFaults: [reason],
        })
    })

    test('reports the failed copy when the other copy is missing', async () => {
        mocks.readMasterKey.mockRejectedValue(
            Object.assign(new Error('every copy'), {
                errors: [
                    keychainError('E_CRYPTO_FAILED'),
                    new MasterKeyNotFoundError(),
                ],
            }),
        )

        await expect(readMasterKeyStatus()).resolves.toEqual({
            result: { status: 'failed', reason: 'undecryptable' },
            copyFaults: ['undecryptable', 'missing'],
        })
    })

    test('prefers locked when any copy is locked', async () => {
        mocks.readMasterKey.mockRejectedValue(
            Object.assign(new Error('every copy'), {
                errors: [
                    keychainError('E_CRYPTO_FAILED'),
                    keychainError('-25308'),
                ],
            }),
        )

        const { result } = await readMasterKeyStatus()

        expect(result).toEqual({ status: 'failed', reason: 'locked' })
    })

    test('never carries the raw Keychain message', async () => {
        mocks.readMasterKey.mockRejectedValue(keychainError('-25308'))

        const status = await readMasterKeyStatus()

        expect(JSON.stringify(status)).not.toContain('raw keychain message')
    })
})

describe('isOnlyDeviceSecretSealed', () => {
    test.each([
        [['k/device-secret/live', 'm/device-secret/live'], true],
        [['k/watched', 'm/device-secret/live'], true],
        [['m/device-secret/live', 'm/wallet-key'], false],
        [['m/device-secret/live', 'flat-wallet-key'], false],
        [['m/device-secret'], false],
        [['k/watched'], false],
        [[], false],
        [['m/device-secrets/x'], false],
        [['m/x/device-secret/live'], false],
    ])('for %j is %s', (stored, expected) => {
        mocks.getAllKeys.mockReset().mockReturnValue(stored)

        expect(isOnlyDeviceSecretSealed()).toBe(expected)
    })
})

describe('removeUnreadableDeviceSecrets', () => {
    const ONLY_SECRET = ['m/device-secret/live', 'k/device-secret/live']

    beforeEach(() => {
        mocks.getAllKeys.mockReset().mockReturnValue(ONLY_SECRET)
        mocks.remove.mockReset()
    })

    // A leftover m/ record is found again on the next launch, a k/ one is not.
    test('removes the metadata before the material', () => {
        expect(removeUnreadableDeviceSecrets(['corrupt', 'missing'])).toBe(true)

        expect(mocks.remove.mock.calls).toEqual([
            ['k/device-secret/live'],
            ['m/device-secret/live'],
        ])
    })

    test.each<{ copyFaults: MasterKeyFault[] }>([
        { copyFaults: ['locked'] },
        { copyFaults: ['unavailable'] },
        { copyFaults: ['unknown'] },
        { copyFaults: ['undecryptable', 'unavailable'] },
        { copyFaults: ['missing', 'locked'] },
        { copyFaults: [] },
    ])('removes nothing for $copyFaults', ({ copyFaults }) => {
        expect(removeUnreadableDeviceSecrets(copyFaults)).toBe(false)

        expect(mocks.remove).not.toHaveBeenCalled()
    })

    test('removes nothing next to a wallet key', () => {
        mocks.getAllKeys.mockReturnValue([...ONLY_SECRET, 'm/wallet-key'])

        expect(removeUnreadableDeviceSecrets(['missing'])).toBe(false)

        expect(mocks.remove).not.toHaveBeenCalled()
    })

    test('removes only the device secrets when other records appear after the check', () => {
        mocks.getAllKeys
            .mockReturnValueOnce(ONLY_SECRET)
            .mockReturnValue([
                ...ONLY_SECRET,
                'm/wallet-key',
                'k/wallet-key',
                'm/device-secrets/x',
                'flat',
            ])

        removeUnreadableDeviceSecrets(['missing'])

        expect(mocks.remove.mock.calls.flat().sort()).toEqual(
            [...ONLY_SECRET].sort(),
        )
    })
})

describe('discardUnreadableMasterKey', () => {
    beforeEach(() => {
        mocks.getAllKeys.mockReset().mockReturnValue([])
        mocks.readMasterKey.mockReset()
        mocks.destroyMasterKey.mockReset().mockResolvedValue(undefined)
    })

    test('leaves the key alone, unread, while a record exists', async () => {
        mocks.getAllKeys.mockReturnValue(['k/a'])

        await expect(discardUnreadableMasterKey()).resolves.toBe(false)

        expect(mocks.readMasterKey).not.toHaveBeenCalled()
        expect(mocks.destroyMasterKey).not.toHaveBeenCalled()
    })

    test.each([['E_CRYPTO_FAILED'], ['-26275']])(
        'deletes a key that fails with %s when nothing is stored',
        async code => {
            mocks.readMasterKey.mockRejectedValue(keychainError(code))

            await expect(discardUnreadableMasterKey()).resolves.toBe(true)

            expect(mocks.destroyMasterKey).toHaveBeenCalledTimes(1)
        },
    )

    test('deletes a key whose copies are one undecryptable and one missing', async () => {
        mocks.readMasterKey.mockRejectedValue(
            Object.assign(new Error('every copy'), {
                errors: [
                    keychainError('E_CRYPTO_FAILED'),
                    new MasterKeyNotFoundError(),
                ],
            }),
        )

        await expect(discardUnreadableMasterKey()).resolves.toBe(true)
    })

    test('keeps a key that reads', async () => {
        mocks.readMasterKey.mockResolvedValue(Buffer.alloc(32, 7))

        await expect(discardUnreadableMasterKey()).resolves.toBe(false)

        expect(mocks.destroyMasterKey).not.toHaveBeenCalled()
    })

    test.each([
        ['a missing key', new MasterKeyNotFoundError()],
        [
            'a missing key from a duplicated package',
            Object.assign(new Error('not found'), {
                name: 'MasterKeyNotFoundError',
            }),
        ],
        ['a locked Keychain', keychainError('-25308')],
        ['an unavailable Keychain', keychainError('E_KEYSTORE_ACCESS_ERROR')],
        [
            'a copy that may clear',
            new AggregateError(
                [keychainError('E_CRYPTO_FAILED'), keychainError('SOMETHING')],
                'every copy',
            ),
        ],
    ])('keeps the key for %s', async (_label, error) => {
        mocks.readMasterKey.mockRejectedValue(error)

        await expect(discardUnreadableMasterKey()).resolves.toBe(false)

        expect(mocks.destroyMasterKey).not.toHaveBeenCalled()
    })

    test('keeps the key when a record appears during the read', async () => {
        mocks.getAllKeys.mockReturnValueOnce([]).mockReturnValue(['m/a'])
        mocks.readMasterKey.mockRejectedValue(keychainError('E_CRYPTO_FAILED'))

        await expect(discardUnreadableMasterKey()).resolves.toBe(false)

        expect(mocks.destroyMasterKey).not.toHaveBeenCalled()
    })

    test('rejects when the delete rejects', async () => {
        mocks.readMasterKey.mockRejectedValue(keychainError('E_CRYPTO_FAILED'))
        mocks.destroyMasterKey.mockRejectedValue(new Error('delete failed'))

        await expect(discardUnreadableMasterKey()).rejects.toThrow(
            'delete failed',
        )
    })
})
