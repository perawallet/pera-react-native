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

import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    useAllAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useWatchSummaryContext } from '../useWatchSummaryContext'

vi.mock('@hooks/useCapableChainIds', () => ({
    useCapableChainId: () => 'algorand',
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string) => key,
        currentLanguage: 'de',
    }),
}))

describe('useWatchSummaryContext', () => {
    it('builds the context the summaries are made from', () => {
        const account = {
            id: 'a',
            custody: { kind: 'local', seed: null },
            chains: { algorand: { address: 'ADDR' } },
        } as WalletAccount
        vi.mocked(useAllAccounts).mockReturnValue([account])

        const { result } = renderHook(() => useWatchSummaryContext(true))

        expect(result.current).toEqual({
            accounts: [account],
            contacts: [],
            fallbackMultisigChainId: 'algorand',
            strings: {
                sharedAccountRequest: 'watch.shared_account_request',
                dappRequest: 'watch.dapp_request',
            },
            locale: 'de',
            isPrivacyMode: true,
        })
    })
})
