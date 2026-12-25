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

import { beforeEach, describe, expect, it } from 'vitest'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { VaultUnreadableError } from '../errors'
import { PIN_KDF_PARAMS } from '../slotCrypto'
import { readSlotFile, writeSlotFile, type SlotFile } from '../slotFile'

const STORAGE_KEY = 'pera.vault.slots'

const sealed = { iv: 'aXY=', content: 'Y29udGVudA==' }
const pinSlot = { salt: 'c2FsdA==', kdf: PIN_KDF_PARAMS, sealed }

const minimalFile: SlotFile = {
    v: 1,
    device: sealed,
    pin: null,
    duress: pinSlot,
    duressEnabled: 0,
    biometric: null,
    autofill: null,
    attempts: sealed,
}

const fullFile: SlotFile = {
    ...minimalFile,
    device: null,
    pin: pinSlot,
    duressEnabled: 1,
    biometric: { blob: 'blob', sealed },
    autofill: sealed,
}

const storeRaw = (value: string) =>
    getProvider().keyValueStorage.setItem(STORAGE_KEY, value)

describe('slot file', () => {
    beforeEach(() => {
        getProvider().keyValueStorage.removeItem(STORAGE_KEY)
    })

    it('reads null when nothing is stored', () => {
        expect(readSlotFile()).toBeNull()
    })

    it.each([
        ['empty slots', minimalFile],
        ['every slot filled', fullFile],
    ])('round-trips a file with %s', (_, file) => {
        writeSlotFile(file)

        expect(readSlotFile()).toEqual(file)
    })

    it.each<[string, Record<string, unknown>]>([
        ['an unknown version', { v: 2 }],
        ['a missing duress slot', { duress: undefined }],
        ['a null duress slot', { duress: null }],
        ['a boolean duress flag', { duressEnabled: true }],
        ['an out-of-range duress flag', { duressEnabled: 2 }],
        ['a missing device slot', { device: undefined }],
        ['a truncated sealed value', { attempts: { iv: 'aXY=' } }],
        ['an empty ciphertext', { autofill: { iv: 'aXY=', content: '' } }],
        ['a pin slot without a salt', { pin: { ...pinSlot, salt: undefined } }],
        [
            'an unknown kdf',
            { pin: { ...pinSlot, kdf: { ...PIN_KDF_PARAMS, kind: 'pbkdf2' } } },
        ],
        [
            'a zero kdf cost',
            { pin: { ...pinSlot, kdf: { ...PIN_KDF_PARAMS, timeCost: 0 } } },
        ],
        ['a biometric slot without a blob', { biometric: { sealed } }],
    ])('refuses a file with %s', (_, override) => {
        storeRaw(JSON.stringify({ ...minimalFile, ...override }))

        expect(() => readSlotFile()).toThrow(VaultUnreadableError)
    })

    it.each(['not json', 'null', '[]', ''])('refuses the raw value %j', raw => {
        storeRaw(raw)

        expect(() => readSlotFile()).toThrow(VaultUnreadableError)
    })
})
