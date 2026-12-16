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
import { seedBoot } from './seedEnv'

const ENTRY = {
    username: 'user',
    password: 'abcdef',
    options: { service: 'app-secret' },
}

const load = async () => {
    seedBoot({
        mmkv: { 'mmkv.default': {} },
        keychain: { 'app-secret': ENTRY },
        databaseSql: '',
    })
    const { standInHooks } = await import('../hooks')
    const keychain = await import('../keychain')
    return { standInHooks, ...keychain }
}

describe('keychain stand-in', () => {
    it('dumps the seeded state and serves a read of it', async () => {
        const { keychainState, getGenericPassword } = await load()
        expect(keychainState()).toEqual({ 'app-secret': ENTRY })
        expect(
            await getGenericPassword({ service: 'app-secret' }),
        ).toMatchObject({
            username: 'user',
            password: 'abcdef',
        })
    })

    it('lets the hook fail a read before it is served', async () => {
        const { getGenericPassword, standInHooks } = await load()
        standInHooks.beforeKeychainRead = service => {
            throw Object.assign(new Error(service), { code: '-25308' })
        }
        await expect(
            getGenericPassword({ service: 'app-secret' }),
        ).rejects.toMatchObject({ code: '-25308' })
    })

    it('reports and counts writes, and a failing hook leaves the entry alone', async () => {
        const {
            setGenericPassword,
            resetGenericPassword,
            keychainState,
            standInHooks,
            writeSerial,
        } = await load()
        const seen: unknown[] = []
        standInHooks.beforeWrite = location => seen.push(location)
        const before = writeSerial()
        await setGenericPassword('u', 'p', { service: 'other' })
        await resetGenericPassword({ service: 'other' })
        expect(seen).toEqual([
            { store: 'keychain', service: 'other', op: 'set' },
            { store: 'keychain', service: 'other', op: 'reset' },
        ])
        expect(writeSerial()).toBe(before + 2)

        standInHooks.beforeWrite = () => {
            throw new Error('write fault')
        }
        await expect(
            resetGenericPassword({ service: 'app-secret' }),
        ).rejects.toThrow('write fault')
        expect(keychainState()).toEqual({ 'app-secret': ENTRY })
    })
})
