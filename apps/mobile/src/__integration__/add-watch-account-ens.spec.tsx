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

// Typing an ENS name on the watch-account screen finds the address through
// Pera's backend alone, without reading a node. On submit ENS on Ethereum L1
// has to confirm it before the account is watched. Copy is asserted by key:
// this project renders i18n keys.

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
import { server } from '@test-utils/msw-server'
import {
    ALICE_ETHEREUM,
    COIN_TYPE_ETHEREUM,
    ENS_UNIVERSAL_RESOLVER,
    ETHEREUM_SENDER_ADDRESS,
    L1_RPC,
    searchResult,
} from './__fixtures__/ens-send'

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const withBackend = await (
        await import('@packages/chain-ethereum/src/__tests__/pera-backend')
    ).withEthereumPeraBackend(importOriginal)
    const { L1_RPC } = await import('./__fixtures__/ens-send')
    return {
        ...withBackend,
        config: {
            ...withBackend.config,
            chains: {
                enabled: ['algorand', 'ethereum'],
                capabilities: {},
            },
        },
        hasPeraBackend: (
            scope: Parameters<typeof withBackend.hasPeraBackend>[0],
        ) =>
            scope.chainId === 'algorand'
                ? withBackend.hasPeraBackend(scope)
                : true,
        chainEndpointsFor: (
            chainId: Parameters<typeof withBackend.chainEndpointsFor>[0],
        ) => {
            return chainId === 'ethereum'
                ? { mainnet: [L1_RPC], sepolia: [L1_RPC] }
                : withBackend.chainEndpointsFor(chainId)
        },
    }
})

vi.resetModules()
const { setTestTheme } = await import('@test-utils/test-theme')
const { getTheme } = await import('@theme/theme')
setTestTheme(getTheme('light'))
const { fireEvent, screen, waitFor } = await import('@testing-library/react')
const { Notifier } = await import('react-native-notifier')
const { useAccountsStore } = await import('@perawallet/wallet-core-accounts')
const { ensResolverCallResponder, evmRpcHandlers } =
    await import('@perawallet/wallet-core-chain-ethereum/test-handlers')
const { mockNameSearch } =
    await import('@perawallet/wallet-core-names/test-handlers')
const { renderWithNavigation } =
    await import('@test-utils/renderWithNavigation')
const { resetTestKeystore } = await import('@test-utils/algorand-keystore-test')
const { isElementDisabled } = await import('@test-utils/rnw')
const { resetTestDatabase, setupTestDatabase, teardownTestDatabase } =
    await import('@test-utils/database-setup')
const { WatchAccountScreen } =
    await import('@modules/onboarding/screens/WatchAccountScreen/WatchAccountScreen')
const { NameAccountScreen } =
    await import('@modules/onboarding/screens/NameAccountScreen/NameAccountScreen')
const { SLOW_WAIT_TIMEOUT_MS } = await import('./__fixtures__/timeouts')

describe('Flow: Add Account → Watch an ENS name', () => {
    const nodeReads: { callTargets: string[] }[] = []
    const recordRequest = async ({ request }: { request: Request }) => {
        if (!request.url.startsWith(L1_RPC)) return
        const read = { callTargets: [] as string[] }
        nodeReads.push(read)
        const body: unknown = await request.clone().json()
        const calls = Array.isArray(body) ? body : [body]
        read.callTargets = calls
            .filter(call => call?.method === 'eth_call')
            .map(call => String(call.params?.[0]?.to).toLowerCase())
    }
    const ensReads = () =>
        nodeReads.filter(({ callTargets }) =>
            callTargets.includes(ENS_UNIVERSAL_RESOLVER),
        )

    const l1Holds = (address: `0x${string}`) =>
        server.use(
            ...evmRpcHandlers({
                rpcUrl: L1_RPC,
                responses: {
                    eth_call: ensResolverCallResponder([
                        {
                            name: 'alice.eth',
                            coinType: COIN_TYPE_ETHEREUM,
                            address,
                        },
                    ]),
                },
            }),
        )

    const typeName = async () => {
        renderWithNavigation(WatchAccountScreen, 'WatchAccount', {
            additionalScreens: [
                { name: 'NameAccount', component: NameAccountScreen },
            ],
        })

        fireEvent.change(
            await screen.findByTestId('watch_account_address_input'),
            { target: { value: 'Alice.ETH' } },
        )

        await waitFor(
            () =>
                expect(
                    isElementDisabled(
                        screen.getByTestId('watch_account_submit_button'),
                    ),
                ).toBe(false),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
    }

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
        nodeReads.length = 0
        vi.mocked(Notifier.showNotification).mockClear()
        server.events.on('request:start', recordRequest)
        server.use(
            mockNameSearch({
                response: {
                    count: 1,
                    results: [
                        searchResult('alice.eth', ALICE_ETHEREUM, 'eip155:1'),
                    ],
                },
            }),
        )
    })

    afterEach(() => {
        server.events.removeListener('request:start', recordRequest)
    })

    it("Given the watch screen, when the user types an ENS name and watches it, then no node is read until the submit and the account is watched on Ethereum at ENS's address", async () => {
        l1Holds(ALICE_ETHEREUM)
        await typeName()
        expect(nodeReads).toEqual([])

        fireEvent.click(screen.getByTestId('watch_account_submit_button'))

        await waitFor(
            () => expect(useAccountsStore.getState().accounts).toHaveLength(1),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(ensReads().length).toBeGreaterThan(0)
        expect(
            useAccountsStore.getState().accounts[0].chains.ethereum?.address,
        ).toBe(ALICE_ETHEREUM)
    })

    it('Given ENS holds another address for the name, when the user watches it, then no account is added and the user is told why', async () => {
        l1Holds(ETHEREUM_SENDER_ADDRESS)
        await typeName()

        fireEvent.click(screen.getByTestId('watch_account_submit_button'))

        await waitFor(
            () =>
                expect(Notifier.showNotification).toHaveBeenCalledWith(
                    expect.objectContaining({
                        title: 'send_funds.destination.ens_mismatch_title',
                        description: 'send_funds.destination.ens_mismatch_body',
                    }),
                ),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(useAccountsStore.getState().accounts).toEqual([])
    })
})
