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

// A link can name the zero address as its recipient: it parses as a valid
// address, so the destination step is what has to refuse it.

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { Text } from 'react-native'
import { Notifier } from 'react-native-notifier'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { evmRpcHandlers } from '@perawallet/wallet-core-chain-ethereum/test-handlers'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import type { Optional } from '@perawallet/wallet-core-shared'
import { server } from '@test-utils/msw-server'
import { render } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import {
    resetTestDatabase,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import { ConnectionsProvider } from '@modules/connections/shell'
import { useDeepLink } from '@modules/deeplink/hooks/useDeepLink'
import { useSendFundsStore } from '@modules/transactions'
import { SelectDestinationScreen } from '@modules/transactions/screens/send-funds/SelectDestinationScreen/SelectDestinationScreen'
import {
    seedHoldings,
    TWO_CHAIN_ACCOUNT,
} from './__fixtures__/multichainHoldings'

const RPC_URL = 'https://mainnet.rpc.test/'

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        config: {
            ...actual.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
        chainEndpointsFor: (
            chainId: Parameters<typeof actual.chainEndpointsFor>[0],
        ) =>
            chainId === 'ethereum'
                ? { mainnet: [RPC_URL], sepolia: [RPC_URL] }
                : actual.chainEndpointsFor(chainId),
    }
})

const ALGORAND_ZERO =
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
// Same all-zero key: the last character has bits the address doesn't use.
const ALGORAND_ZERO_RESPELLED = `${ALGORAND_ZERO.slice(0, -1)}R`
const EVM_ZERO = '0x0000000000000000000000000000000000000000'

type DeepLinkDispatch = ReturnType<typeof useDeepLink>['handleDeepLink']
const captured: { handleDeepLink: Optional<DeepLinkDispatch> } = {
    handleDeepLink: undefined,
}
const DeepLinkProbe = () => {
    captured.handleDeepLink = useDeepLink().handleDeepLink
    return null
}

const ConfirmStub = () => <Text>confirm-transaction-screen</Text>

const scan = async (url: string) => {
    const { unmount } = render(
        <ConnectionsProvider>
            <DeepLinkProbe />
        </ConnectionsProvider>,
    )
    await waitFor(() => expect(captured.handleDeepLink).toBeTruthy())
    await captured.handleDeepLink!(url, false, 'qr', vi.fn(), vi.fn())
    unmount()
}

describe('Flow: a send to the zero address is refused', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        await seedHoldings()
        server.use(...evmRpcHandlers({ rpcUrl: RPC_URL }))
        useRemoteConfigStore.getState().resetState()
        useAccountsStore.getState().setAccounts([TWO_CHAIN_ACCOUNT])
        useAccountsStore.getState().setSelectedAccountId(TWO_CHAIN_ACCOUNT.id)
        useSendFundsStore.getState().reset()
        useBottomSheetStore.getState().resetState()
        useBottomSheetStore.getState().registerBottomSheetHost()
        vi.mocked(Notifier.showNotification).mockClear()
    })

    afterEach(() => {
        useAccountsStore.getState().setAccounts([])
    })

    it.each([
        ['Algorand', `algorand://${ALGORAND_ZERO}?amount=1000`, ALGORAND_ZERO],
        [
            'Algorand (respelled)',
            `algorand://${ALGORAND_ZERO_RESPELLED}?amount=1000`,
            ALGORAND_ZERO_RESPELLED,
        ],
        ['Ethereum', `ethereum:${EVM_ZERO}@1?value=1`, EVM_ZERO],
    ])(
        'Given an %s payment link to the zero address, when the send reaches the destination step, then it is refused and the receiver is cleared',
        async (_chain, url, zeroAddress) => {
            await scan(url)
            expect(useSendFundsStore.getState().destination).toBe(zeroAddress)

            renderWithNavigation(SelectDestinationScreen, 'SelectDestination', {
                additionalScreens: [
                    { name: 'ConfirmTransaction', component: ConfirmStub },
                ],
            })

            await waitFor(
                () =>
                    expect(Notifier.showNotification).toHaveBeenCalledWith(
                        expect.objectContaining({
                            title: 'send_funds.destination.zero_address_title',
                        }),
                    ),
                { timeout: 5000 },
            )
            expect(useSendFundsStore.getState().destination).toBeUndefined()
            expect(screen.queryByText('confirm-transaction-screen')).toBeNull()
        },
    )
})
