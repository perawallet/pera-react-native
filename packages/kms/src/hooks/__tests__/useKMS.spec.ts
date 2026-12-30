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

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { Key } from '@algorandfoundation/keystore-core'
import { SeedScheme } from '../../constants'

let keys: Key[]
const listeners = new Set<() => void>()

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: () => ({
        get state() {
            return { keys, status: 'idle' as const }
        },
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return { unsubscribe: () => listeners.delete(listener) }
        },
    }),
}))

import { kmsCore } from '../../core/kmsCore'
import { useKMS } from '../useKMS'

const LOOKUPS = ['getKey', 'getKeyOrThrow', 'seedIdOf'] as const

const seed = (id: string): Key => ({
    id,
    type: 'seed',
    algorithm: 'raw',
    extractable: true,
    metadata: { scheme: SeedScheme.Bip39, pera: {} },
})

const child = (id: string, parentKeyId: string): Key => ({
    id,
    type: 'ed25519',
    algorithm: 'EdDSA',
    extractable: false,
    metadata: { parentKeyId },
})

// As the keystore store does: a new array, then the subscribers.
const writeKeys = (next: Key[]) => {
    keys = next
    for (const listener of listeners) listener()
}

const noAnchors = () => new Set<string>()

describe('useKMS', () => {
    beforeEach(() => {
        keys = [seed('hd-1'), child('c-1', 'hd-1')]
        listeners.clear()
    })
    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('returns nothing but `keys` that is not on kmsCore', () => {
        const { result } = renderHook(() =>
            useKMS({ getPasskeyAnchorSeedIds: noAnchors }),
        )
        const bound = new Set<string>([...LOOKUPS, 'removeKeyAndChildren'])

        for (const [name, value] of Object.entries(result.current)) {
            if (name === 'keys') continue
            expect(kmsCore).toHaveProperty(name)
            if (bound.has(name)) continue
            expect(value).toBe(kmsCore[name as keyof typeof kmsCore])
        }
    })

    test('`keys` holds the seeds only and follows the store', () => {
        const { result } = renderHook(() => useKMS())
        expect([...result.current.keys.keys()]).toEqual(['hd-1'])

        act(() => writeKeys([...keys, seed('hd-2')]))

        expect([...result.current.keys.keys()]).toEqual(['hd-1', 'hd-2'])
    })

    test('the lookups answer from the keystore', () => {
        const { result } = renderHook(() => useKMS())

        expect(result.current.getKey('c-1')?.id).toBe('c-1')
        expect(result.current.getKeyOrThrow('hd-1').id).toBe('hd-1')
        expect(result.current.seedIdOf('c-1')).toBe('hd-1')
    })

    test('the lookups keep their identity until the store changes', () => {
        const { result, rerender } = renderHook(() => useKMS())
        const first = result.current

        rerender()
        for (const name of LOOKUPS) {
            expect(result.current[name]).toBe(first[name])
        }

        act(() => writeKeys([...keys, seed('hd-2')]))
        for (const name of LOOKUPS) {
            expect(result.current[name]).not.toBe(first[name])
        }
    })

    test('finds a key created after the render from the same callback', () => {
        const { result } = renderHook(() => useKMS())
        const { getKey, seedIdOf } = result.current

        keys = [...keys, child('c-2', 'hd-1')]

        expect(getKey('c-2')?.id).toBe('c-2')
        expect(seedIdOf('c-2')).toBe('hd-1')
    })

    test('removeKeyAndChildren passes the anchor resolver to the core', async () => {
        const remove = vi
            .spyOn(kmsCore, 'removeKeyAndChildren')
            .mockResolvedValue(undefined)
        const { result } = renderHook(() =>
            useKMS({ getPasskeyAnchorSeedIds: noAnchors }),
        )

        await result.current.removeKeyAndChildren('hd-1')

        expect(remove).toHaveBeenCalledExactlyOnceWith('hd-1', noAnchors)
    })

    // The types hide it, but a caller that reaches it anyway must not let the
    // passkey main key move to an unvetted seed.
    test('without a resolver no seed can inherit the passkey main key', async () => {
        const remove = vi
            .spyOn(kmsCore, 'removeKeyAndChildren')
            .mockResolvedValue(undefined)
        const { result } = renderHook(() => useKMS())
        const hidden = result.current as unknown as {
            removeKeyAndChildren: (rootKeyId: string) => Promise<void>
        }

        await hidden.removeKeyAndChildren('hd-1')

        const [, getAnchors] = remove.mock.calls[0]
        expect(getAnchors(keys)).toEqual(new Set())
    })
})
