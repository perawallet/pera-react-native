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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import {
    registerAlgorandAccountsAdapter,
    registerAlgorandMultisigAdapter,
} from '@test-utils/algorandAccountsAdapter'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { holdKeys, loseHeldKeys } from '@test-utils/heldKeys'
import { multisigChainAdapters } from '@perawallet/wallet-core-multisig'
import { ETHEREUM_CHAIN_ID } from '@test-utils/chain-fixtures'
import { useAddParticipantContent } from '../useAddParticipantContent'

const ALGORAND_SCOPE: ChainScope = { chainId: 'algorand', networkId: 'testnet' }
const ETHEREUM_SCOPE: ChainScope = {
    chainId: ETHEREUM_CHAIN_ID,
    networkId: 'sepolia',
}

const LOCAL_ALGO_ADDR = 'A'.repeat(58)
const LOCAL_WATCH_ADDR = 'W'.repeat(58)
const LOCAL_QUANTUM_ADDR = 'Q'.repeat(58)
const LOCAL_MULTISIG_ADDR = 'S'.repeat(58)
const CONTACT_ADDR =
    'AEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEA5RCDXMI'
const EXTERNAL_ADDR =
    'AMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMB5DBBASI'
// Off the Ed25519 curve, as every quantum address is.
const UNSIGNABLE_ADDR =
    'AIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBMXPWWNQ'
const MULTISIG_ADDR = 'M'.repeat(58)

const { mockErrorToast } = vi.hoisted(() => ({ mockErrorToast: vi.fn() }))
const { mockResolve } = vi.hoisted(() => ({ mockResolve: vi.fn() }))
const { mockDismiss } = vi.hoisted(() => ({ mockDismiss: vi.fn() }))
const { mockMultisigQuery } = vi.hoisted(() => ({
    mockMultisigQuery: vi.fn(),
}))

const multisigCheckState: {
    data: { isMultisig: boolean } | undefined
    isFetching: boolean
    isSuccess: boolean
} = { data: undefined, isFetching: false, isSuccess: true }

vi.mock('@hooks/useLanguage')

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mockErrorToast }),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetResult: () => ({
        resolve: mockResolve,
        dismiss: mockDismiss,
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-accounts')
    >('@perawallet/wallet-core-accounts')
    return {
        ...actual,
        useAllAccounts: () => [
            {
                chains: {
                    algorand: { address: LOCAL_ALGO_ADDR, keyPairId: 'local' },
                },
                custody: { kind: 'local', seed: null },
            },
            {
                chains: { algorand: { address: LOCAL_WATCH_ADDR } },
                custody: { kind: 'watch' },
            },
            {
                chains: { algorand: { address: LOCAL_QUANTUM_ADDR } },
                custody: { kind: 'local', seed: 'quantum' },
            },
            {
                chains: { algorand: { address: LOCAL_MULTISIG_ADDR } },
                custody: { kind: 'multisig' },
            },
        ],
    }
})

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    // The accounts barrel subscribes to the network store at load.
    useNetworkStore: {
        getState: () => ({ network: 'mainnet' }),
        subscribe: () => () => {},
    },
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'testnet' }),
}))

vi.mock('@perawallet/wallet-core-multisig', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-multisig')
    >('@perawallet/wallet-core-multisig')
    return {
        ...actual,
        useIsMultisigAddressQuery: (params: unknown) => {
            mockMultisigQuery(params)
            return multisigCheckState
        },
    }
})

describe('useAddParticipantContent', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        registerAlgorandAccountsAdapter()
        registerAlgorandMultisigAdapter()
        holdKeys('local')
        multisigCheckState.data = undefined
        multisigCheckState.isFetching = false
        multisigCheckState.isSuccess = true
    })

    it('resolves immediately with the address when the user picks a local non-watch account', () => {
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(LOCAL_ALGO_ADDR, 'alice.algo')
        })

        expect(mockResolve).toHaveBeenCalledWith({
            address: LOCAL_ALGO_ADDR,
            nfdName: 'alice.algo',
        })
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('refuses a held account whose key is gone from this device', () => {
        loseHeldKeys()
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(LOCAL_ALGO_ADDR)
        })

        expect(mockResolve).not.toHaveBeenCalled()
        expect(mockErrorToast).toHaveBeenCalledWith(
            'account_recovery.key_missing.title',
            'account_recovery.key_missing.body',
        )
    })

    it('shows a watch-account error toast and does not resolve when the user picks a local watch account', () => {
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(LOCAL_WATCH_ADDR)
        })

        expect(mockResolve).not.toHaveBeenCalled()
        expect(mockErrorToast).toHaveBeenCalledWith(
            'multisig.add_participant.cannot_add_watch_error',
            'multisig.add_participant.cannot_add_watch_error_body',
        )
    })

    it('shows a shared-account error toast and does not resolve when the user picks a shared account the wallet holds', () => {
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(LOCAL_MULTISIG_ADDR)
        })

        expect(mockResolve).not.toHaveBeenCalled()
        expect(mockErrorToast).toHaveBeenCalledWith(
            'multisig.add_participant.cannot_add_multisig_error',
            'multisig.add_participant.cannot_add_multisig_error_body',
        )
    })

    it('shows a quantum-account error toast and does not resolve when the user picks a local quantum account', () => {
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(LOCAL_QUANTUM_ADDR)
        })

        expect(mockResolve).not.toHaveBeenCalled()
        expect(mockErrorToast).toHaveBeenCalledWith(
            'multisig.add_participant.cannot_add_quantum_error',
            'multisig.add_participant.cannot_add_quantum_error_body',
        )
    })

    it('validates a contact address like any external one before resolving', async () => {
        multisigCheckState.data = { isMultisig: false }
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(CONTACT_ADDR)
        })

        await waitFor(() =>
            expect(mockResolve).toHaveBeenCalledWith({
                address: CONTACT_ADDR,
                nfdName: undefined,
            }),
        )
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('shows a quantum-account error toast and does not resolve when the address can never fill a participant slot', async () => {
        multisigCheckState.data = { isMultisig: false }
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(UNSIGNABLE_ADDR)
        })

        await waitFor(() =>
            expect(mockErrorToast).toHaveBeenCalledWith(
                'multisig.add_participant.cannot_add_quantum_error',
                'multisig.add_participant.cannot_add_quantum_error_body',
            ),
        )
        expect(mockResolve).not.toHaveBeenCalled()
    })

    it('resolves with an external address once the multisig check confirms it is not a shared account', async () => {
        multisigCheckState.data = { isMultisig: false }
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(EXTERNAL_ADDR)
        })

        await waitFor(() =>
            expect(mockResolve).toHaveBeenCalledWith({
                address: EXTERNAL_ADDR,
                nfdName: undefined,
            }),
        )
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('asks to try again instead of resolving when the shared-account check gave no answer', async () => {
        multisigCheckState.data = { isMultisig: false }
        multisigCheckState.isSuccess = false
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(EXTERNAL_ADDR)
        })
        await waitFor(() =>
            expect(mockErrorToast).toHaveBeenCalledWith(
                'common.error.title',
                'common.error.body',
            ),
        )
        expect(mockResolve).not.toHaveBeenCalled()

        multisigCheckState.isSuccess = true
        act(() => {
            result.current.handleSelected(EXTERNAL_ADDR)
        })
        await waitFor(() =>
            expect(mockResolve).toHaveBeenCalledWith({
                address: EXTERNAL_ADDR,
                nfdName: undefined,
            }),
        )
    })

    it('shows a multisig-account error toast and does not resolve when the external address is a shared account', async () => {
        multisigCheckState.data = { isMultisig: true }
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(MULTISIG_ADDR)
        })

        await waitFor(() =>
            expect(mockErrorToast).toHaveBeenCalledWith(
                'multisig.add_participant.cannot_add_multisig_error',
                'multisig.add_participant.cannot_add_multisig_error_body',
            ),
        )
        expect(mockResolve).not.toHaveBeenCalled()
    })

    it('treats an address held only on Algorand as external on an Ethereum scope', async () => {
        multisigChainAdapters.register({
            ...multisigChainAdapters.get('algorand'),
            chainId: ETHEREUM_CHAIN_ID,
            acceptsParticipantAddress: () => true,
        })
        multisigCheckState.data = { isMultisig: false }
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ETHEREUM_SCOPE }),
        )

        act(() => {
            result.current.handleSelected(LOCAL_WATCH_ADDR)
        })

        expect(mockMultisigQuery).toHaveBeenCalledWith({
            scope: ETHEREUM_SCOPE,
            address: LOCAL_WATCH_ADDR,
            enabled: true,
        })
        await waitFor(() =>
            expect(mockResolve).toHaveBeenCalledWith({
                address: LOCAL_WATCH_ADDR,
                nfdName: undefined,
            }),
        )
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('exposes dismiss for the toolbar close button', () => {
        const { result } = renderHook(() =>
            useAddParticipantContent({ scope: ALGORAND_SCOPE }),
        )

        act(() => {
            result.current.dismiss()
        })

        expect(mockDismiss).toHaveBeenCalled()
    })
})
