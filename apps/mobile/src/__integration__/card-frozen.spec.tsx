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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Linking } from 'react-native'
import { http, HttpResponse } from 'msw'
import { useCardStore } from '@perawallet/wallet-core-card'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { PeraCardDetails } from '@modules/card/components/PeraCardDetails'
import { PeraCardOverview } from '@modules/card/components/PeraCardOverview'

// The brand wallet icons in CardOptionsSection are multi-color SVGs that jsdom
// can't render; stub them (matches the per-SVG mocking other integration tests use).
vi.mock('@assets/icons/apple-wallet.svg', () => ({ default: () => null }))
vi.mock('@assets/icons/google-pay.svg', () => ({ default: () => null }))

const cardStatus = (status: string) => ({
    id: 'card_1',
    panLast4: '8533',
    status,
    type: 'VIRTUAL',
    orderedAt: '2026-06-23T09:39:30.771Z',
})

// GET /v1/card/status backed by mutable state so a freeze/unfreeze POST flips
// what the subsequent refetch returns — mirroring the real backend transition.
const statefulStatus = (initial: string) => {
    const ref = { status: initial }
    return {
        ref,
        handler: http.get('*/v1/card/status', () =>
            HttpResponse.json(cardStatus(ref.status), { status: 200 }),
        ),
    }
}

const renderDetails = () => renderWithNavigation(PeraCardDetails, 'CardDetails')

describe('Flow: Card status cannot be read', () => {
    afterEach(() => {
        useCardStore.getState().setCardSnapshot(null)
        vi.restoreAllMocks()
    })

    it('still freezes the card seen last time, and shows it once a retry succeeds', async () => {
        useCardStore.getState().setCardSnapshot({
            cardId: 'card_1',
            status: 'ACTIVE',
            panLast4: '8533',
        })
        const freeze = vi.fn(() =>
            HttpResponse.json({ success: true }, { status: 200 }),
        )
        server.use(
            http.get('*/v1/card/status', () =>
                HttpResponse.json({}, { status: 503 }),
            ),
            http.post('*/v1/card/freeze', freeze),
        )

        renderDetails()

        const retry = await screen.findByTestId(
            'pera_card_unavailable_retry_button',
        )
        expect(screen.getByTestId('pera_card_report_lost_row')).toBeTruthy()
        fireEvent.click(screen.getByTestId('pera_card_freeze_row'))
        fireEvent.click(await screen.findByTestId('freeze_confirm_button'))
        await waitFor(() => expect(freeze).toHaveBeenCalledTimes(1))

        server.use(statefulStatus('FROZEN').handler)
        fireEvent.click(retry)
        expect(await screen.findByTestId('card_frozen_banner')).toBeTruthy()
        expect(screen.queryByTestId('pera_card_unavailable_notice')).toBeNull()
    })

    it('reports a card lost even when a second freeze is refused', async () => {
        const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
        useCardStore.getState().setCardSnapshot({
            cardId: 'card_1',
            status: 'ACTIVE',
            panLast4: '8533',
        })
        const freeze = vi
            .fn(() => HttpResponse.json({}, { status: 409 }))
            .mockImplementationOnce(() => HttpResponse.json({}))
        server.use(
            http.get('*/v1/card/status', () =>
                HttpResponse.json({}, { status: 503 }),
            ),
            http.post('*/v1/card/freeze', freeze),
        )

        renderDetails()

        fireEvent.click(await screen.findByTestId('pera_card_freeze_row'))
        fireEvent.click(await screen.findByTestId('freeze_confirm_button'))
        await waitFor(() =>
            expect(screen.queryByTestId('freeze_confirm_button')).toBeNull(),
        )

        fireEvent.click(screen.getByTestId('pera_card_report_lost_row'))
        fireEvent.click(await screen.findByTestId('report_lost_confirm_button'))
        await waitFor(() =>
            expect(openURL).toHaveBeenCalledWith(
                expect.stringContaining('mailto:'),
            ),
        )
        expect(freeze).toHaveBeenCalledTimes(2)
        expect(decodeURIComponent(String(openURL.mock.calls[0][0]))).toContain(
            'report_lost_email_body_not_frozen',
        )
    })

    it('offers only a retry when no card was ever seen', async () => {
        server.use(
            http.get('*/v1/card/status', () =>
                HttpResponse.json({}, { status: 503 }),
            ),
        )

        renderDetails()

        await screen.findByTestId('pera_card_unavailable_retry_button')
        expect(screen.queryByTestId('pera_card_freeze_row')).toBeNull()
    })
})

describe('Flow: Card frozen state', () => {
    it('shows the Card Frozen banner on the Card Details tab when the card is frozen', async () => {
        server.use(
            http.get('*/v1/card/status', () =>
                HttpResponse.json(cardStatus('FROZEN'), { status: 200 }),
            ),
        )

        renderDetails()

        expect(await screen.findByTestId('card_frozen_banner')).toBeTruthy()
        expect(screen.getByTestId('pera_card_reactivate_button')).toBeTruthy()
    })

    it('shows the Card Frozen banner on the Overview tab when the card is frozen', async () => {
        server.use(
            http.get('*/v1/card/status', () =>
                HttpResponse.json(cardStatus('FROZEN'), { status: 200 }),
            ),
            http.get('*/v1/card/transactions', () =>
                HttpResponse.json([], { status: 200 }),
            ),
        )

        renderWithNavigation(PeraCardOverview, 'Overview')

        expect(await screen.findByTestId('card_frozen_banner')).toBeTruthy()
    })

    it('keeps the banner hidden when the card is active', async () => {
        const status = vi.fn(() =>
            HttpResponse.json(cardStatus('ACTIVE'), { status: 200 }),
        )
        server.use(http.get('*/v1/card/status', status))

        renderDetails()

        // The reveal button only renders once the loaded status says the card is ready.
        await screen.findByTestId('pera_card_reveal_button')
        expect(status).toHaveBeenCalled()
        expect(screen.queryByTestId('card_frozen_banner')).toBeNull()
    })

    it('reactivates a frozen card from the banner via the confirmation sheet and hides it', async () => {
        const { ref, handler } = statefulStatus('FROZEN')
        const unfreeze = vi.fn(() => {
            ref.status = 'ACTIVE'
            return HttpResponse.json({ success: true }, { status: 200 })
        })
        server.use(handler, http.post('*/v1/card/unfreeze', unfreeze))

        renderDetails()

        // Tapping reactivate opens the confirmation sheet — it does not unfreeze
        // immediately.
        fireEvent.click(
            await screen.findByTestId('pera_card_reactivate_button'),
        )
        const confirm = await screen.findByTestId('unfreeze_confirm_button')
        expect(
            screen.getByTestId('unfreeze_card_confirmation_sheet'),
        ).toBeTruthy()
        expect(unfreeze).not.toHaveBeenCalled()

        // Confirming runs the unfreeze, closes the sheet, and hides the banner.
        fireEvent.click(confirm)

        await waitFor(() => expect(unfreeze).toHaveBeenCalled())
        await waitFor(() =>
            expect(screen.queryByTestId('card_frozen_banner')).toBeNull(),
        )
    })

    it('freezes an active card via the confirmation sheet and shows the banner', async () => {
        const { ref, handler } = statefulStatus('ACTIVE')
        const freeze = vi.fn(() => {
            ref.status = 'FROZEN'
            return HttpResponse.json({ success: true }, { status: 200 })
        })
        server.use(handler, http.post('*/v1/card/freeze', freeze))

        renderDetails()

        // Tapping the Freeze option opens the confirmation sheet — it does not
        // freeze immediately.
        fireEvent.click(await screen.findByTestId('pera_card_freeze_row'))
        const confirm = await screen.findByTestId('freeze_confirm_button')
        expect(
            screen.getByTestId('freeze_card_confirmation_sheet'),
        ).toBeTruthy()
        expect(freeze).not.toHaveBeenCalled()

        // Confirming runs the freeze, closes the sheet, and reveals the banner.
        fireEvent.click(confirm)

        await waitFor(() => expect(freeze).toHaveBeenCalled())
        await waitFor(() =>
            expect(
                screen.queryByTestId('freeze_card_confirmation_sheet'),
            ).toBeNull(),
        )
        expect(await screen.findByTestId('card_frozen_banner')).toBeTruthy()
    })
})
