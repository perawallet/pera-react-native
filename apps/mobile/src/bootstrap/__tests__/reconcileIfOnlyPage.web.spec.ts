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

const mocks = vi.hoisted(() => ({
    isKvInStep: vi.fn(),
    refreshSharedKeys: vi.fn(),
    reconcileAccountsAndKeys: vi.fn(),
    keys: [] as { id: string; type?: string }[],
}))

vi.mock('@perawallet/wallet-extension-platform-chrome', () => ({
    isKvInStep: mocks.isKvInStep,
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    refreshSharedKeys: mocks.refreshSharedKeys,
    getKeystoreStore: () => ({ state: { keys: mocks.keys } }),
}))
vi.mock('@perawallet/wallet-core-accounts', () => ({
    reconcileAccountsAndKeys: mocks.reconcileAccountsAndKeys,
    useAccountsStore: {
        persist: { getOptions: () => ({ name: 'accounts-store' }) },
    },
    useAccountRemovalTombstoneStore: {
        persist: { getOptions: () => ({ name: 'tombstones' }) },
    },
}))
vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-shared')),
    logger: { error: vi.fn() },
}))

import { reconcileIfOnlyPage } from '../reconcileIfOnlyPage.web'

type LockCallback = (lock: object | null) => Promise<unknown>
type LockOptions = { mode?: string; ifAvailable?: boolean }

// One origin's Web Locks: any number of shared holders, or one exclusive one.
const createLocks = () => {
    let shared = 0
    let exclusive: Promise<unknown> | undefined
    const request = async (
        _name: string,
        options: LockOptions,
        callback: LockCallback,
    ) => {
        if (options.mode === 'shared') {
            while (exclusive) await exclusive
            shared++
            return callback({}).finally(() => shared--)
        }
        if (shared > 0 || exclusive) return callback(null)
        const run = callback({})
        exclusive = run
        return run.finally(() => {
            exclusive = undefined
        })
    }
    return { request, sharedCount: () => shared }
}

describe('reconcileIfOnlyPage', () => {
    let locks: ReturnType<typeof createLocks>

    beforeEach(() => {
        locks = createLocks()
        vi.stubGlobal('navigator', { locks })
        mocks.keys = [{ id: 'k1', type: 'ed25519' }]
        mocks.isKvInStep.mockResolvedValue(true)
        mocks.refreshSharedKeys.mockResolvedValue(undefined)
        mocks.reconcileAccountsAndKeys.mockResolvedValue(undefined)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.clearAllMocks()
    })

    it('runs on the keys in storage, then marks the page as open', async () => {
        await reconcileIfOnlyPage(0)

        expect(mocks.isKvInStep).toHaveBeenCalledWith([
            'accounts-store',
            'tombstones',
            'kms-provisional-seeds',
        ])
        expect(
            mocks.refreshSharedKeys.mock.invocationCallOrder[0],
        ).toBeLessThan(
            mocks.reconcileAccountsAndKeys.mock.invocationCallOrder[0],
        )
        expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledExactlyOnceWith({
            undecodableKeyRecordCount: 0,
        })
        expect(locks.sharedCount()).toBe(1)
    })

    it('leaves the pass out while another page is open', async () => {
        await reconcileIfOnlyPage(0)
        await reconcileIfOnlyPage(0)

        expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledOnce()
        expect(locks.sharedCount()).toBe(2)
    })

    it('makes a page that opens during the pass wait for it', async () => {
        let finish: () => void = () => {}
        mocks.reconcileAccountsAndKeys.mockReturnValue(
            new Promise<void>(resolve => {
                finish = resolve
            }),
        )
        const first = reconcileIfOnlyPage(0)
        let isSecondOpen = false
        const second = reconcileIfOnlyPage(0).then(() => {
            isSecondOpen = true
        })
        await vi.waitFor(() =>
            expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledOnce(),
        )
        expect(isSecondOpen).toBe(false)

        finish()
        await Promise.all([first, second])
        expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledOnce()
    })

    it('leaves the pass out when storage holds accounts this page has not read', async () => {
        mocks.isKvInStep.mockResolvedValue(false)

        await reconcileIfOnlyPage(0)

        expect(mocks.reconcileAccountsAndKeys).not.toHaveBeenCalled()
        expect(locks.sharedCount()).toBe(1)
    })

    it('leaves the pass out when the keys cannot be read, and still opens', async () => {
        mocks.refreshSharedKeys.mockRejectedValue(new Error('no database'))

        await reconcileIfOnlyPage(0)

        expect(mocks.reconcileAccountsAndKeys).not.toHaveBeenCalled()
        expect(locks.sharedCount()).toBe(1)
    })

    it('counts the records that could hide a key', async () => {
        mocks.keys = [{ id: 'k1', type: 'ed25519' }, { id: 'k2' }]

        await reconcileIfOnlyPage(2)

        expect(mocks.reconcileAccountsAndKeys).toHaveBeenCalledWith({
            undecodableKeyRecordCount: 3,
        })
    })

    it('leaves the pass out when pages cannot tell each other they are open', async () => {
        vi.stubGlobal('navigator', {})

        await reconcileIfOnlyPage(0)

        expect(mocks.reconcileAccountsAndKeys).not.toHaveBeenCalled()
    })
})
