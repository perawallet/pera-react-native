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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useDelegatedAccount } from '@perawallet/wallet-core-accounts'
import { accountForType } from '@test-utils/accountCustody'
import { useAlgorandSecurityLabel } from '../useAlgorandSecurityLabel'

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useDelegatedAccount: vi.fn(() => null),
}))

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const ACCOUNT = accountForType('hdWallet', 'HD_ADDR')

const labelFor = () =>
    renderHook(() =>
        useAlgorandSecurityLabel({
            account: ACCOUNT,
            scope: SCOPE,
            onClose: vi.fn(),
        }),
    ).result.current

describe('useAlgorandSecurityLabel', () => {
    beforeEach(() => {
        vi.mocked(useDelegatedAccount).mockReturnValue(null)
    })

    it('labels an Algorand address rekeyed to a quantum account', () => {
        vi.mocked(useDelegatedAccount).mockReturnValue(
            accountForType('quantum'),
        )

        expect(labelFor()).toBe('account_options.quantum_secure_algorand')
        expect(useDelegatedAccount).toHaveBeenCalledWith('HD_ADDR', 'algorand')
    })

    it.each(['standalone', 'hardware', 'hdWallet', 'multisig'] as const)(
        'has no label for a rekey to a %s account',
        kind => {
            vi.mocked(useDelegatedAccount).mockReturnValue(accountForType(kind))

            expect(labelFor()).toBeNull()
        },
    )

    it('has no label when the address is not rekeyed to an account in the wallet', () => {
        expect(labelFor()).toBeNull()
    })
})
