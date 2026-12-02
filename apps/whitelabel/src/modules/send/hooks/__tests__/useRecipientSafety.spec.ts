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

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import {
    addressCodecs,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { truncateAlgorandAddress } from '@perawallet/wallet-core-shared'
import { algorandAddressCodec } from '@packages/chain-algorand/src/accounts/address-codec'
import { createChainProvider } from '@test-utils/chainProvider'
import { useRecipientSafety } from '../useRecipientSafety'
import { useSendStore } from '../useSendStore'

const provider = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider.current,
}))

type FakeAccount = {
    name?: string
    isWatch?: boolean
    chains: Record<string, { address: string }>
}

const mocks = vi.hoisted(() => ({
    accounts: [] as FakeAccount[],
    counterparties: [] as { address: string; hasBeenPaid: boolean }[],
    isCounterpartiesPending: false,
    hasSenderHistory: true,
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAllAccounts: () => mocks.accounts,
    chainAccountOf: (account: FakeAccount, chainId: string) =>
        account.chains[chainId],
    canSignWith: (account: FakeAccount) => !account.isWatch,
}))

vi.mock('@perawallet/wallet-core-transactions', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-transactions')
    >()),
    useTrustedCounterpartiesQuery: () => ({
        data: mocks.counterparties,
        isPending: mocks.isCounterpartiesPending,
        hasSenderHistory: mocks.hasSenderHistory,
    }),
}))

const ALGORAND: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const ETHEREUM: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }

const ALGO_KNOWN = '2SSSXMFNG55PKDGKJB7MLTGIRSIYAXFCJAWSQFD6C3M7L6JLG5NJIBTGAA'
const ALGO_LOOK_ALIKE =
    '2SSSXMBXVWYMJ33BCFI5PED5O7LMFJZWXXSAJCU44W5M4NP4Q5YIJBTGAA'
const EVM_KNOWN = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const EVM_LOOK_ALIKE = '0xF39F000000000000000000000000000000002266'
const EVM_NEW = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'

const render = (recipient: string | undefined, scope: ChainScope) =>
    renderHook(() =>
        useRecipientSafety({ recipient, senderAddress: 'SENDER', scope }),
    )

describe('useRecipientSafety', () => {
    beforeAll(() => {
        provider.current = createChainProvider()
        if (!addressCodecs.has('algorand')) {
            addressCodecs.register(algorandAddressCodec)
        }
    })

    beforeEach(async () => {
        // The unit setup stubs truncation to identity; resemblance needs the real one.
        const actual = await vi.importActual<
            typeof import('@packages/shared/src/utils/addresses')
        >('@packages/shared/src/utils/addresses')
        vi.mocked(truncateAlgorandAddress).mockImplementation(
            actual.truncateAlgorandAddress,
        )
        mocks.accounts = []
        mocks.counterparties = []
        mocks.isCounterpartiesPending = false
        mocks.hasSenderHistory = true
        useSendStore.getState().resetState()
    })

    describe.each([
        ['Algorand', ALGORAND, ALGO_KNOWN, ALGO_LOOK_ALIKE],
        ['an EVM chain', ETHEREUM, EVM_KNOWN, EVM_LOOK_ALIKE],
    ] as const)('on %s', (_, scope, known, lookAlike) => {
        const sources = {
            'own-account': () => {
                mocks.accounts = [
                    {
                        name: 'Main',
                        chains: { [scope.chainId]: { address: known } },
                    },
                ]
            },
            history: () => {
                mocks.counterparties = [{ address: known, hasBeenPaid: true }]
            },
        }

        it.each(Object.keys(sources) as (keyof typeof sources)[])(
            'passes a known %s quietly',
            source => {
                sources[source]()

                const { result } = render(known, scope)

                expect(result.current.assessment).toEqual({
                    kind: 'known',
                    source,
                })
                expect(result.current.isConfirmBlocked).toBe(false)
            },
        )

        it.each(Object.keys(sources) as (keyof typeof sources)[])(
            'blocks a look-alike of a %s until acknowledged',
            source => {
                sources[source]()

                const { result } = render(lookAlike, scope)

                expect(result.current.assessment).toMatchObject({
                    kind: 'look-alike',
                    knownAddress: { address: known, source },
                })
                expect(result.current.isConfirmBlocked).toBe(true)

                act(() => result.current.toggleAcknowledged())

                expect(result.current.isAcknowledged).toBe(true)
                expect(result.current.isConfirmBlocked).toBe(false)
            },
        )
    })

    it('reports a first send without blocking Confirm', () => {
        mocks.counterparties = [{ address: EVM_KNOWN, hasBeenPaid: true }]

        const { result } = render(EVM_NEW, ETHEREUM)

        expect(result.current.assessment).toEqual({ kind: 'first-send' })
        expect(result.current.isConfirmBlocked).toBe(false)
    })

    it('stays quiet about a first send when the sender’s history is missing', () => {
        mocks.hasSenderHistory = false

        const { result } = render(EVM_NEW, ETHEREUM)

        expect(result.current.assessment).toBeUndefined()
    })

    it('holds Confirm while the history is still loading', () => {
        mocks.isCounterpartiesPending = true

        const { result } = render(EVM_NEW, ETHEREUM)

        expect(result.current.isPending).toBe(true)
        expect(result.current.isConfirmBlocked).toBe(true)
    })
})
