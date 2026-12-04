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
import { renderHook } from '@testing-library/react'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { usePqeTransfersRow } from '../usePqeTransfersRow'

const mocks = vi.hoisted(() => ({
    activity: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-pq-enterprise', () => ({
    usePqeActivityQuery: mocks.activity,
}))
vi.mock('@react-navigation/native', async importOriginal => ({
    ...(await importOriginal<object>()),
    useNavigation: () => ({ navigate: vi.fn() }),
}))

const pqeAccount = {
    id: 'acc_1',
    custody: { kind: 'pqEnterprise', walletId: 'wal_1' },
    chains: {},
} as unknown as WalletAccount
const localAccount = {
    id: 'acc_2',
    custody: { kind: 'local', seed: null },
    chains: {},
} as unknown as WalletAccount

describe('usePqeTransfersRow', () => {
    beforeEach(() => {
        mocks.activity.mockReset().mockReturnValue({
            pending: [{}, {}],
            transfers: [],
            isLoading: false,
        })
    })

    it("counts the PQ Enterprise wallet's transfers waiting for approval", () => {
        const { result } = renderHook(() => usePqeTransfersRow(pqeAccount))

        expect(mocks.activity).toHaveBeenCalledWith('wal_1')
        expect(result.current).toMatchObject({
            isVisible: true,
            pendingCount: 2,
        })
    })

    it('stays hidden, and queries nothing, for any other account', () => {
        const { result } = renderHook(() => usePqeTransfersRow(localAccount))

        expect(mocks.activity).toHaveBeenCalledWith(undefined)
        expect(result.current.isVisible).toBe(false)
    })
})
