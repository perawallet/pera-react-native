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
import { renderHook, waitFor } from '@testing-library/react'
import {
    useAllAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import type { SignRequest } from '@perawallet/wallet-core-signing'
import { createQueryClientWrapper } from '@test-utils/render'
import type { WatchRequestSummary } from '../../protocol'
import type { SummaryContext } from '../../summarize'
import { useWatchRequestsQuery } from '../useWatchRequestsQuery'

const state = vi.hoisted(() => ({
    inbox: [] as unknown[],
    language: 'en',
    pending: [] as unknown[],
    summarizeMultisigRequest: vi.fn(),
    summarizeDappRequest: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-messages', () => ({
    useInboxQuery: () => ({ data: state.inbox, isUnread: false }),
}))

vi.mock('@perawallet/wallet-core-signing', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-signing')),
    useSigningRequest: () => ({ pendingSignRequests: state.pending }),
}))

vi.mock('@hooks/useCapableChainIds', () => ({
    useCapableChainId: () => 'algorand',
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string) => key,
        currentLanguage: state.language,
    }),
}))

vi.mock('../../summarize', () => ({
    summarizeMultisigRequest: state.summarizeMultisigRequest,
    summarizeDappRequest: state.summarizeDappRequest,
}))

const summary = (id: string, createdAt: number): WatchRequestSummary => ({
    id,
    source: id.startsWith('dapp:') ? 'dapp' : 'multisig',
    createdAt,
    title: 'Request',
    accountName: null,
    dappName: null,
    sharedAccountAddress: null,
    amount: null,
    approval: null,
})

const dappRequest = (id: string, sourceType: string) =>
    ({
        id,
        type: 'transactions',
        sourceType,
        txs: [],
    }) as unknown as SignRequest

const multisigItem = (id: string, createdAt: number) => ({
    type: 'multisig_sign',
    createdAt: new Date(createdAt),
    data: {
        id,
        status: 'pending',
        createdAt: new Date(createdAt),
        transactionLists: [{ responses: [] }],
    } as unknown as MultisigSignRequest,
})

const renderQuery = (isPrivacyMode = false) =>
    renderHook(
        ({ isPrivacy }: { isPrivacy: boolean }) =>
            useWatchRequestsQuery(isPrivacy),
        {
            wrapper: createQueryClientWrapper(),
            initialProps: { isPrivacy: isPrivacyMode },
        },
    )

describe('useWatchRequestsQuery', () => {
    beforeEach(() => {
        state.inbox = []
        state.pending = []
        state.language = 'en'
        vi.mocked(useAllAccounts).mockReturnValue([])
        state.summarizeMultisigRequest.mockReset()
        state.summarizeMultisigRequest.mockImplementation(
            async (_ctx: SummaryContext, signRequest: MultisigSignRequest) =>
                summary(
                    `multisig:${signRequest.id}`,
                    signRequest.createdAt.getTime(),
                ),
        )
        state.summarizeDappRequest.mockReset()
        state.summarizeDappRequest.mockImplementation(
            async (_ctx: SummaryContext, request: SignRequest, seen: number) =>
                summary(`dapp:${request.id}`, seen),
        )
        vi.spyOn(Date, 'now').mockReturnValue(5000)
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('lists dApp requests and ignores local sends', async () => {
        state.pending = [
            dappRequest('r-1', 'walletconnect'),
            dappRequest('r-2', 'local'),
            dappRequest('r-3', 'multisig-cosign'),
        ]

        const { result } = renderQuery()

        await waitFor(() => expect(result.current.requests).toBeDefined())
        expect(result.current.requests?.map(r => r.id)).toEqual(['dapp:r-1'])
        expect(state.summarizeDappRequest).toHaveBeenCalledTimes(1)
    })

    it('orders newest first', async () => {
        state.inbox = [
            multisigItem('1', 1000),
            multisigItem('2', 3000),
            { type: 'asa_inbox', createdAt: new Date(9000), data: {} },
        ]
        state.pending = [dappRequest('r-1', 'walletconnect')]

        const { result } = renderQuery()

        await waitFor(() => expect(result.current.requests).toBeDefined())
        expect(result.current.requests?.map(r => r.id)).toEqual([
            'dapp:r-1',
            'multisig:2',
            'multisig:1',
        ])
    })

    it('leaves out a multisig request with nothing for this device to sign', async () => {
        state.inbox = [multisigItem('1', 1000), multisigItem('2', 3000)]
        state.summarizeMultisigRequest.mockImplementation(
            async (_ctx: SummaryContext, signRequest: MultisigSignRequest) =>
                signRequest.id === '1' ? null : summary('multisig:2', 3000),
        )

        const { result } = renderQuery()

        await waitFor(() => expect(result.current.requests).toBeDefined())
        expect(result.current.requests?.map(r => r.id)).toEqual(['multisig:2'])
    })

    it('dates a dApp request from when it was first seen', async () => {
        state.pending = [dappRequest('r-1', 'walletconnect')]
        const { result, rerender } = renderQuery()
        await waitFor(() => expect(result.current.requests).toHaveLength(1))

        vi.mocked(Date.now).mockReturnValue(9000)
        state.pending = [
            dappRequest('r-1', 'walletconnect'),
            dappRequest('r-2', 'webview'),
        ]
        rerender({ isPrivacy: false })

        await waitFor(() => expect(result.current.requests).toHaveLength(2))
        expect(result.current.requests?.map(r => [r.id, r.createdAt])).toEqual([
            ['dapp:r-2', 9000],
            ['dapp:r-1', 5000],
        ])
    })

    it('builds the summaries for the privacy mode it is given', async () => {
        state.pending = [dappRequest('r-1', 'walletconnect')]

        const { result } = renderQuery(true)

        await waitFor(() => expect(result.current.requests).toBeDefined())
        expect(state.summarizeDappRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                isPrivacyMode: true,
                locale: 'en',
                fallbackMultisigChainId: 'algorand',
                strings: {
                    sharedAccountRequest: 'watch.shared_account_request',
                    dappRequest: 'watch.dapp_request',
                },
            }),
            state.pending[0],
            5000,
        )
    })

    it('keeps the previous rows while a privacy flip rebuilds them', async () => {
        state.pending = [dappRequest('r-1', 'walletconnect')]
        const { result, rerender } = renderQuery()
        await waitFor(() => expect(result.current.requests).toHaveLength(1))
        state.summarizeDappRequest.mockImplementation(
            () => new Promise(() => {}),
        )

        rerender({ isPrivacy: true })

        await waitFor(() =>
            expect(state.summarizeDappRequest).toHaveBeenLastCalledWith(
                expect.objectContaining({ isPrivacyMode: true }),
                state.pending[0],
                5000,
            ),
        )
        expect(result.current.requests?.map(r => r.id)).toEqual(['dapp:r-1'])
    })

    it('is incomplete while the first rows of a new inbox are built', async () => {
        const { result, rerender } = renderQuery()
        await waitFor(() => expect(result.current.requests).toEqual([]))
        expect(result.current.isIncomplete).toBe(false)

        state.inbox = [multisigItem('sr-1', 1000)]
        rerender({ isPrivacy: false })

        expect(result.current).toEqual({ requests: [], isIncomplete: true })
        await waitFor(() => expect(result.current.requests).toHaveLength(1))
        expect(result.current.isIncomplete).toBe(false)
    })

    it('rebuilds the rows when an account is renamed', async () => {
        const account = (name: string) =>
            ({
                id: 'a',
                name,
                custody: { kind: 'local', seed: null },
                chains: { algorand: { address: 'ADDR' } },
            }) as WalletAccount
        vi.mocked(useAllAccounts).mockReturnValue([account('Alice')])
        state.pending = [dappRequest('r-1', 'walletconnect')]
        const { result, rerender } = renderQuery()
        await waitFor(() => expect(result.current.requests).toHaveLength(1))

        vi.mocked(useAllAccounts).mockReturnValue([account('Alicia')])
        rerender({ isPrivacy: false })

        await waitFor(() =>
            expect(state.summarizeDappRequest).toHaveBeenLastCalledWith(
                expect.objectContaining({ accounts: [account('Alicia')] }),
                state.pending[0],
                5000,
            ),
        )
    })

    it('rebuilds the rows when the language changes', async () => {
        state.pending = [dappRequest('r-1', 'walletconnect')]
        const { result, rerender } = renderQuery()
        await waitFor(() => expect(result.current.requests).toHaveLength(1))

        state.language = 'de'
        rerender({ isPrivacy: false })

        await waitFor(() =>
            expect(state.summarizeDappRequest).toHaveBeenLastCalledWith(
                expect.objectContaining({ locale: 'de' }),
                state.pending[0],
                5000,
            ),
        )
    })

    // Hiding it would leave a pending request unseen, and undefined reads as
    // "still loading", which holds back the whole watch state.
    it('lists a request that fails to summarize as a bare row with nothing to approve', async () => {
        state.inbox = [multisigItem('1', 1000)]
        state.pending = [dappRequest('r-1', 'walletconnect')]
        state.summarizeMultisigRequest.mockRejectedValue(new Error('boom'))
        state.summarizeDappRequest.mockRejectedValue(new Error('boom'))

        const { result } = renderQuery()

        await waitFor(() => expect(result.current.requests).toHaveLength(2))
        expect(result.current.requests).toEqual([
            {
                id: 'dapp:r-1',
                source: 'dapp',
                createdAt: 5000,
                title: 'watch.dapp_request',
                accountName: null,
                dappName: null,
                sharedAccountAddress: null,
                amount: null,
                approval: null,
            },
            {
                id: 'multisig:1',
                source: 'multisig',
                createdAt: 1000,
                title: 'watch.shared_account_request',
                accountName: null,
                dappName: null,
                sharedAccountAddress: null,
                amount: null,
                approval: null,
            },
        ])
    })
})
