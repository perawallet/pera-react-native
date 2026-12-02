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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Linking } from 'react-native'

const mocks = vi.hoisted(() => ({
    navigation: { goBack: vi.fn() },
    route: {
        params: { chainId: 'algorand', txId: 'TX2', assetId: '0' } as {
            chainId: string
            txId: string
            assetId?: string
        },
    },
    activity: {
        rows: [{ txId: 'TX1' }, { txId: 'TX2' }],
        isLoading: false,
        feeds: [],
    } as Record<string, unknown>,
    useActivity: vi.fn(),
    transactionUrl: vi.fn(),
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
    useRoute: () => mocks.route,
}))

vi.mock('../../../hooks/useActivity', () => ({
    useActivity: mocks.useActivity,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
    getChainDescriptor: () => ({
        explorer: { transactionUrl: mocks.transactionUrl },
    }),
}))

import { useTransactionDetailScreen } from '../useTransactionDetailScreen'

describe('useTransactionDetailScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.useActivity.mockReturnValue(mocks.activity)
        vi.mocked(Linking.openURL).mockResolvedValue(true)
        mocks.transactionUrl.mockReturnValue('https://explorer.test/tx/TX2')
    })

    it('reads the row from the history it was opened from', () => {
        const { result } = renderHook(() => useTransactionDetailScreen())

        expect(mocks.useActivity).toHaveBeenCalledWith({
            chainId: 'algorand',
            assetId: '0',
        })
        expect(result.current.row).toEqual({ txId: 'TX2' })
    })

    it("opens the chain explorer's page for the transaction on its network", () => {
        const { result } = renderHook(() => useTransactionDetailScreen())

        act(() => result.current.openExplorer?.())

        expect(mocks.transactionUrl).toHaveBeenCalledWith('mainnet', 'TX2')
        expect(Linking.openURL).toHaveBeenCalledWith(
            'https://explorer.test/tx/TX2',
        )
    })

    it('offers no explorer link on a network without an explorer', () => {
        mocks.transactionUrl.mockReturnValue(undefined)

        const { result } = renderHook(() => useTransactionDetailScreen())

        expect(result.current.openExplorer).toBeUndefined()
    })
})
