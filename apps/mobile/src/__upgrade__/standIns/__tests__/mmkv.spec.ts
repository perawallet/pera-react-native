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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { seedBoot } from './seedEnv'

const SEED = {
    mmkv: {
        'mmkv.default': { text: 'hello', flag: true, count: 3 },
        keystore: { 'm/id': { $base64: 'AQID' } },
    },
    keychain: {},
    databaseSql: '',
}

const load = async () => {
    seedBoot(SEED)
    const { standInHooks } = await import('../hooks')
    const mmkv = await import('../mmkv')
    return { standInHooks, ...mmkv }
}

describe('mmkv stand-in', () => {
    afterEach(() => vi.restoreAllMocks())

    it('dumps the seeded state byte for byte', async () => {
        const { mmkvState } = await load()
        expect(mmkvState()).toEqual(SEED.mmkv)
    })

    it('reads seeded values and bytes', async () => {
        const { createMMKV } = await load()
        const store = createMMKV({ id: 'keystore' })
        expect(new Uint8Array(store.getBuffer('m/id')!)).toEqual(
            new Uint8Array([1, 2, 3]),
        )
        expect(createMMKV().getString('text')).toBe('hello')
    })

    it('reports a write to the hook before applying it, and moves the serial after', async () => {
        const { createMMKV, standInHooks, writeSerial } = await load()
        const seen: unknown[] = []
        let presentAtHook: boolean | undefined
        standInHooks.beforeWrite = location => {
            seen.push(location)
            presentAtHook ??= createMMKV().contains('next')
        }
        const store = createMMKV()
        const before = writeSerial()
        store.set('next', 'value')
        store.remove('next')
        expect(presentAtHook).toBe(false)
        expect(seen).toEqual([
            { store: 'mmkv', instance: 'mmkv.default', key: 'next', op: 'set' },
            {
                store: 'mmkv',
                instance: 'mmkv.default',
                key: 'next',
                op: 'remove',
            },
        ])
        expect(writeSerial()).toBe(before + 2)
    })

    it('keeps state unchanged when the hook throws', async () => {
        const { createMMKV, standInHooks, mmkvState, writeSerial } =
            await load()
        standInHooks.beforeWrite = () => {
            throw new Error('write fault')
        }
        const before = writeSerial()
        expect(() => createMMKV().set('x', 'y')).toThrow('write fault')
        expect(mmkvState()).toEqual(SEED.mmkv)
        expect(writeSerial()).toBe(before)
    })
})
