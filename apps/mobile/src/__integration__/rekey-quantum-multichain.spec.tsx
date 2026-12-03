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

// A Universal Wallet account rekeyed to a quantum account: only its Algorand
// address is quantum-secure, so the rekey intro says so and only the Algorand
// network row carries the quantum-secure label.

import { useEffect } from 'react'
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { Decimal } from 'decimal.js'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'

import {
    chainAccountOf,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { EVM_CHAIN_NETWORKS } from '@perawallet/wallet-core-chain-contract'
import { evmRpcHandlers } from '@perawallet/wallet-core-chain-ethereum/test-handlers'
import { seedAuthority } from '@test-utils/algorandAccountsAdapter'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    seedAlgorandAccountState,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { server } from '@test-utils/msw-server'
import { NestedNavigateRedirect } from '@test-utils/nestedNavigateRedirect'
import { render } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { AccountOptionsContent } from '@modules/accounts/components/AccountOptionsContent'
import { useBottomSheet } from '@modules/bottom-sheet'
import { RekeyToQuantumIntroScreen } from '@modules/rekey/screens/rekey-to-quantum/RekeyToQuantumIntroScreen'

import { seedHdAccount, SheetHost } from './__fixtures__/accountOptions'
import { ALGO25_TEST_ADDRESS, HD_TEST_ADDRESS } from './__fixtures__/onboarding'
import { QUANTUM_TEST_ADDRESS } from './__fixtures__/quantum'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

const ETHEREUM_RPC_URL = 'https://ethereum.rpc.test/'
const ETHEREUM_ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const MAINNET_SCOPE = {
    chainId: ALGORAND_CHAIN_ID,
    networkId: 'mainnet',
} as const

// The integration setup registers whichever chains config enables.
vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    const { EVM_CHAIN_NETWORKS: networks } = await vi.importActual<
        typeof import('@perawallet/wallet-core-chain-contract')
    >('@perawallet/wallet-core-chain-contract')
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
                ? Object.fromEntries(
                      networks.ethereum.networks.map(({ id }) => [
                          id,
                          ['https://ethereum.rpc.test/'],
                      ]),
                  )
                : actual.chainEndpointsFor(chainId),
    }
})

// The rekey screens navigate through a nested `RekeyToQuantum` route that the
// flat test navigator resolves with a redirect shim.
const QUANTUM_REKEY_SCREENS = [
    { name: 'RekeyToQuantumIntro', component: RekeyToQuantumIntroScreen },
    { name: 'RekeyToQuantum', component: NestedNavigateRedirect },
]

// The navigator provides its own sheet container, so the sheet is requested
// instead of hosted (mirrors `AccountOptionsHost` in rekey-quantum.spec.tsx).
const RequestedOptionsSheet = ({ account }: { account: WalletAccount }) => {
    const { request } = useBottomSheet()
    useEffect(() => {
        void request({
            contents: (
                <AccountOptionsContent
                    account={account}
                    onShowAddress={() => {}}
                />
            ),
            options: {
                size: 'auto',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return null
}

const optionsSheetOf = (account: WalletAccount) => (
    <SheetHost
        contents={
            <AccountOptionsContent
                account={account}
                onShowAddress={() => {}}
            />
        }
    />
)

const withEthereum = (account: WalletAccount): WalletAccount => ({
    ...account,
    chains: {
        ...account.chains,
        ethereum: {
            address: ETHEREUM_ADDRESS,
            keyPairId: chainAccountOf(account, 'algorand')?.keyPairId,
        },
    },
})

const ALGO25_ACCOUNT: WalletAccount = {
    id: 'algo25-source',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: {
            address: ALGO25_TEST_ADDRESS,
            keyPairId: 'algo25-source-key',
        },
    },
    name: 'Algo25 source',
}

const QUANTUM_ACCOUNT: WalletAccount = {
    id: 'quantum-authority',
    custody: { kind: 'local', seed: 'quantum' },
    chains: {
        algorand: {
            address: QUANTUM_TEST_ADDRESS,
            keyPairId: 'quantum-authority-key',
        },
    },
    name: 'Quantum authority',
}

describe('Flow: quantum security on a Universal Wallet account', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        const [mainnet] = EVM_CHAIN_NETWORKS.ethereum.networks
        server.use(
            ...evmRpcHandlers({
                rpcUrl: ETHEREUM_RPC_URL,
                responses: {
                    eth_chainId: `0x${mainnet!.eip155ChainId.toString(16)}`,
                    eth_getTransactionCount: '0x0',
                },
            }),
        )
    })

    it('Given a Universal Wallet account, when the user picks Rekey Account then To a quantum account, then the intro opens with the other-networks point', async () => {
        const hd = await seedHdAccount()
        useAccountsStore.getState().setAccounts([hd, QUANTUM_ACCOUNT])
        await seedAlgorandAccountState({
            accountAddress: HD_TEST_ADDRESS,
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
        })

        renderWithNavigation(
            () => <RequestedOptionsSheet account={hd} />,
            'AccountOptionsHost',
            { additionalScreens: QUANTUM_REKEY_SCREENS },
        )

        fireEvent.click(
            await screen.findByTestId('account_network_algorand_expand'),
        )
        fireEvent.click(
            await screen.findByTestId('account_option_rekey-account'),
        )
        fireEvent.click(await screen.findByTestId('rekey_option_quantum'))

        const otherNetworks = await screen.findByText(
            'rekey.to_quantum.intro.expect_other_networks_title',
        )
        const firstExpectation = screen.getByText(
            'rekey.to_quantum.intro.expect_1',
        )
        expect(
            otherNetworks.compareDocumentPosition(firstExpectation) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(screen.getByText('rekey.to_quantum.intro.lead')).toBeTruthy()
    })

    it('Given an Algo25 account while Ethereum is enabled, when the user opens the quantum intro, then it shows the Algorand lead and no other-networks point', async () => {
        useAccountsStore
            .getState()
            .setAccounts([ALGO25_ACCOUNT, QUANTUM_ACCOUNT])

        renderWithNavigation(RekeyToQuantumIntroScreen, 'RekeyToQuantumIntro', {
            initialParams: { sourceAddress: ALGO25_TEST_ADDRESS },
            additionalScreens: QUANTUM_REKEY_SCREENS,
        })

        expect(
            await screen.findByText('rekey.to_quantum.intro.lead'),
        ).toBeTruthy()
        expect(
            screen.queryByText(
                'rekey.to_quantum.intro.expect_other_networks_title',
            ),
        ).toBeNull()
    })

    it('Given a Universal Wallet account rekeyed to a quantum account, when the account options sheet opens, then only the Algorand row shows the quantum-secure label', async () => {
        const hd = withEthereum(await seedHdAccount())
        useAccountsStore.getState().setAccounts([hd, QUANTUM_ACCOUNT])
        seedAuthority(HD_TEST_ADDRESS, QUANTUM_TEST_ADDRESS)
        await seedAlgorandAccountState({
            accountAddress: HD_TEST_ADDRESS,
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            authAddress: QUANTUM_TEST_ADDRESS,
        })

        render(optionsSheetOf(hd))

        const algorandRow = await screen.findByTestId(
            'account_network_algorand',
        )
        await waitFor(
            () =>
                expect(
                    within(algorandRow).getByText(
                        'account_options.quantum_secure_algorand',
                    ),
                ).toBeTruthy(),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(
            within(screen.getByTestId('account_network_ethereum')).queryByText(
                'account_options.quantum_secure_algorand',
            ),
        ).toBeNull()
    })
})
