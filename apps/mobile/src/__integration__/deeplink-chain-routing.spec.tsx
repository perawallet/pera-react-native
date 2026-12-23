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

// A link routes by its own chain: the sender, network and capability checks
// come from the chain the link names, never from the selected account's.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { Notifier } from 'react-native-notifier'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { Optional } from '@perawallet/wallet-core-shared'
import { render } from '@test-utils/render'
import { OptInAccountSelectionContent } from '@modules/assets'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import { ConnectionsProvider } from '@modules/connections/shell'
import { useDeepLink } from '@modules/deeplink/hooks/useDeepLink'
import { useSendFundsStore } from '@modules/transactions'
import { SendFundsContent } from '@modules/transactions/routes'
import { registerAppBottomSheets } from '../bootstrap/bottom-sheet-registrations'
import { ALGO25_TEST_ADDRESS } from './__fixtures__/onboarding'

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        config: {
            ...actual.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
    }
})

// Hardhat accounts #0 and #1, from the public test mnemonic.
const ETHEREUM_SENDER_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const RECEIVER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ALGORAND_RECEIVER =
    'GD64YIY3TWGDMCNPP553DZPPR6LDUSFQOIJVFDPPXWEG3FVOJCCDBBHU5A'
const OPT_IN_ASSET_ID = '31566704'

const ETHEREUM_SENDER: WalletAccount = {
    id: 'eth-sender',
    custody: { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
    chains: {
        ethereum: { address: ETHEREUM_SENDER_ADDRESS, keyPairId: 'eth-key' },
    },
    name: 'Eth sender',
} as WalletAccount

const ALGORAND_SENDER: WalletAccount = {
    id: 'algo-sender',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: { address: ALGO25_TEST_ADDRESS, keyPairId: 'algo-key' },
    },
    name: 'Algo sender',
}

const SECOND_ALGORAND_SENDER_ADDRESS =
    '5CYNWZY5JO7RWAPEQLWOTDULMDSSKJ55PHXNRTGZXUR62B7PR7JIDJGHEA'
const SECOND_ALGORAND_SENDER: WalletAccount = {
    id: 'algo-second',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: {
            address: SECOND_ALGORAND_SENDER_ADDRESS,
            keyPairId: 'algo-second-key',
        },
    },
    name: 'Second algo sender',
}
// Algorand's zero address: well-formed, and no account in these specs holds it.
const UNHELD_ALGORAND_ADDRESS =
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

// Hardhat account #2.
const SECOND_ETHEREUM_SENDER: WalletAccount = {
    id: 'eth-second',
    custody: { kind: 'local', seed: 'bip39', hd: { account: 1, keyIndex: 0 } },
    chains: {
        ethereum: {
            address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
            keyPairId: 'eth-second-key',
        },
    },
    name: 'Second eth sender',
} as WalletAccount

type DeepLinkDispatch = ReturnType<typeof useDeepLink>['handleDeepLink']
const captured: {
    handleDeepLink: Optional<DeepLinkDispatch>
    renders: number
} = {
    handleDeepLink: undefined,
    renders: 0,
}
const DeepLinkProbe = () => {
    captured.renders += 1
    captured.handleDeepLink = useDeepLink().handleDeepLink
    return null
}

const mountDeepLinks = async () => {
    render(
        <ConnectionsProvider>
            <DeepLinkProbe />
        </ConnectionsProvider>,
    )
    await waitFor(() => expect(captured.handleDeepLink).toBeTruthy())
}

const holdAccounts = (accounts: WalletAccount[], selectedId: string) => {
    useAccountsStore.getState().setAccounts(accounts)
    useAccountsStore.getState().setSelectedAccountId(selectedId)
}

const scan = async (url: string) => {
    const onError = vi.fn()
    const onSuccess = vi.fn()
    await captured.handleDeepLink!(url, false, 'qr', onError, onSuccess)
    return { onError, onSuccess }
}

const openedSheets = () =>
    useBottomSheetStore
        .getState()
        .requests.map(request => (request.contents as { type: unknown }).type)

const expectToastTitled = (title: string) =>
    waitFor(() =>
        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({ title }),
        ),
    )

describe('Flow: deeplinks route by their own chain', () => {
    beforeAll(() => {
        registerAppBottomSheets()
    })

    beforeEach(async () => {
        useBottomSheetStore.getState().resetState()
        useBottomSheetStore.getState().registerBottomSheetHost()
        useSendFundsStore.getState().reset()
        vi.mocked(Notifier.showNotification).mockClear()
        await mountDeepLinks()
    })

    // Every mounted layout listens for links, so a render here is one per layout.
    it('When a sheet opens and closes, then the link listener does not render again', () => {
        const rendersBefore = captured.renders

        act(() => {
            void useBottomSheetStore.getState().request({ contents: null })
        })
        act(() => useBottomSheetStore.getState().dismissAll())

        expect(captured.renders).toBe(rendersBefore)
    })

    describe('Given an Algorand account is selected and an Ethereum account is held', () => {
        beforeEach(() => {
            holdAccounts([ALGORAND_SENDER, ETHEREUM_SENDER], 'algo-sender')
        })

        it('When an ethereum: ether link is scanned, then a prefilled send opens from the Ethereum account', async () => {
            const { onSuccess } = await scan(`ethereum:${RECEIVER}@1?value=1`)

            expect(onSuccess).toHaveBeenCalledTimes(1)
            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'eth-sender',
            )
            const send = useSendFundsStore.getState()
            expect(send.selectedAsset).toEqual({
                chainId: 'ethereum',
                assetId: 'native',
            })
            expect(send.chainId).toBe('ethereum')
            expect(send.destination).toBe(RECEIVER)
            expect(openedSheets()).toEqual([SendFundsContent])
        })

        it('When an ERC-20 transfer link is scanned, then a prefilled token send opens from the Ethereum account', async () => {
            await scan(
                `ethereum:${TOKEN}@1/transfer?address=${RECEIVER}&uint256=12500000`,
            )

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'eth-sender',
            )
            const send = useSendFundsStore.getState()
            expect(send.selectedAsset).toEqual({
                chainId: 'ethereum',
                assetId: TOKEN,
            })
            expect(send.destination).toBe(RECEIVER)
            expect(openedSheets()).toEqual([SendFundsContent])
        })

        it('When a link names a network other than the selected one, then it shows the network error and opens nothing', async () => {
            const { onError } = await scan(
                `ethereum:${RECEIVER}@11155111?value=1`,
            )

            expect(onError).toHaveBeenCalledTimes(1)
            expect(openedSheets()).toEqual([])
            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'algo-sender',
            )
            await expectToastTitled('deeplink.error.title_network_mismatch')
        })

        it('When an Algorand transfer link is scanned, then the send opens from the Algorand account as before', async () => {
            await scan(`algorand://${ALGORAND_RECEIVER}?amount=1000`)

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'algo-sender',
            )
            const send = useSendFundsStore.getState()
            expect(send.selectedAsset).toEqual({
                chainId: 'algorand',
                assetId: '0',
            })
            expect(send.chainId).toBe('algorand')
            expect(send.destination).toBe(ALGORAND_RECEIVER)
            expect(openedSheets()).toEqual([SendFundsContent])
        })

        it('When an Algorand opt-in link is scanned, then the Algorand account picker opens as before', async () => {
            await scan(`perawallet://?amount=0&asset=${OPT_IN_ASSET_ID}`)

            await waitFor(() =>
                expect(openedSheets()).toEqual([OptInAccountSelectionContent]),
            )
        })
    })

    describe('Given an Ethereum account is selected', () => {
        beforeEach(() => {
            holdAccounts([ALGORAND_SENDER, ETHEREUM_SENDER], 'eth-sender')
        })

        it('When an Algorand account-detail link is scanned, then the Algorand account it names is selected as before', async () => {
            await scan(
                `perawallet://app/account-detail/?address=${ALGO25_TEST_ADDRESS}`,
            )

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'algo-sender',
            )
        })
    })

    describe('Given two Algorand accounts are held and the first is selected', () => {
        beforeEach(() => {
            holdAccounts(
                [ALGORAND_SENDER, SECOND_ALGORAND_SENDER],
                'algo-sender',
            )
        })

        it('When a transfer link names the second as its sender, then the send opens from the second account', async () => {
            await scan(
                `perawallet://${ALGORAND_RECEIVER}?amount=0&note=post&senderAddress=${SECOND_ALGORAND_SENDER_ADDRESS}`,
            )

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'algo-second',
            )
            const send = useSendFundsStore.getState()
            expect(send.destination).toBe(ALGORAND_RECEIVER)
            expect(send.note).toBe('post')
            expect(openedSheets()).toEqual([SendFundsContent])
        })

        it('When a transfer link names a sender outside the wallet, then the send opens from the selected account as before', async () => {
            await scan(
                `perawallet://app/asset-transfer/?receiverAddress=${ALGORAND_RECEIVER}&amount=0&senderAddress=${UNHELD_ALGORAND_ADDRESS}`,
            )

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'algo-sender',
            )
            expect(useSendFundsStore.getState().destination).toBe(
                ALGORAND_RECEIVER,
            )
            expect(openedSheets()).toEqual([SendFundsContent])
        })
    })

    describe('Given two Ethereum accounts are held and the second is selected', () => {
        beforeEach(() => {
            holdAccounts(
                [ETHEREUM_SENDER, SECOND_ETHEREUM_SENDER],
                'eth-second',
            )
        })

        // dApps often send a lowercase address; the wallet stores the EIP-55
        // form, so the match has to go through the chain's address codec.
        it('When an Ethereum transfer link names the first in lowercase, then the send opens from the first account', async () => {
            await scan(
                `perawallet://app/asset-transfer/?chain=eip155:1&receiverAddress=${RECEIVER}&amount=0&senderAddress=${ETHEREUM_SENDER_ADDRESS.toLowerCase()}`,
            )

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'eth-sender',
            )
            const send = useSendFundsStore.getState()
            expect(send.chainId).toBe('ethereum')
            expect(send.destination).toBe(RECEIVER)
            expect(openedSheets()).toEqual([SendFundsContent])
        })

        // Guards the case above: without a named sender, the selected second
        // account is the one that sends.
        it('When the same link names no sender, then the send opens from the selected account', async () => {
            await scan(
                `perawallet://app/asset-transfer/?chain=eip155:1&receiverAddress=${RECEIVER}&amount=0`,
            )

            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'eth-second',
            )
            expect(openedSheets()).toEqual([SendFundsContent])
        })
    })

    describe('Given only an Algorand account is held', () => {
        beforeEach(() => {
            holdAccounts([ALGORAND_SENDER], 'algo-sender')
        })

        it('When an ethereum: link is scanned, then it shows the no-account error and opens nothing', async () => {
            const { onError } = await scan(`ethereum:${RECEIVER}@1?value=1`)

            expect(onError).toHaveBeenCalledTimes(1)
            expect(openedSheets()).toEqual([])
            expect(useSendFundsStore.getState().destination).toBeUndefined()
            await expectToastTitled('deeplink.error.title_no_account')
        })
    })
})
