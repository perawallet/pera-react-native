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

// The Receive QR holds a bare address, which names no network, so Pera's own
// scanner has to read it back: an EVM address is valid on every EVM chain.

import type { ReactElement } from 'react'
import {
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'

import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { render } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { AccountActionsContent } from '@modules/accounts'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import { ConnectionsProvider } from '@modules/connections/shell'
import { ChainSelectionContent } from '@modules/deeplink'
import { useDeepLink } from '@modules/deeplink/hooks/useDeepLink'
import { QRViewScreen } from '@modules/transactions/screens/receive-funds/QRViewScreen/QRViewScreen'
import { useReceiveFundsStore } from '@modules/transactions/hooks/receive-funds/useReceiveFunds'
import { registerAppBottomSheets } from '../bootstrap/bottom-sheet-registrations'

// The integration setup registers whichever chains config enables.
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

const STORED_EVM_ADDRESS = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'
const CHECKSUMMED_EVM_ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const ALGORAND_ADDRESS =
    'CBLWUBRWCWNKZ2Y2Q5HFKN7XISNBVAN47422MZOKH5OGCZ3H5JYLTDPLOA'

const EVM_ACCOUNT: WalletAccount = {
    id: 'evm-watch-1',
    custody: { kind: 'watch' },
    chains: {
        ethereum: { address: STORED_EVM_ADDRESS },
        base: { address: STORED_EVM_ADDRESS },
    },
    name: 'EVM watch',
}

const ALGORAND_ACCOUNT: WalletAccount = {
    id: 'algo-watch-1',
    custody: { kind: 'watch' },
    chains: { algorand: { address: ALGORAND_ADDRESS } },
    name: 'Algorand watch',
}

type DeepLink = ReturnType<typeof useDeepLink>
const captured: { deepLink: Optional<DeepLink> } = { deepLink: undefined }
const DeepLinkProbe = () => {
    captured.deepLink = useDeepLink()
    return null
}

const showReceiveQr = (account: WalletAccount, chainId: ChainId): string => {
    useReceiveFundsStore.getState().setSelectedAccount(account)
    useReceiveFundsStore.getState().setChainId(chainId)
    renderWithNavigation(QRViewScreen, 'QRView')
    const qr = screen.getByTestId('QRCode') as HTMLElement
    return qr.getAttribute('value') ?? ''
}

// Scanned the way QRScannerView does: a code the gate rejects is ignored.
const scanInPera = async (value: string) => {
    cleanup()
    useBottomSheetStore.getState().resetState()
    useBottomSheetStore.getState().registerBottomSheetHost()
    render(
        <ConnectionsProvider>
            <DeepLinkProbe />
        </ConnectionsProvider>,
    )
    await waitFor(() => expect(captured.deepLink).toBeTruthy())
    const deepLink = captured.deepLink!
    expect(deepLink.isValidDeepLink(value)).toBe(true)
    const onError = vi.fn()
    const onSuccess = vi.fn()
    await deepLink.handleDeepLink(value, false, 'qr', onError, onSuccess)
    return { onError, onSuccess }
}

const openedSheet = () => {
    const [request] = useBottomSheetStore.getState().requests
    return request?.contents as Optional<ReactElement<Record<string, unknown>>>
}

describe('Flow: Pera scans its own Receive QR', () => {
    beforeAll(() => {
        registerAppBottomSheets()
    })

    beforeEach(() => {
        captured.deepLink = undefined
        useAccountsStore.getState().setAccounts([EVM_ACCOUNT, ALGORAND_ACCOUNT])
        useReceiveFundsStore.getState().reset()
        useReceiveFundsStore.getState().setCanSelectAccount(false)
    })

    afterEach(() => {
        useReceiveFundsStore.getState().reset()
        useAccountsStore.getState().setAccounts([])
    })

    it('Given an account on Base, when the Receive QR opens for Base, then it encodes only the checksummed address, without the chain id', () => {
        expect(showReceiveQr(EVM_ACCOUNT, 'base')).toBe(CHECKSUMMED_EVM_ADDRESS)
        expect(screen.getByTestId('chain_icon_base')).toBeTruthy()
    })

    it('Given the Base Receive QR, when Pera scans it, then it asks which network the address is on, offering Ethereum and Base', async () => {
        const value = showReceiveQr(EVM_ACCOUNT, 'base')

        const { onError, onSuccess } = await scanInPera(value)

        expect(onError).not.toHaveBeenCalled()
        expect(onSuccess).toHaveBeenCalledOnce()
        await waitFor(() =>
            expect(openedSheet()?.type).toBe(ChainSelectionContent),
        )
        expect(openedSheet()?.props).toEqual({
            chainIds: ['ethereum', 'base'],
        })
    })

    it('Given the Algorand Receive QR, when Pera scans it, then the address actions open on Algorand', async () => {
        const value = showReceiveQr(ALGORAND_ACCOUNT, 'algorand')

        const { onError, onSuccess } = await scanInPera(value)

        expect(onError).not.toHaveBeenCalled()
        expect(onSuccess).toHaveBeenCalledOnce()
        await waitFor(() =>
            expect(openedSheet()?.type).toBe(AccountActionsContent),
        )
        expect(openedSheet()?.props).toMatchObject({
            address: ALGORAND_ADDRESS,
            chainId: 'algorand',
        })
    })
})
