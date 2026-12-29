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

// An Android phone that attested on an earlier launch keeps EVM fiat values
// when Play Integrity fails on this one: the saved token still opens the price
// route.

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
import {
    cleanup,
    renderHook,
    screen,
    waitFor,
    within,
} from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { http, HttpResponse } from 'msw'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { server } from '@test-utils/msw-server'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const withBackend = await (
        await import('@packages/chain-ethereum/src/__tests__/pera-backend')
    ).withEthereumPeraBackend(importOriginal)
    const { isEvmChainId } =
        await import('@perawallet/wallet-core-chain-contract')
    return {
        ...withBackend,
        config: {
            ...withBackend.config,
            appEnvironment: 'production',
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
        // The chain context reads services from here, not hasPeraService.
        peraServicesFor: (scope: ChainScope) =>
            isEvmChainId(scope.chainId)
                ? new Set(['blockFollowing', 'assets', 'prices', 'history'])
                : withBackend.peraServicesFor(scope),
    }
})

// The integration setup loads the Pera query client before this file's config
// mock exists, and the client reads its deployments once, so everything under
// test is loaded afresh.
vi.resetModules()
vi.doMock(
    '@react-navigation/native',
    () => import('@test-utils/test-navigator'),
)
vi.doMock('@react-navigation/native-stack', async () => ({
    createNativeStackNavigator: (await import('@test-utils/test-navigator'))
        .createNativeStackNavigator,
}))
const { setTestTheme } = await import('@test-utils/test-theme')
const { getTheme } = await import('@theme/theme')
setTestTheme(getTheme('light'))
const { insertAssetHolding, upsertAccountChainState, useAccountsStore } =
    await import('@perawallet/wallet-core-accounts')
const { fetchAndPersistPrices, nativeAssetFor, upsertAssets } =
    await import('@perawallet/wallet-core-assets')
const { useAppIntegrityBootstrap, useAppIntegrityStore } =
    await import('@perawallet/wallet-core-app-integrity')
const { queryClient } = await import('@perawallet/wallet-core-shared')
const { getProvider } = await import('@perawallet/wallet-extension-provider')
const { MemorySecureItemService } =
    await import('@perawallet/wallet-extension-platform/test-utils')
const { peraEvmAssetHandlers, unknownAssetItem } =
    await import('@packages/chain-ethereum/src/assets/api/msw-handlers')
const { renderWithNavigation } =
    await import('@test-utils/renderWithNavigation')
const { resetTestDatabase, setupTestDatabase, teardownTestDatabase } =
    await import('@test-utils/database-setup')
const { AccountMenu } =
    await import('@modules/accounts/components/AccountMenu/AccountMenu')

const ETH_ADDRESS = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'
const ETH_SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const ETH_CAIP19 = 'eip155:1/slip44:60'

const ETH_ACCOUNT: WalletAccount = {
    id: 'eth-1',
    custody: { kind: 'local', seed: null },
    chains: { ethereum: { address: ETH_ADDRESS, keyPairId: 'e-key' } },
    name: 'Eth main',
}

// 1.5 ETH, unpriced until the sync below asks.
const seedEthereumBalance = async () => {
    const eth = nativeAssetFor('ethereum')
    await upsertAssets({ items: [eth], scope: ETH_SCOPE })
    await upsertAccountChainState({
        accountAddress: ETH_ADDRESS,
        scope: ETH_SCOPE,
        nativeBalance: new Decimal('1500000000000000000'),
        chainData: { family: 'evm', nonce: { latest: 0, pending: 0 } },
    })
    await insertAssetHolding({
        accountAddress: ETH_ADDRESS,
        assetId: eth.assetId,
        scope: ETH_SCOPE,
        amount: new Decimal('1500000000000000000'),
    })
}

const noop = () => {}

describe('Flow: EVM fiat on an Android launch where Play Integrity fails', () => {
    const attest = vi.fn()

    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        useAppIntegrityStore.getState().resetState()
        useAccountsStore.getState().setAccounts([ETH_ACCOUNT])

        const provider = getProvider()
        Object.assign(provider.deviceInfo, {
            getAppEnvironment: () => 'production',
            getDevicePlatform: () => 'android',
            getDeviceInstallationID: async () => 'device-1',
        })
        attest.mockReset().mockRejectedValue(
            Object.assign(new Error('cannot bind to the Play Store'), {
                code: 'ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE',
            }),
        )
        Object.assign(provider, {
            appIntegrity: { isSupported: async () => true, attest },
            secureItem: new MemorySecureItemService(),
        })
        // Saved by an earlier launch, and close enough to expiry to renew.
        await provider.secureItem.write(
            'pera.integrityToken.live',
            new TextEncoder().encode(
                JSON.stringify({
                    integrityToken: 'saved-token',
                    expiresAt: new Date(
                        Date.now() + 3 * 24 * 60 * 60 * 1000,
                    ).toISOString(),
                    deviceInstallationId: 'device-1',
                }),
            ),
        )
        server.use(
            http.post('*/api/v3/public/integrity/challenge', () =>
                HttpResponse.json({ challenge: 'challenge-1' }),
            ),
            ...peraEvmAssetHandlers({
                assets: {
                    [ETH_CAIP19]: {
                        ...unknownAssetItem(ETH_CAIP19),
                        usd_value: '2000.000000000000000000000000',
                    },
                },
            }),
        )
    })

    afterEach(() => {
        cleanup()
        useAccountsStore.getState().setAccounts([])
        useAppIntegrityStore.getState().resetState()
    })

    it('Given a token saved by an earlier launch, when attestation fails, then the Ethereum row and the total still show fiat', async () => {
        renderHook(() => useAppIntegrityBootstrap())
        await seedEthereumBalance()
        await fetchAndPersistPrices(
            [nativeAssetFor('ethereum').assetId],
            ETH_SCOPE,
        )

        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={noop}
                    onAddAccount={noop}
                    onOpenSort={noop}
                />
            ),
            'AccountMenuHost',
        )

        const row = () =>
            screen.getByTestId(`account_switcher_row_${ETH_ADDRESS}`)
        await waitFor(
            () => {
                expect(within(row()).getByText(/3,000\.00/)).toBeTruthy()
                expect(
                    screen.getByTestId('portfolio_total_value').textContent,
                ).toMatch(/^\$ ?3,000\.00$/)
            },
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(screen.queryByText('---')).toBeNull()
        expect(attest).toHaveBeenCalled()
    })

    it.each([
        { deployment: 'live', outcome: 'forgotten', isKept: false },
        { deployment: 'developer', outcome: 'kept', isKept: true },
    ] as const)(
        'Given a restored live token, when the $deployment deployment calls it invalid, then the saved token is $outcome',
        async ({ deployment, isKept }) => {
            const refused = vi.fn()
            server.use(
                http.get('*/api/v1/probe/', () => {
                    refused()
                    return HttpResponse.json(
                        { code: 'APP_INTEGRITY_TOKEN_INVALID' },
                        { status: 403 },
                    )
                }),
            )
            renderHook(() => useAppIntegrityBootstrap())
            await waitFor(() =>
                expect(useAppIntegrityStore.getState().integrityToken).toBe(
                    'saved-token',
                ),
            )

            await queryClient({
                backend: 'pera',
                deployment,
                method: 'GET',
                url: '/api/v1/probe/',
            }).catch(() => {})

            expect(refused).toHaveBeenCalled()
            await waitFor(async () =>
                expect(
                    (await getProvider().secureItem.read(
                        'pera.integrityToken.live',
                    )) !== null,
                ).toBe(isKept),
            )
        },
    )
})
