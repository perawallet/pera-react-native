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
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import {
    mockInbox,
    mockMessageStatus,
} from '@perawallet/wallet-core-messages/test-handlers'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { server, http, HttpResponse } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { NotificationsScreen } from '@modules/messages/screens/NotificationsScreen/NotificationsScreen'
import { navigationRef } from '@routes/navigationRef'
import { ALGO25_TEST_ADDRESS } from './__fixtures__/onboarding'

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        config: {
            ...actual.config,
            chains: {
                enabled: ['algorand', 'ethereum', 'base'],
                capabilities: {},
            },
        },
    }
})

const DEVICE_ID = 'test-device-id'
const ETHEREUM_ADDRESS =
    '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'.toLowerCase()

const ALGORAND_ACCOUNT: WalletAccount = {
    id: 'algo-signer',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: { address: ALGO25_TEST_ADDRESS, keyPairId: 'algo-key' },
    },
    name: 'Algo',
}

const EVM_ACCOUNT: WalletAccount = {
    id: 'eth-account',
    custody: { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
    chains: {
        ethereum: { address: ETHEREUM_ADDRESS, keyPairId: 'eth-key' },
        base: { address: ETHEREUM_ADDRESS, keyPairId: 'eth-key' },
    },
    name: 'Eth',
} as WalletAccount

const assetDetailUrl = (chain: string): string =>
    `perawallet://app/asset-detail/?chain=${encodeURIComponent(chain)}&address=${ETHEREUM_ADDRESS}`

const ALGORAND_LEGACY_URL = `perawallet://asset/transactions?account=${ALGO25_TEST_ADDRESS}&asset=31566704&transactionId=ALGOTXID`

const BASE_TEXT = 'Transaction successful: 10 USDC to 0x1234…5678 on Base'
const ETHEREUM_TEXT = '0.5 ETH received from 0x1234…5678'
const ALGORAND_TEXT = '12 ALGO received from OTHERACCOUNT'

const row = (id: string, message: string, url: string) => ({
    id,
    type: 'evm-transfer-received',
    account_address: null,
    message,
    url,
    creation_datetime: '2026-11-02T12:00:00Z',
    is_unread: false,
    icon: null,
})

const BASE_ROW = row('401', BASE_TEXT, assetDetailUrl('eip155:8453'))
const ETHEREUM_ROW = row('402', ETHEREUM_TEXT, assetDetailUrl('eip155:1'))
const ALGORAND_ROW = row('403', ALGORAND_TEXT, ALGORAND_LEGACY_URL)

const NEXT_PAGE_URL = `https://example.test/api/v4/devices/${DEVICE_ID}/notifications/?cursor=page2`

// One handler answers every page, by the `cursor` the list asks for.
const serveList = (pages: { first: unknown[]; second?: unknown[] }) => {
    server.use(
        http.get(
            `*/api/v4/devices/${DEVICE_ID}/notifications/`,
            ({ request }) => {
                const isSecond =
                    new URL(request.url).searchParams.get('cursor') === 'page2'
                return HttpResponse.json({
                    previous: null,
                    next: !isSecond && pages.second ? NEXT_PAGE_URL : null,
                    results: isSecond ? pages.second : pages.first,
                })
            },
        ),
    )
}

describe('Flow: Notifications list on a muted network', () => {
    afterEach(() => {
        cleanup()
        useDeviceStore.getState().resetState()
        useRemoteConfigStore.getState().resetState()
        vi.restoreAllMocks()
    })

    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([ALGORAND_ACCOUNT, EVM_ACCOUNT])
        useAccountsStore.getState().setSelectedAccountId(ALGORAND_ACCOUNT.id)
        useDeviceStore.getState().resetState()
        useDeviceStore.getState().setDeviceID('live', DEVICE_ID)
        useDeviceStore.getState().setDeviceID('developer', DEVICE_ID)
        useRemoteConfigStore
            .getState()
            .setConfigOverride('enable_device_registration_v4', true)
        server.use(
            mockMessageStatus({
                deviceID: DEVICE_ID,
                response: {
                    hasUnreadItems: false,
                    hasUnreadNotifications: false,
                    hasUnreadInboxItems: false,
                    unreadInboxCount: 0,
                },
            }),
            mockInbox({
                deviceID: DEVICE_ID,
                response: {
                    joint_account_import_requests: [],
                    joint_account_sign_requests: [],
                    asa_inboxes: [],
                },
            }),
        )
        vi.spyOn(navigationRef, 'isReady').mockReturnValue(true)
    })

    it('Given Base is switched off, then its rows are hidden and come back when it is switched on', async () => {
        serveList({ first: [BASE_ROW, ETHEREUM_ROW, ALGORAND_ROW] })
        useDeviceStore.getState().setChainMuted('base', true)
        renderWithNavigation(NotificationsScreen, 'Notifications')

        await waitFor(() => {
            expect(screen.getByText(ETHEREUM_TEXT)).toBeTruthy()
        })
        expect(screen.getByText(ALGORAND_TEXT)).toBeTruthy()
        expect(screen.queryByText(BASE_TEXT)).toBeNull()

        act(() => useDeviceStore.getState().setChainMuted('base', false))

        await waitFor(() => {
            expect(screen.getByText(BASE_TEXT)).toBeTruthy()
        })
    })

    it('Given the first page holds only Base rows and Base is off, then the list keeps loading until a visible row arrives', async () => {
        serveList({ first: [BASE_ROW], second: [ETHEREUM_ROW] })
        useDeviceStore.getState().setChainMuted('base', true)
        renderWithNavigation(NotificationsScreen, 'Notifications')

        await waitFor(() => {
            expect(screen.getByText(ETHEREUM_TEXT)).toBeTruthy()
        })
        expect(screen.queryByText(BASE_TEXT)).toBeNull()
    })

    it('Given the server left the first page empty, then the list shows the rows of the next one', async () => {
        serveList({ first: [], second: [ETHEREUM_ROW] })
        renderWithNavigation(NotificationsScreen, 'Notifications')

        await waitFor(() => {
            expect(screen.getByText(ETHEREUM_TEXT)).toBeTruthy()
        })
        expect(screen.queryByText('notifications.empty_title')).toBeNull()
    })

    it('Given every row is a Base row and Base is off, then the empty state shows', async () => {
        serveList({ first: [BASE_ROW] })
        useDeviceStore.getState().setChainMuted('base', true)
        renderWithNavigation(NotificationsScreen, 'Notifications')

        await waitFor(() => {
            expect(screen.getByText('notifications.empty_title')).toBeTruthy()
        })
        expect(screen.queryByText(BASE_TEXT)).toBeNull()
    })

    it('Given Algorand is switched off, then its legacy-link row is hidden', async () => {
        serveList({ first: [ALGORAND_ROW, ETHEREUM_ROW] })
        useDeviceStore.getState().setChainMuted('algorand', true)
        renderWithNavigation(NotificationsScreen, 'Notifications')

        await waitFor(() => {
            expect(screen.getByText(ETHEREUM_TEXT)).toBeTruthy()
        })
        expect(screen.queryByText(ALGORAND_TEXT)).toBeNull()
    })
})
