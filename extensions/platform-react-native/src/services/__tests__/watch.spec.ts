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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WatchActionEvent } from '@perawallet/wallet-extension-platform'
import { RNWatchService } from '../watch'

const nativeWatchMock = vi.hoisted(() => ({
    current: null as Record<string, ReturnType<typeof vi.fn>> | null,
}))

vi.mock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
        name === 'PeraWatch' ? nativeWatchMock.current : null,
}))

const QR = { key: 'acct-1', payload: 'algorand://ADDR' }
const IMAGE = { key: '286018494', url: 'https://example.com/a.png' }

describe('RNWatchService', () => {
    beforeEach(() => {
        nativeWatchMock.current = null
    })

    it('forwards pushState to the native module', async () => {
        const pushState = vi.fn().mockResolvedValue(undefined)
        nativeWatchMock.current = { pushState }
        const service = new RNWatchService()

        await service.pushState('{"v":1}')

        expect(pushState).toHaveBeenCalledWith('{"v":1}')
    })

    it('passes the remaining calls through to the native module', async () => {
        const native = {
            clearState: vi.fn().mockResolvedValue(undefined),
            syncQrCodes: vi.fn().mockResolvedValue(undefined),
            syncImages: vi.fn().mockResolvedValue(undefined),
            respond: vi.fn().mockResolvedValue(undefined),
        }
        nativeWatchMock.current = native
        const service = new RNWatchService()

        await service.clearState()
        await service.syncQrCodes([QR])
        await service.syncImages([IMAGE])
        await service.respond('a1', '{"ok":true}')

        expect(native.clearState).toHaveBeenCalledOnce()
        expect(native.syncQrCodes).toHaveBeenCalledWith([QR])
        expect(native.syncImages).toHaveBeenCalledWith([IMAGE])
        expect(native.respond).toHaveBeenCalledWith('a1', '{"ok":true}')
    })

    it('delivers onWatchAction events, with their arrival time, to listeners and unsubscribes', () => {
        const remove = vi.fn()
        let emit: ((event: WatchActionEvent) => void) | undefined
        nativeWatchMock.current = {
            addListener: vi.fn(
                (
                    _event: string,
                    listener: (event: WatchActionEvent) => void,
                ) => {
                    emit = listener
                    return { remove }
                },
            ),
        }
        const listener = vi.fn()
        const service = new RNWatchService()

        const unsubscribe = service.onAction(listener)
        emit?.({ actionId: 'a1', body: '{}', receivedAt: 1_700_000_000_000 })
        unsubscribe()

        expect(nativeWatchMock.current.addListener).toHaveBeenCalledWith(
            'onWatchAction',
            expect.any(Function),
        )
        expect(listener).toHaveBeenCalledWith({
            actionId: 'a1',
            body: '{}',
            receivedAt: 1_700_000_000_000,
        })
        expect(remove).toHaveBeenCalledOnce()
    })

    it('is supported only where the native module is linked', () => {
        const service = new RNWatchService()

        expect(service.isSupported()).toBe(false)
        nativeWatchMock.current = {}
        expect(service.isSupported()).toBe(true)
    })

    it('no-ops without the native module', async () => {
        const service = new RNWatchService()

        await expect(service.pushState('{}')).resolves.toBeUndefined()
        await expect(service.clearState()).resolves.toBeUndefined()
        await expect(service.syncQrCodes([QR])).resolves.toBeUndefined()
        await expect(service.syncImages([IMAGE])).resolves.toBeUndefined()
        await expect(service.respond('a1', '{}')).resolves.toBeUndefined()
        const unsubscribe = service.onAction(vi.fn())
        expect(unsubscribe).toBeTypeOf('function')
        expect(() => unsubscribe()).not.toThrow()
    })

    it('swallows native errors so a watch hiccup never reaches the app', async () => {
        nativeWatchMock.current = {
            pushState: vi.fn().mockRejectedValue(new Error('boom')),
            clearState: vi.fn().mockRejectedValue(new Error('boom')),
            syncQrCodes: vi.fn().mockRejectedValue(new Error('boom')),
            syncImages: vi.fn().mockRejectedValue(new Error('boom')),
            respond: vi.fn().mockRejectedValue(new Error('boom')),
        }
        const service = new RNWatchService()

        await expect(service.pushState('{}')).resolves.toBeUndefined()
        await expect(service.clearState()).resolves.toBeUndefined()
        await expect(service.syncQrCodes([QR])).resolves.toBeUndefined()
        await expect(service.syncImages([IMAGE])).resolves.toBeUndefined()
        await expect(service.respond('a1', '{}')).resolves.toBeUndefined()
    })
})
