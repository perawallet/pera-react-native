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
    isMasterKeyReadError,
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

    it('maps an error only named MasterKeyNotFoundError to missing', () => {
        const error = Object.assign(new Error('from another copy'), {
            name: 'MasterKeyNotFoundError',
        })

        expect(masterKeyCopyFaults(error)).toEqual(['missing'])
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

describe('isMasterKeyReadError', () => {
    it.each([
        ['a Keychain crypto failure', keychainError('E_CRYPTO_FAILED')],
        ['a missing key', new MasterKeyNotFoundError()],
        [
            'an error only named MasterKeyNotFoundError',
            Object.assign(new Error('x'), { name: 'MasterKeyNotFoundError' }),
        ],
        [
            'an AggregateError of Keychain errors',
            new AggregateError(
                [keychainError('E_CRYPTO_FAILED'), keychainError('-25308')],
                'every copy failed',
            ),
        ],
    ])('is true for %s', (_label, error) => {
        expect(isMasterKeyReadError(error)).toBe(true)
    })

    it.each([
        ['a plain Error', new Error('boom')],
        ['a non-error', 'boom'],
        ['undefined', undefined],
    ])('is false for %s', (_label, error) => {
        expect(isMasterKeyReadError(error)).toBe(false)
    })
})
