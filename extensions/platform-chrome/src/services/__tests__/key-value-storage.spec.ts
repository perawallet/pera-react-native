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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createChromeFake, type ChromeFake } from '../../test-utils/chrome'
import { ChromeKeyValueStorageService } from '../key-value-storage'

describe('ChromeKeyValueStorageService', () => {
    let fake: ChromeFake
    let service: ChromeKeyValueStorageService

    beforeEach(() => {
        fake = createChromeFake()
        globalThis.chrome = fake.chrome
        service = new ChromeKeyValueStorageService()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('throws on read before hydrate()', () => {
        expect(() => service.getItem('foo')).toThrow(/hydrate/)
    })

    // The interface is synchronous, so the write is fire-and-forget. Swallowing
    // the rejection would leave the cache serving a value that never reached
    // disk — invisible until a restart.
    it('reports a failed write instead of swallowing it', async () => {
        await service.hydrate()
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {})
        vi.spyOn(fake.chrome.storage.local, 'set').mockRejectedValue(
            new Error('QUOTA_BYTES quota exceeded'),
        )

        service.setItem('foo', 'super-secret-value')
        await vi.waitFor(() => expect(consoleError).toHaveBeenCalled())

        const logged = JSON.stringify(consoleError.mock.calls)
        expect(logged).toContain('kv:foo')
        // The persisted query cache lives under this prefix; values must never
        // reach logs or telemetry.
        expect(logged).not.toContain('super-secret-value')
    })

    it('reports a failed delete instead of swallowing it', async () => {
        await service.hydrate()
        const consoleError = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {})
        vi.spyOn(fake.chrome.storage.local, 'remove').mockRejectedValue(
            new Error('storage unavailable'),
        )

        service.removeItem('foo')
        await vi.waitFor(() => expect(consoleError).toHaveBeenCalled())

        expect(JSON.stringify(consoleError.mock.calls)).toContain('kv:foo')
    })

    it('round-trips items synchronously after hydrate', async () => {
        await service.hydrate()
        service.setItem('foo', 'bar')
        expect(service.getItem('foo')).toBe('bar')
        expect(service.getItem('missing')).toBeNull()
    })

    it('write-throughs to chrome.storage.local under the kv: prefix', async () => {
        await service.hydrate()
        service.setItem('foo', 'bar')
        expect(fake.data.get('kv:foo')).toBe('bar')
        service.removeItem('foo')
        expect(fake.data.has('kv:foo')).toBe(false)
        expect(service.getItem('foo')).toBeNull()
    })

    it('hydrates existing kv: entries and ignores foreign keys', async () => {
        fake.data.set('kv:existing', 'value')
        fake.data.set('device:installation-id', 'not-kv')
        await service.hydrate()
        expect(service.getItem('existing')).toBe('value')
        expect(service.getAllKeys()).toEqual(['existing'])
    })

    it('applies changes from other extension contexts via onChanged', async () => {
        await service.hydrate()
        fake.emitExternalChange('kv:remote', 'from-elsewhere')
        expect(service.getItem('remote')).toBe('from-elsewhere')
    })

    describe('onExternalChange', () => {
        it('names the key another context wrote, after the new value is readable', async () => {
            await service.hydrate()
            const seen: [string, string | null][] = []
            service.onExternalChange(key =>
                seen.push([key, service.getItem(key)]),
            )

            fake.emitExternalChange('kv:remote', 'from-elsewhere')

            expect(seen).toEqual([['remote', 'from-elsewhere']])
        })

        it('stays silent for its own writes', async () => {
            await service.hydrate()
            const listener = vi.fn()
            service.onExternalChange(listener)

            service.setItem('own', 'v1')
            service.setItem('own', 'v2')
            service.removeItem('own')
            await Promise.resolve()

            expect(listener).not.toHaveBeenCalled()
        })

        it('keeps the newest own value when the echo of an older one arrives late', async () => {
            await service.hydrate()
            const listener = vi.fn()
            service.onExternalChange(listener)
            vi.spyOn(fake.chrome.storage.local, 'set').mockImplementation(
                () => new Promise<void>(() => {}),
            )
            service.setItem('own', 'v1')
            service.setItem('own', 'v2')

            fake.emitExternalChange('kv:own', 'v1')

            expect(service.getItem('own')).toBe('v2')
            expect(listener).not.toHaveBeenCalled()
        })

        it('keeps its own value over a foreign one written before it', async () => {
            await service.hydrate()
            const listener = vi.fn()
            service.onExternalChange(listener)
            let finishWrite = (): void => {}
            vi.spyOn(fake.chrome.storage.local, 'set').mockImplementation(
                () =>
                    new Promise<void>(resolve => {
                        finishWrite = resolve
                    }),
            )
            service.setItem('own', 'mine')

            fake.emitExternalChange('kv:own', 'theirs')
            fake.emitExternalChange('kv:own', 'mine')
            finishWrite()
            await new Promise(resolve => setTimeout(resolve, 0))

            expect(service.getItem('own')).toBe('mine')
            expect(listener).not.toHaveBeenCalled()
        })

        it('adopts a foreign value that outlived a write of its own that changed nothing', async () => {
            await service.hydrate()
            service.setItem('own', 'same')
            await Promise.resolve()
            const listener = vi.fn()
            service.onExternalChange(listener)
            let finishWrite = (): void => {}
            // Chrome fires no event for a write that changes nothing.
            vi.spyOn(fake.chrome.storage.local, 'set').mockImplementation(
                () =>
                    new Promise<void>(resolve => {
                        finishWrite = resolve
                    }),
            )
            service.setItem('own', 'same')

            fake.emitExternalChange('kv:own', 'theirs')
            finishWrite()

            await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce())
            expect(service.getItem('own')).toBe('theirs')
        })

        it('stops after unsubscribing', async () => {
            await service.hydrate()
            const listener = vi.fn()
            const stop = service.onExternalChange(listener)

            stop()
            fake.emitExternalChange('kv:remote', 'x')

            expect(listener).not.toHaveBeenCalled()
        })
    })

    it('serializes and parses JSON values', async () => {
        await service.hydrate()
        service.setJSON('obj', { a: 1 })
        expect(service.getJSON<{ a: number }>('obj')).toEqual({ a: 1 })
        expect(service.getJSON('missing')).toBeNull()
    })

    it('returns null for corrupt JSON values (RN driver parity)', async () => {
        await service.hydrate()
        service.setItem('corrupt', 'not-json{')
        expect(service.getJSON('corrupt')).toBeNull()
    })

    it('hydrate() is idempotent and never double-registers the listener', async () => {
        await service.hydrate()
        await service.hydrate()
        fake.emitExternalChange('kv:once', 'v1')
        expect(service.getItem('once')).toBe('v1')
        service.setItem('counted', 'v2')
        expect(service.getAllKeys().sort()).toEqual(['counted', 'once'])
    })
})
