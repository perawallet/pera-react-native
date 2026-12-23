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

import { act, renderHook } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockFunnel = vi.hoisted(() => ({
    issuanceRead: vi.fn(),
}))
vi.mock('../../../utils/cardFunnel', () => ({ cardFunnel: mockFunnel }))

vi.mock('../../../hooks/useReportCardOpen', () => ({
    useReportCardOpen: vi.fn(),
}))

const mockState = vi.hoisted(() => ({
    connectedAddress: null as string | null,
    accounts: [] as Array<{
        chains: { algorand: { address: string } }
        custody?: { kind: 'watch' }
        name?: string
    }>,
}))
const mockNavigate = vi.fn()
const { mockPublishPickerKind, mockCardPicker, mockSessionGuard } = vi.hoisted(
    () => ({
        mockPublishPickerKind: vi.fn(),
        mockCardPicker: { showSearch: true, onSelected: vi.fn() },
        mockSessionGuard: vi.fn(),
    }),
)

vi.mock('@perawallet/wallet-core-accounts', async () => {
    const actual = await vi.importActual<object>(
        '@perawallet/wallet-core-accounts',
    )
    return { ...actual, useAllAccounts: () => mockState.accounts }
})

vi.mock('@perawallet/wallet-core-card', async () => {
    const actual = await vi.importActual<object>('@perawallet/wallet-core-card')
    return {
        ...actual,
        useCardStore: (
            selector: (state: {
                connectedFundingSourceAddress: string | null
            }) => unknown,
        ) =>
            selector({
                connectedFundingSourceAddress: mockState.connectedAddress,
            }),
        // The shell mounts the issuance watcher for its side effects only;
        // its own behavior is covered by the package hook's tests.
        useCardIssuance: () => ({ state: 'READY', retryOrder: vi.fn() }),
    }
})

// The switcher on this screen is the shared drawer, so what the screen owns is
// publishing its kind; the picker's own behaviour is covered by its spec.
vi.mock('@modules/accounts/components/AccountDrawer', () => ({
    useCardPicker: () => mockCardPicker,
    useAccountDrawerPickerKind: mockPublishPickerKind,
}))

// The guard's own redirect behaviour is covered by its spec; here only the
// fact that the dashboard shell mounts it matters.
vi.mock('../../../hooks/useCardSessionGuard', () => ({
    useCardSessionGuard: mockSessionGuard,
}))

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
        push: vi.fn(),
        replace: vi.fn(),
        goBack: vi.fn(),
        canGoBack: vi.fn(),
        reset: vi.fn(),
    }),
}))

vi.mock('react-i18next', async () => {
    const actual = await vi.importActual<object>('react-i18next')
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string) => key,
            i18n: { changeLanguage: vi.fn(), language: 'en' },
        }),
    }
})

import { usePeraCardAccountScreen } from '../usePeraCardAccountScreen'

describe('usePeraCardAccountScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockState.connectedAddress = null
        mockState.accounts = [
            { chains: { algorand: { address: 'ADDR_A' } }, name: 'Main' },
        ]
    })

    it('exposes the Pera Card title for the selection trigger', () => {
        const { result } = renderHook(() => usePeraCardAccountScreen())

        expect(result.current.cardDisplay.title).toBe(
            'peraCard.account.navigation_title',
        )
    })

    it('labels the linked account when the connected address matches', () => {
        mockState.connectedAddress = 'ADDR_A'

        const { result } = renderHook(() => usePeraCardAccountScreen())

        expect(result.current.cardDisplay.subtitle).toBe(
            'peraCard.account.linked_to',
        )
    })

    it('labels an unnamed linked account by its display name', () => {
        mockState.accounts = [
            {
                chains: { algorand: { address: 'ADDR_A' } },
                custody: { kind: 'watch' },
            },
        ]
        mockState.connectedAddress = 'ADDR_A'

        const { result } = renderHook(() => usePeraCardAccountScreen())

        expect(result.current.cardDisplay.subtitle).toBe(
            'peraCard.account.linked_to',
        )
    })

    it('falls back when there is no connected account', () => {
        mockState.connectedAddress = null

        const { result } = renderHook(() => usePeraCardAccountScreen())

        expect(result.current.cardDisplay.subtitle).toBe(
            'peraCard.account.linked_to_fallback',
        )
    })

    it('falls back when the connected address is not among the accounts', () => {
        mockState.connectedAddress = 'ADDR_NOT_IN_LIST'

        const { result } = renderHook(() => usePeraCardAccountScreen())

        expect(result.current.cardDisplay.subtitle).toBe(
            'peraCard.account.linked_to_fallback',
        )
    })

    // The drawer ignores props on the trigger, so publishing the kind is the
    // only thing that makes picking an account leave this screen.
    it('publishes the card picker kind to the shared drawer', () => {
        renderHook(() => usePeraCardAccountScreen())

        expect(mockPublishPickerKind).toHaveBeenCalledWith('card')
    })

    it('hands the card picker to the trigger for the bottom-sheet fallback', () => {
        const { result } = renderHook(() => usePeraCardAccountScreen())

        expect(result.current.accountPicker).toBe(mockCardPicker)
    })

    it('opens the QR scanner from the header and closes it again', () => {
        const { result } = renderHook(() => usePeraCardAccountScreen())
        expect(result.current.isScannerVisible).toBe(false)

        act(() => result.current.onScan())
        expect(result.current.isScannerVisible).toBe(true)

        act(() => result.current.onScannerClose())
        expect(result.current.isScannerVisible).toBe(false)
    })

    // Every Baanx query on this screen 401s once the token dies, so the shell
    // must watch the session instead of rendering persisted card state over
    // empty data.
    it('hands the issuance state to analytics', () => {
        renderHook(() => usePeraCardAccountScreen())

        expect(mockFunnel.issuanceRead.mock.calls).toEqual([['READY']])
    })

    it('mounts the session guard', () => {
        renderHook(() => usePeraCardAccountScreen())

        expect(mockSessionGuard).toHaveBeenCalled()
    })
})
