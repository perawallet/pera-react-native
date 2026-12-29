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

// The upgrade from the single card session: tokens stored under the old ids
// with only a yes/no flag, then a network switch and back.

import { beforeEach, describe, expect, it } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import { Text } from 'react-native'
import { http, HttpResponse } from 'msw'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import {
    useCardSession,
    useCardSessionStore,
    useCardStatusQuery,
    useCardStore,
} from '@perawallet/wallet-core-card'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { getPeraServicesConfig } from '@perawallet/wallet-core-config'
import { commitSecret, hasSecret } from '@perawallet/wallet-core-kms'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useCardScope } from '@modules/card/hooks/useCardScope'
import { settleCardSession } from '../bootstrap/settleCardSession'

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const hostOf = (scope: typeof MAINNET | typeof TESTNET) =>
    new URL(getPeraServicesConfig(scope).baanxBaseUrl).host

const CardProbe = () => {
    const scope = useCardScope()
    const { isAuthenticated } = useCardSession(scope)
    useCardStatusQuery(scope)

    return (
        <Text testID='card-probe'>
            {`${scope.networkId}: ${isAuthenticated ? 'in' : 'out'}`}
        </Text>
    )
}

const probeText = () => screen.getByTestId('card-probe').textContent

describe('Flow: card session across networks', () => {
    let requests: { host: string; authorization: string | null }[] = []

    beforeEach(async () => {
        requests = []
        server.use(
            http.get('*/v1/card/status', ({ request }) => {
                requests.push({
                    host: new URL(request.url).host,
                    authorization: request.headers.get('authorization'),
                })
                return HttpResponse.json({
                    id: 'card_1',
                    status: 'ACTIVE',
                    type: 'VIRTUAL',
                    panLast4: '2234',
                })
            }),
        )
        useNetworkStore.getState().setMode('live')

        const bytes = (value: string) => new TextEncoder().encode(value)
        await commitSecret({
            id: 'baanx-access-token',
            bytes: bytes('mainnet-access'),
        })
        await commitSecret({
            id: 'baanx-refresh-token',
            bytes: bytes('mainnet-refresh'),
        })
        getProvider().keyValueStorage.setItem(
            'card-session-store',
            JSON.stringify({ state: { isAuthenticated: true }, version: 1 }),
        )
        await useCardSessionStore.persist.rehydrate()
        useCardStore.getState().setEscrowCard({
            cardAddress: 'ESCROW_CARD_ADDR',
            ownerAddress: 'FUNDING_ADDR',
            scope: MAINNET,
            txId: 'TX',
        })
        useCardStore.setState({ cardUserId: 'user-1' })
    })

    it('keeps the mainnet session through the update and a network switch, and sends it only to mainnet', async () => {
        await settleCardSession()

        renderWithNavigation(CardProbe, 'CardProbe')
        await waitFor(() => expect(requests).toHaveLength(1))
        expect(probeText()).toBe('mainnet: in')
        expect(requests[0]).toEqual({
            host: hostOf(MAINNET),
            authorization: 'Bearer mainnet-access',
        })

        act(() => useNetworkStore.getState().setMode('developer'))
        await waitFor(() => expect(requests).toHaveLength(2))
        expect(probeText()).toBe('testnet: out')
        expect(requests[1]).toEqual({
            host: hostOf(TESTNET),
            authorization: null,
        })

        act(() => useNetworkStore.getState().setMode('live'))
        await waitFor(() => expect(probeText()).toBe('mainnet: in'))
        expect(hasSecret('baanx-access-token')).toBe(true)
        expect(hasSecret('baanx-refresh-token')).toBe(true)
    })

    it('neither removes nor settles the old tokens once the card store was quarantined', async () => {
        getProvider().keyValueStorage.setItem('card-store', '{not json')
        await useCardStore.persist.rehydrate()

        await settleCardSession()

        expect(useCardSessionStore.getState().legacySession).toBe('signed-in')
        expect(hasSecret('baanx-access-token')).toBe(true)
        expect(hasSecret('baanx-refresh-token')).toBe(true)
    })
})
