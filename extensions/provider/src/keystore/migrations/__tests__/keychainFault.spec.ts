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

import { describe, expect, it, vi } from 'vitest'

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    MasterKeyNotFoundError: class MasterKeyNotFoundError extends Error {},
}))

import { MasterKeyNotFoundError } from '@algorandfoundation/react-native-keystore'
import {
    masterKeyCopyFaults,
    masterKeyDeferReason,
    masterKeyReadReason,
} from '../keychainFault'

const keychainError = (code: string): Error =>
    Object.assign(new Error('raw keychain message'), { code })

describe('masterKeyCopyFaults', () => {
    it.each([
        ['-25308', 'locked'],
        ['-128', 'locked'],
        ['-25293', 'locked'],
        ['-34018', 'unavailable'],
        ['-25243', 'unavailable'],
        ['-25291', 'unavailable'],
        ['-26275', 'corrupt'],
        ['E_CRYPTO_FAILED', 'undecryptable'],
        ['E_KEYSTORE_ACCESS_ERROR', 'unavailable'],
    ])('maps Keychain code %s to %s', (code, fault) => {
        expect(masterKeyCopyFaults(keychainError(code))).toEqual([fault])
    })

    it('maps a missing key and an unknown error', () => {
        expect(masterKeyCopyFaults(new MasterKeyNotFoundError())).toEqual([
            'missing',
        ])
        expect(masterKeyCopyFaults(new Error('boom'))).toEqual(['unknown'])
    })

    it('gives one fault per copy of an AggregateError', () => {
        const error = new AggregateError(
            [keychainError('-25308'), new MasterKeyNotFoundError()],
            'every copy failed',
        )

        expect(masterKeyCopyFaults(error)).toEqual(['locked', 'missing'])
    })
})

describe('masterKeyReadReason', () => {
    it('prefers locked, then the first fault that is not missing', () => {
        expect(masterKeyReadReason(['unavailable', 'locked'])).toBe('locked')
        expect(masterKeyReadReason(['missing', 'corrupt'])).toBe('corrupt')
        expect(masterKeyReadReason(['missing'])).toBe('unknown')
    })
})

describe('masterKeyDeferReason', () => {
    it('reports a missing key as undecryptable', () => {
        expect(masterKeyDeferReason(new MasterKeyNotFoundError())).toBe(
            'undecryptable',
        )
    })

    it('reports a locked Keychain as locked', () => {
        expect(masterKeyDeferReason(keychainError('-25308'))).toBe('locked')
    })
})
