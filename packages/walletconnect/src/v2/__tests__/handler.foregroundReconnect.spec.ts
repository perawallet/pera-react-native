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
import { MemoryKeyValueStorage } from '@perawallet/wallet-extension-platform/test-utils'
import { memoryStore } from '@perawallet/wallet-core-connections/testing'
import { logger } from '@perawallet/wallet-core-shared'
import type { WalletKitFactory } from '../client'
import { createWalletConnectV2Handler } from '../handler'
import {
    createFakeWalletKit,
    flush,
    makeSession,
    TOPIC,
    type FakeWalletKit,
} from './fakeWalletKit'

const lifecycle = vi.hoisted(() => ({
    listeners: new Set<(next: string) => void>(),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
        appLifecycle: {
            getCurrentState: () => 'active',
            addChangeListener: (listener: (next: string) => void) => {
                lifecycle.listeners.add(listener)
                return () => lifecycle.listeners.delete(listener)
            },
        },
        deviceInfo: { getDevicePlatform: () => 'android' },
    }),
}))

const comeToForeground = (): void => {
    for (const listener of [...lifecycle.listeners]) {
        listener('background')
        listener('active')
    }
}

const makeContext = () => ({
    store: memoryStore(),
    onProposal: vi.fn(),
    onMessage: vi.fn(),
    onDisconnected: vi.fn(),
    onRequestExpired: vi.fn(),
    onRequestWithdrawn: vi.fn(),
    onError: vi.fn(),
})

const bootHandler = async (...walletKits: FakeWalletKit[]) => {
    const createWalletKit = vi.fn<WalletKitFactory>()
    for (const walletKit of walletKits) {
        createWalletKit.mockResolvedValueOnce(walletKit)
    }
    const handler = createWalletConnectV2Handler({
        getNetworkId: () => 'mainnet',
        isDappConnectEnabled: () => true,
        projectId: 'a-reown-project-id',
        keyValueStorage: new MemoryKeyValueStorage(),
        createWalletKit,
    })
    await handler.initialize(makeContext())
    await handler.restore()
    return handler
}

describe('v2 relay reconnect on foreground', () => {
    beforeEach(() => {
        lifecycle.listeners.clear()
        vi.restoreAllMocks()
    })

    it('restarts the relay transport when it is down', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        await bootHandler(walletKit)
        walletKit.setRelayConnected(false)

        comeToForeground()
        await flush()

        expect(walletKit.restartTransport).toHaveBeenCalledOnce()
    })

    it('leaves a live relay alone', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        await bootHandler(walletKit)

        comeToForeground()
        await flush()

        expect(walletKit.restartTransport).not.toHaveBeenCalled()
    })

    it('shares one restart between foreground edges that land while it runs', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        let finish = (): void => {}
        walletKit.restartTransport.mockImplementation(
            () => new Promise<void>(resolve => (finish = resolve)),
        )
        await bootHandler(walletKit)
        walletKit.setRelayConnected(false)

        comeToForeground()
        comeToForeground()
        finish()
        await flush()

        expect(walletKit.restartTransport).toHaveBeenCalledOnce()
    })

    it('logs a failed restart and tries again on the next edge', async () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.restartTransport.mockRejectedValueOnce(new Error('offline'))
        await bootHandler(walletKit)
        walletKit.setRelayConnected(false)

        comeToForeground()
        await flush()
        comeToForeground()
        await flush()

        expect(warn).toHaveBeenCalledWith(
            '[WC v2] relay reconnect failed',
            expect.anything(),
        )
        expect(walletKit.restartTransport).toHaveBeenCalledTimes(2)
    })

    it('stops reconnecting after teardown', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const handler = await bootHandler(walletKit)
        walletKit.setRelayConnected(false)

        await handler.teardown()
        comeToForeground()
        await flush()

        expect(walletKit.restartTransport).not.toHaveBeenCalled()
    })

    it('moves the sweep to the new client on a second initialize', async () => {
        const first = createFakeWalletKit({ [TOPIC]: makeSession() })
        const second = createFakeWalletKit({ [TOPIC]: makeSession() })
        const handler = await bootHandler(first, second)
        await handler.teardown()
        await handler.initialize(makeContext())
        await handler.restore()
        first.setRelayConnected(false)
        second.setRelayConnected(false)

        comeToForeground()
        await flush()

        expect(first.restartTransport).not.toHaveBeenCalled()
        expect(second.restartTransport).toHaveBeenCalledOnce()
    })
})
