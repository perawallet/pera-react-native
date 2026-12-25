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

import { afterEach, describe, expect, it } from 'vitest'
import { KeystoreLockedError } from '@perawallet/wallet-extension-provider'
import {
    dropMasterKey,
    holdMasterKey,
    isMasterKeyHeld,
    requireMasterKeyCopy,
    whenMasterKeyAvailable,
} from '../sessionMasterKey'

const key = (fill: number) => new Uint8Array(32).fill(fill)

describe('sessionMasterKey', () => {
    afterEach(() => {
        dropMasterKey()
    })

    it('throws KeystoreLockedError before a key is held', () => {
        expect(isMasterKeyHeld()).toBe(false)
        expect(() => requireMasterKeyCopy()).toThrow(KeystoreLockedError)
    })

    it('returns an equal but distinct copy on every call', () => {
        holdMasterKey(key(7))

        const first = requireMasterKeyCopy()
        const second = requireMasterKeyCopy()

        expect(first).toEqual(key(7))
        expect(second).toEqual(key(7))
        expect(first).not.toBe(second)
    })

    it('keeps serving the key after a caller wipes its copy', () => {
        holdMasterKey(key(7))

        requireMasterKeyCopy().fill(0)

        expect(requireMasterKeyCopy()).toEqual(key(7))
    })

    it('zeroes the held key on drop and locks again', () => {
        const held = key(7)
        holdMasterKey(held)

        dropMasterKey()

        expect(held).toEqual(new Uint8Array(32))
        expect(isMasterKeyHeld()).toBe(false)
        expect(() => requireMasterKeyCopy()).toThrow(KeystoreLockedError)
    })

    it('zeroes the previous key when a new one is held', () => {
        const first = key(1)
        holdMasterKey(first)

        holdMasterKey(key(2))

        expect(first).toEqual(new Uint8Array(32))
        expect(requireMasterKeyCopy()).toEqual(key(2))
    })

    it('refuses a key that is not 32 bytes', () => {
        expect(() => holdMasterKey(new Uint8Array(16))).toThrow()
        expect(isMasterKeyHeld()).toBe(false)
    })

    it('resolves at once while a key is held', async () => {
        holdMasterKey(key(7))

        await expect(whenMasterKeyAvailable()).resolves.toBeUndefined()
    })

    it('waits for the next hold while locked', async () => {
        let isResolved = false
        const waiting = whenMasterKeyAvailable().then(() => {
            isResolved = true
        })
        await Promise.resolve()
        expect(isResolved).toBe(false)

        holdMasterKey(key(7))
        await waiting

        expect(isResolved).toBe(true)
    })

    it('keeps a waiter pending across a drop', async () => {
        let isResolved = false
        const waiting = whenMasterKeyAvailable().then(() => {
            isResolved = true
        })

        dropMasterKey()
        await Promise.resolve()
        expect(isResolved).toBe(false)

        holdMasterKey(key(7))
        await waiting
        expect(isResolved).toBe(true)
    })
})
