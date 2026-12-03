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
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { findEnabledByTestId } from '@test-utils/rnw'
import { PeraCardDetails } from '@modules/card/components/PeraCardDetails'
import { CardTaxIdScreen } from '@modules/card/screens/CardTaxIdScreen'
import {
    buildRegistrationSettingsResponse,
    settingsCountry,
} from './__fixtures__/cardRegistrationSettings'

vi.mock('@assets/icons/apple-wallet.svg', () => ({ default: () => null }))
vi.mock('@assets/icons/google-pay.svg', () => ({ default: () => null }))

const activeCard = {
    id: 'card_1',
    panLast4: '8533',
    status: 'ACTIVE',
    type: 'VIRTUAL',
    orderedAt: '2026-06-23T09:39:30.771Z',
}

const SETTINGS_RESPONSE = buildRegistrationSettingsResponse({
    countries: [
        settingsCountry('DE', 'Germany', '49'),
        settingsCountry('US', 'United States of America'),
    ],
})

const noCardResponse = () =>
    HttpResponse.json({ message: "User doesn't have a card" }, { status: 404 })

/**
 * A verified user Baanx never asked for a tax ID during onboarding. The PATCH
 * handler decides what Baanx answers; a 200 puts the tax ID on file.
 */
const serveVerifiedUserWithoutTaxId = (taxIdStatus: number) => {
    const state = { hasTin: false, isOrdered: false }
    // Leaves the body unread so the test can read it from the recorded call.
    const setTaxId = vi.fn((_info: { request: Request }) => {
        if (taxIdStatus === 200) state.hasTin = true
        return HttpResponse.json(
            taxIdStatus === 200 ? { success: true } : { message: 'Invalid' },
            { status: taxIdStatus },
        )
    })
    const order = vi.fn(() => {
        state.isOrdered = true
        return HttpResponse.json({ success: true }, { status: 200 })
    })
    server.use(
        http.get('*/v1/auth/settings', () =>
            HttpResponse.json(SETTINGS_RESPONSE, { status: 200 }),
        ),
        http.get('*/v1/card/status', () =>
            state.isOrdered
                ? HttpResponse.json(activeCard, { status: 200 })
                : noCardResponse(),
        ),
        http.get('*/v1/user', () =>
            HttpResponse.json(
                {
                    id: 'baanx-user-1',
                    verificationState: 'VERIFIED',
                    countryOfResidence: 'DE',
                    hasTin: state.hasTin,
                },
                { status: 200 },
            ),
        ),
        http.patch('*/v1/user/tax-id', setTaxId),
        http.post('*/v1/card/order', order),
    )
    return { setTaxId, order }
}

const enterTaxId = async (value: string) => {
    fireEvent.click(
        await screen.findByTestId('pera_card_issuance_tax_id_button'),
    )
    fireEvent.change(await screen.findByTestId('card-tax-id-tin-input'), {
        target: { value },
    })
    // The issuing country is preselected from the residence once the
    // registration settings load.
    fireEvent.click(
        await findEnabledByTestId('card-tax-id-continue', { timeout: 5000 }),
    )
    fireEvent.click(await screen.findByTestId('card_tax_id_confirm_button'))
}

describe('Flow: Card tax ID before ordering', () => {
    it('Given no tax ID is on file, when the user adds one, then it is stored and the card is ordered', async () => {
        const { setTaxId, order } = serveVerifiedUserWithoutTaxId(200)

        renderWithNavigation(PeraCardDetails, 'CardDetails', {
            additionalScreens: [
                { name: 'CardTaxId', component: CardTaxIdScreen },
            ],
        })

        expect(
            await screen.findByTestId('pera_card_issuance_tax_id_notice'),
        ).toBeTruthy()
        expect(order).not.toHaveBeenCalled()

        await enterTaxId('12345678901')

        await waitFor(() => expect(setTaxId).toHaveBeenCalledTimes(1))
        const request = setTaxId.mock.calls[0][0].request as Request
        expect(await request.clone().json()).toEqual({
            tin: '12345678901',
            tinCountry: 'DE',
        })
        await waitFor(() => expect(order).toHaveBeenCalledTimes(1))
        expect(
            await screen.findByTestId('pera_card_reveal_button'),
        ).toBeTruthy()
    })

    it('Given Baanx refuses the format, when the user confirms, then the field explains it and no card is ordered', async () => {
        const { setTaxId, order } = serveVerifiedUserWithoutTaxId(422)

        renderWithNavigation(PeraCardDetails, 'CardDetails', {
            additionalScreens: [
                { name: 'CardTaxId', component: CardTaxIdScreen },
            ],
        })

        await enterTaxId('123')

        await waitFor(() => expect(setTaxId).toHaveBeenCalledTimes(1))
        expect(
            await screen.findByText('peraCard.tax_id.tin_rejected'),
        ).toBeTruthy()
        expect(screen.queryByTestId('card_tax_id_confirm_button')).toBeNull()
        expect(order).not.toHaveBeenCalled()
    })
})
