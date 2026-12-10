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

import { describe, expect, test, vi } from 'vitest'
import type { ReactNativeKeyStore } from '@algorandfoundation/react-native-keystore'
import { createRebuildableKeystore } from '../rebuildableKeystore'

type FakeEngine = { ready: Promise<unknown>; label: string; sign: () => string }

const engineWith = (label: string, ready: Promise<unknown>): FakeEngine => {
    // Mirrors the real engine, which keeps an un-awaited rejection handled.
    ready.catch(() => {})
    return { ready, label, sign: () => label }
}

const asKeystore = (engine: FakeEngine) =>
    engine as unknown as ReactNativeKeyStore

describe('createRebuildableKeystore', () => {
    test('forwards reads, calls and `in` to the current engine', () => {
        const build = vi.fn(() =>
            asKeystore(engineWith('first', Promise.resolve())),
        )

        const { keystore } = createRebuildableKeystore(build)

        const view = keystore as unknown as FakeEngine
        expect(view.label).toBe('first')
        expect(view.sign()).toBe('first')
        expect('sign' in keystore).toBe(true)
        expect('missing' in keystore).toBe(false)
        expect(Object.keys(keystore).sort()).toEqual(['label', 'ready', 'sign'])
    })

    test('lets a spy installed on the facade reach the engine', () => {
        const { keystore } = createRebuildableKeystore(() =>
            asKeystore(engineWith('first', Promise.resolve())),
        )
        const view = keystore as unknown as FakeEngine

        const spy = vi.spyOn(view, 'sign').mockReturnValue('spied')

        expect(view.sign()).toBe('spied')
        spy.mockRestore()
        expect(view.sign()).toBe('first')
    })

    test('does not rebuild while ready is pending or resolved', async () => {
        let resolveReady: () => void = () => {}
        const build = vi.fn(() =>
            asKeystore(
                engineWith(
                    'first',
                    new Promise<void>(resolve => {
                        resolveReady = resolve
                    }),
                ),
            ),
        )
        const { keystore, rebuildIfFailed } = createRebuildableKeystore(build)

        expect(rebuildIfFailed()).toBe(false)
        resolveReady()
        await keystore.ready
        expect(rebuildIfFailed()).toBe(false)

        expect(build).toHaveBeenCalledTimes(1)
    })

    test('rebuilds after ready rejects, and the facade follows the new engine', async () => {
        const engines = [
            engineWith('first', Promise.reject(new Error('init failed'))),
            engineWith('second', Promise.resolve()),
        ]
        const build = vi.fn(() => asKeystore(engines.shift()!))
        const { keystore, rebuildIfFailed } = createRebuildableKeystore(build)
        await expect(keystore.ready).rejects.toThrow('init failed')

        const rebuilt = rebuildIfFailed()

        expect(rebuilt).toBe(true)
        await expect(keystore.ready).resolves.toBeUndefined()
        expect((keystore as unknown as FakeEngine).label).toBe('second')
        expect(rebuildIfFailed()).toBe(false)
    })

    test('rebuilds again when the rebuilt engine also fails', async () => {
        const engines = [
            engineWith('first', Promise.reject(new Error('first failed'))),
            engineWith('second', Promise.reject(new Error('second failed'))),
            engineWith('third', Promise.resolve()),
        ]
        const build = vi.fn(() => asKeystore(engines.shift()!))
        const { keystore, rebuildIfFailed } = createRebuildableKeystore(build)
        await expect(keystore.ready).rejects.toThrow('first failed')
        rebuildIfFailed()
        await expect(keystore.ready).rejects.toThrow('second failed')

        expect(rebuildIfFailed()).toBe(true)

        await expect(keystore.ready).resolves.toBeUndefined()
        expect(build).toHaveBeenCalledTimes(3)
    })
})
