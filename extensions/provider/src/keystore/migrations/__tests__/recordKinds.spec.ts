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

import { describe, expect, it } from 'vitest'
import type { Canary13Record } from '../canary13'
import {
    isEntropyRecord,
    isHdRoot,
    isPasskeyCredentialRecord,
    secretKindOf,
    soleOwnMaterial,
} from '../recordKinds'

const record = (fields: Record<string, unknown>): Canary13Record =>
    ({ id: 'r', type: 'secret-key', metadata: {}, ...fields }) as never

describe('recordKinds', () => {
    it('treats a bip39 seed as an HD root and an algo25 seed as not one', () => {
        const bip39 = record({ type: 'seed', metadata: { scheme: 'bip39' } })
        const algo25 = record({ type: 'seed', metadata: { scheme: 'algo25' } })

        expect(isHdRoot(bip39)).toBe(true)
        expect(isHdRoot(algo25)).toBe(false)
    })

    it('recognises an entropy record only with a parent', () => {
        const withParent = record({
            metadata: { entropyKey: true, parentKeyId: 'root' },
        })
        const orphan = record({ metadata: { entropyKey: true } })

        expect(isEntropyRecord(withParent)).toBe(true)
        expect(isEntropyRecord(orphan)).toBe(false)
    })

    describe('soleOwnMaterial', () => {
        it('returns the top-level privateKey when it is the only secret', () => {
            const privateKey = new Uint8Array(32).fill(1)

            expect(soleOwnMaterial(record({ privateKey }), 'r')).toBe(
                privateKey,
            )
        })

        it('returns undefined when a second secret is present', () => {
            const stranded = record({
                privateKey: new Uint8Array(32).fill(1),
                seed: new Uint8Array(32).fill(2),
            })

            expect(soleOwnMaterial(stranded, 'r')).toBeUndefined()
        })

        it('returns undefined when there is no own material', () => {
            expect(soleOwnMaterial(record({}), 'r')).toBeUndefined()
        })
    })

    it('flags a record carrying privateKeyEnc as a passkey credential', () => {
        expect(isPasskeyCredentialRecord(record({ privateKeyEnc: 'x' }))).toBe(
            true,
        )
        expect(isPasskeyCredentialRecord(record({}))).toBe(false)
    })

    it('maps records onto secret kinds', () => {
        expect(secretKindOf(record({ privateKeyEnc: 'x' }))).toBe(
            'passkey-credential',
        )
        expect(secretKindOf(record({ type: 'seed' }))).toBe('seed')
        expect(secretKindOf(record({ type: 'ed25519' }))).toBe('signing-key')
    })
})
