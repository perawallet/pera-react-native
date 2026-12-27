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
import { Decimal } from 'decimal.js'
import {
    settleInboxTokens,
    useTokenInboxQuery,
} from '@perawallet/wallet-core-accounts'
import { IntegrityRequiredError } from '@perawallet/wallet-core-shared'
import { useAssetInboxRequestsQuery } from '@perawallet/wallet-core-transactions'
import { useAssetTransferRequestsScreen } from '../useAssetTransferRequestsScreen'

const ALGORAND = { chainId: 'algorand', networkId: 'mainnet' }
const ETHEREUM = { chainId: 'ethereum', networkId: 'mainnet' }
const BASE = { chainId: 'base', networkId: 'mainnet' }
const ACCOUNT = { id: 'acct-1', custody: { kind: 'local', seed: null } }

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    refetch: vi.fn(),
    showToast: vi.fn(),
    request: vi.fn(),
    setAccountAddress: vi.fn(),
    setAssetRequests: vi.fn(),
}))

vi.mock('@react-navigation/native', () => ({
    useRoute: () => ({ params: { accountId: 'acct-1' } }),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => [ACCOUNT],
    useAccountHoldingSources: () => [
        { address: 'ALGO_ADDR', scope: ALGORAND },
        { address: '0xabc', scope: ETHEREUM },
        { address: '0xabc', scope: BASE },
    ],
    receivesUnaskedAssets: (chainId: string) => chainId !== 'algorand',
    useRegisteredChainIds: () => ['algorand'],
    useTokenInboxQuery: vi.fn(),
    assetFromHoldingLiteRow: (row: { assetId: string; tier?: string }) => ({
        assetId: row.assetId,
        name: row.assetId,
        decimals: 0,
        peraMetadata: row.tier ? { verificationTier: row.tier } : undefined,
    }),
    settleInboxTokens: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<object>()),
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useAssetInboxRequestsQuery: vi.fn(),
}))

vi.mock('@modules/transactions/hooks', () => ({
    useClaimAssets: () => ({
        setAccountAddress: mocks.setAccountAddress,
        setAssetRequests: mocks.setAssetRequests,
    }),
}))

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ push: mocks.push }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ showToast: mocks.showToast }),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mocks.request }),
}))

const holding = (
    scope: typeof ETHEREUM,
    assetId: string,
    tier?: string,
    usdPrice: Decimal | null = null,
) => ({
    address: '0xabc',
    scope,
    assetId,
    amount: new Decimal(5),
    usdPrice,
    tier,
})

const claim = {
    asset: { assetId: '77', decimals: 0 },
    totalAmount: new Decimal(1),
    usdValue: null,
}

const setInbox = ({
    claims = [] as unknown[],
    tokens = [] as unknown[],
    error = null as Error | null,
    isPaused = false,
} = {}) => {
    vi.mocked(useAssetInboxRequestsQuery).mockReturnValue({
        data: claims,
        isPending: false,
        isError: error !== null,
        isPaused,
        refetch: mocks.refetch,
        error,
        isUnavailableOnNetwork: false,
    } as unknown as ReturnType<typeof useAssetInboxRequestsQuery>)
    vi.mocked(useTokenInboxQuery).mockReturnValue({
        holdings: tokens,
        isPending: false,
    } as unknown as ReturnType<typeof useTokenInboxQuery>)
}

const render = () => renderHook(() => useAssetTransferRequestsScreen())

const rowOf = (
    result: { current: ReturnType<typeof useAssetTransferRequestsScreen> },
    key: string,
) => result.current.rows.find(row => row.key === key)!

describe('useAssetTransferRequestsScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        setInbox({
            claims: [claim],
            tokens: [
                holding(BASE, '0xb'),
                holding(ETHEREUM, '0xe', 'suspicious'),
            ],
        })
    })

    it('ranks every request by value by default, with no network headers and the flagged token last', () => {
        const { result } = render()

        expect(result.current.sortOrder).toBe('value')
        expect(result.current.isValuedOnly).toBe(false)
        expect(result.current.rows.map(row => row.key)).toEqual([
            'claim|77|0',
            'token|base/mainnet|0xb',
            'token|ethereum/mainnet|0xe',
        ])
    })

    it("lists the account's requests under a header per chain once sorted by network, the backend's first, then each network in source order", () => {
        const { result } = render()

        act(() => result.current.handleSortOrderChange('network'))

        expect(
            result.current.rows.map(row =>
                row.kind === 'header' ? `# ${row.chainId}` : row.key,
            ),
        ).toEqual([
            '# algorand',
            'claim|77|0',
            '# ethereum',
            'token|ethereum/mainnet|0xe',
            '# base',
            'token|base/mainnet|0xb',
        ])
        expect(useAssetInboxRequestsQuery).toHaveBeenCalledWith(
            ALGORAND,
            'ALGO_ADDR',
        )
    })

    it('opens a backend request in the claim flow', () => {
        const { result } = render()

        act(() => result.current.handleRowPress(rowOf(result, 'claim|77|0')))

        expect(mocks.setAccountAddress).toHaveBeenCalledWith('ALGO_ADDR')
        expect(mocks.setAssetRequests).toHaveBeenCalledWith([claim])
        expect(mocks.push).toHaveBeenCalledWith('Messages', {
            screen: 'AssetClaimDetail',
            params: { assetIndex: 0, scope: ALGORAND },
        })
    })

    it('opens a waiting token on its own screen', () => {
        const { result } = render()

        act(() =>
            result.current.handleRowPress(
                rowOf(result, 'token|ethereum/mainnet|0xe'),
            ),
        )

        expect(mocks.push).toHaveBeenCalledWith('Messages', {
            screen: 'TokenRequestDetail',
            params: { accountId: 'acct-1', scope: ETHEREUM, assetId: '0xe' },
        })
    })

    it('rejects every waiting token once confirmed, leaving the backend request alone and saying it stays', async () => {
        mocks.request.mockResolvedValueOnce(true)
        const { result } = render()

        await act(async () => result.current.handleRejectAll())

        const sheet = mocks.request.mock.calls[0]![0].contents
        expect(sheet.props.message).toContain(
            'asset_inbox.requests.reject_all_skips_claims',
        )
        expect(settleInboxTokens).toHaveBeenCalledWith(
            [
                { address: '0xabc', scope: BASE, assetId: '0xb' },
                { address: '0xabc', scope: ETHEREUM, assetId: '0xe' },
            ],
            false,
        )
        expect(mocks.showToast).toHaveBeenCalled()
        // The ARC-59 request is left for the claim flow: nothing opens it or
        // hands it to the claim store.
        expect(mocks.push).not.toHaveBeenCalled()
        expect(mocks.setAssetRequests).not.toHaveBeenCalled()
    })

    it('leaves every token waiting when Reject All is cancelled', async () => {
        mocks.request.mockResolvedValueOnce(false)
        const { result } = render()

        await act(async () => result.current.handleRejectAll())

        expect(settleInboxTokens).not.toHaveBeenCalled()
    })

    it('offers Reject All only while tokens wait on the device', () => {
        expect(render().result.current.canRejectAll).toBe(true)

        setInbox({ claims: [claim] })

        expect(render().result.current.canRejectAll).toBe(false)
    })

    it('ticks rows instead of opening them once a long-press starts selecting, and hides Reject All meanwhile', () => {
        const { result } = render()

        act(() =>
            result.current.handleRowLongPress(rowOf(result, 'claim|77|0')),
        )
        act(() =>
            result.current.handleRowPress(
                rowOf(result, 'token|ethereum/mainnet|0xe'),
            ),
        )

        expect([...result.current.selectedKeys!]).toEqual([
            'claim|77|0',
            'token|ethereum/mainnet|0xe',
        ])
        expect(mocks.push).not.toHaveBeenCalled()
        expect(result.current.canRejectAll).toBe(false)

        act(() => result.current.handleCancelSelection())

        expect(result.current.selectedKeys).toBeNull()
        expect(result.current.canRejectAll).toBe(true)
    })

    describe('with only valued tokens shown', () => {
        const PRICE = new Decimal(2)

        beforeEach(() => {
            setInbox({
                claims: [claim],
                tokens: [
                    holding(BASE, '0xb', undefined, PRICE),
                    holding(BASE, '0xc'),
                    holding(ETHEREUM, '0xe', 'suspicious', PRICE),
                ],
            })
        })

        it('shows only tokens with a value and labels Reject All with the shown count', () => {
            const { result } = render()

            act(() => result.current.handleValuedOnlyChange(true))

            expect(result.current.rows.map(row => row.key)).toEqual([
                'token|base/mainnet|0xb',
            ])
            expect(result.current.rejectAllLabel).toBe(
                'asset_inbox.requests.reject_shown',
            )
            expect(result.current.canRejectAll).toBe(true)
        })

        it('rejects only the shown tokens once confirmed, saying the hidden ones stay', async () => {
            mocks.request.mockResolvedValueOnce(true)
            const { result } = render()
            act(() => result.current.handleValuedOnlyChange(true))

            await act(async () => result.current.handleRejectAll())

            const sheet = mocks.request.mock.calls[0]![0].contents
            expect(sheet.props.title).toBe(
                'asset_inbox.requests.reject_shown_title',
            )
            expect(sheet.props.message).toContain(
                'asset_inbox.requests.reject_shown_keeps_hidden',
            )
            expect(settleInboxTokens).toHaveBeenCalledWith(
                [{ address: '0xabc', scope: BASE, assetId: '0xb' }],
                false,
            )
        })

        it('keeps the sort and filter when a token leaves the inbox', () => {
            const { result, rerender } = render()
            act(() => result.current.handleSortOrderChange('network'))
            act(() => result.current.handleValuedOnlyChange(true))

            setInbox({
                claims: [claim],
                tokens: [
                    holding(BASE, '0xc'),
                    holding(ETHEREUM, '0xe', 'suspicious', PRICE),
                ],
            })
            rerender()

            expect(result.current.sortOrder).toBe('network')
            expect(result.current.isValuedOnly).toBe(true)
            expect(result.current.rows).toEqual([])
            expect(result.current.hasRequests).toBe(true)
            expect(result.current.canRejectAll).toBe(false)
        })

        it('selects only the shown rows with Select All', () => {
            const { result } = render()
            act(() => result.current.handleValuedOnlyChange(true))

            act(() =>
                result.current.handleRowLongPress(
                    rowOf(result, 'token|base/mainnet|0xb'),
                ),
            )
            act(() => result.current.handleToggleSelectAll())
            act(() => result.current.handleToggleSelectAll())

            expect(result.current.isAllSelected).toBe(true)
            expect([...result.current.selectedKeys!]).toEqual([
                'token|base/mainnet|0xb',
            ])
        })
    })

    it('says no request waits only when the inbox is empty', () => {
        setInbox()

        expect(render().result.current.hasRequests).toBe(false)
    })

    it('flags a refusal for want of an integrity token', () => {
        setInbox({
            error: new IntegrityRequiredError({
                code: 'APP_INTEGRITY_TOKEN_REQUIRED',
                status: 403,
                hadToken: false,
            }),
        })

        expect(render().result.current.isIntegrityBlocked).toBe(true)
    })

    it('offers a retry instead of an empty inbox when the read failed', () => {
        setInbox({ error: new Error('down') })

        const { result } = render()
        result.current.handleRetry()

        expect(result.current.isError).toBe(true)
        expect(result.current.isPartlyFailed).toBe(false)
        expect(mocks.refetch).toHaveBeenCalledOnce()
    })

    it('reads as offline while the read waits for a connection', () => {
        setInbox({ isPaused: true })

        expect(render().result.current.isOffline).toBe(true)
    })

    it.each([{ error: new Error('down') }, { isPaused: true }])(
        'says requests are missing when only the tokens on the device show',
        failure => {
            setInbox({ tokens: [holding(BASE, '0xb')], ...failure })

            const { result } = render()

            expect(result.current.isPartlyFailed).toBe(true)
            expect(result.current.isError).toBe(false)
            expect(result.current.isOffline).toBe(false)
        },
    )
})
