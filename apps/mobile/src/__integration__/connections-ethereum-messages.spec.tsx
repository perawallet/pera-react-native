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

// A fixture eip155 dApp asking an approved Ethereum session to sign messages,
// through the same provider, registry, handler, signing adapter and review
// sheet as `connections-flow.spec.tsx` with only `@reown/walletkit` stubbed.
// The key store signs from known-answer vectors, so what the dApp receives is
// checked with viem itself.

import React, { useEffect, useRef } from 'react'
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type Mock,
} from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { selectEvmConnectAccount } from '@test-utils/connect-account'
import { server, setSuiteUnhandledRequestMode } from '@test-utils/msw-server'
import { setCapabilityOverrides } from '@test-utils/capability-overrides'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { walletKitStub, type FakeWalletKit } from '@test-utils/walletkit-stub'
import {
    findEnabledByTestId,
    getAllPressables,
    isElementDisabled,
} from '@test-utils/rnw'
import { measureScrollBody, scrollBodyTo } from '@test-utils/review-scroll'
import {
    makeProposal,
    makeRequest,
    type RequestOverrides,
    TOPIC as V2_SESSION_TOPIC,
    V2_URI,
} from '@packages/walletconnect/src/v2/__tests__/fakeWalletKit'
import { truncateEvmAddress } from '@packages/chain-ethereum/src/accounts/address-codec'
import { useSigningStore } from '@packages/signing/src/store'
import { __resetSigningActorRegistryForTests } from '@packages/signing/src/hooks/useSigningActorLifecycle'
import {
    ERC721_PERMIT_TYPED_DATA,
    MAIL_TYPED_DATA,
    PERMIT2_SINGLE_TYPED_DATA,
    PERMIT2_SINGLE_UNLIMITED_TYPED_DATA,
    PERMIT_FOR_ALL_TYPED_DATA,
    SENDER,
    SIGNER_KEY_PAIR_ID,
    TRANSFER_AUTHORIZATION_TYPED_DATA,
    VIEM_HELLO_WORLD,
    VIEM_MAIL,
    vectorSignature,
    verifyMessage,
    verifyTypedData,
    pinClockToPermitFixtures,
} from '@packages/chain-ethereum/src/__tests__/testing'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    resetConnectionPairingStateForTesting,
    useConnectionRegistry,
    type ConnectionRegistryClient,
} from '@perawallet/wallet-core-connections'
import { kmsCore } from '@perawallet/wallet-core-kms'
import { usePreferences } from '@perawallet/wallet-core-settings'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import type { ConnectionOrigin } from '@perawallet/wallet-extension-connections'
import type { Optional } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { ConnectionsProvider } from '@modules/connections/shell'
import { SigningOverlays } from '@modules/signing/shell'
import { ALGO25_TEST_ADDRESS } from './__fixtures__/onboarding'

// The integration setup registers whichever chains config enables, and v2
// builds no client without a Reown project id.
vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        config: {
            ...actual.config,
            reownProjectId: 'integration-project-id',
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
    }
})

const ETH_MAINNET = 'eip155:1'
const NOT_A_SESSION_ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const HELLO_WORLD_HEX = '0x68656c6c6f20776f726c64'
const CONFIRM_SLIDE = 'message-signing-confirm-slide'
const REJECT_BUTTON = 'message-signing-reject-button'
const REVIEW_BODY = 'message-signing-review-body'
const SCROLL_HINT = 'review_scroll_hint'
const TYPED_DATA_WARNING = 'message-signing-typed-data-warning'
const SPEND_APPROVAL_WARNING = 'message-signing-spend-approval-warning'
const SPEND_APPROVAL_SPENDER = 'message-signing-spend-approval-spender'
const SPEND_APPROVAL_AMOUNT = 'message-signing-spend-approval-amount-0'
const SPEND_APPROVAL_ASSET = 'message-signing-spend-approval-asset-0'

const ETHEREUM_ACCOUNT: WalletAccount = {
    id: 'eth-msg-account',
    custody: {
        kind: 'local',
        seed: 'bip39',
        hd: { account: 0, keyIndex: 0 },
    },
    chains: { ethereum: { address: SENDER, keyPairId: SIGNER_KEY_PAIR_ID } },
    name: 'Ether',
}

const MULTICHAIN_ACCOUNT: WalletAccount = {
    ...ETHEREUM_ACCOUNT,
    id: 'multichain-msg-account',
    chains: {
        algorand: { address: ALGO25_TEST_ADDRESS, keyPairId: 'algo-key' },
        ...ETHEREUM_ACCOUNT.chains,
    },
}

const signInMessage = (
    domain: string,
    chainId: number,
    resources: string[] = [],
    trailing: string[] = [],
) =>
    `0x${Buffer.from(
        [
            `${domain} wants you to sign in with your Ethereum account:`,
            SENDER,
            '',
            'Click to sign in.',
            '',
            `URI: https://${domain}/`,
            'Version: 1',
            `Chain ID: ${chainId}`,
            'Nonce: 3fp8w2kd',
            'Issued At: 2026-11-20T10:00:00.000Z',
            ...(resources.length > 0
                ? ['Resources:', ...resources.map(uri => `- ${uri}`)]
                : []),
            ...trailing,
        ].join('\n'),
    ).toString('hex')}`

const RECAP = `urn:recap:${Buffer.from(
    JSON.stringify({
        att: { 'https://dapp.example/': { 'crud/update': [{}] } },
    }),
).toString('base64url')}`

const IN_APP_ORIGIN: ConnectionOrigin = { source: 'in-app' }
const VERIFIED: RequestOverrides['verified'] = { validation: 'VALID' }

const captured: { registry: Optional<ConnectionRegistryClient> } = {
    registry: undefined,
}
const RegistryProbe = () => {
    captured.registry = useConnectionRegistry()
    return null
}

// The once-per-device request FAQ is pre-acknowledged so it cannot open a
// competing sheet.
const ConnectionsWithSigning = () => {
    const { setPreference } = usePreferences()
    const acknowledged = useRef(false)
    useEffect(() => {
        if (acknowledged.current) return
        acknowledged.current = true
        setPreference('hasSeenTransactionRequestFAQ', true)
    }, [setPreference])

    return (
        <ConnectionsProvider>
            <RegistryProbe />
            <SigningOverlays />
        </ConnectionsProvider>
    )
}

const findButton = (label: string): Optional<HTMLButtonElement> =>
    getAllPressables().find(button =>
        (button.textContent ?? '').includes(label),
    ) as Optional<HTMLButtonElement>

const waitForWalletKit = (): Promise<FakeWalletKit> =>
    waitFor(
        () => {
            const client = walletKitStub.last()
            if (!client) throw new Error('WalletKit was never initialised')
            return client
        },
        { timeout: 15_000 },
    )

// Connects the Ethereum account over a session that lists the message methods.
const connectSession = async (
    account: WalletAccount = ETHEREUM_ACCOUNT,
): Promise<FakeWalletKit> => {
    renderWithNavigation(ConnectionsWithSigning, 'ConnectionsWithSigning')
    await waitFor(() => {
        expect(captured.registry).toBeTruthy()
    })
    await act(async () => {
        await captured.registry!.pair(V2_URI, { origin: IN_APP_ORIGIN })
    })
    const walletKit = await waitForWalletKit()
    act(() => {
        walletKit.emit(
            'session_proposal',
            makeProposal({
                requiredNamespaces: {
                    eip155: {
                        chains: [ETH_MAINNET],
                        methods: [
                            'personal_sign',
                            'eth_signTypedData_v4',
                            'eth_signTypedData',
                        ],
                        events: [],
                    },
                },
            }),
        )
    })
    await waitFor(() => {
        expect(findButton('common.connect.label')).toBeTruthy()
    })
    await selectEvmConnectAccount(account)
    await waitFor(() => {
        expect(isElementDisabled(findButton('common.connect.label')!)).toBe(
            false,
        )
    })
    fireEvent.click(findButton('common.connect.label')!)
    await waitFor(() => {
        expect(walletKit.approveSession).toHaveBeenCalledTimes(1)
    })
    await waitFor(async () => {
        expect(
            await getProvider().connections.store.get(V2_SESSION_TOPIC),
        ).toBeTruthy()
    })
    return walletKit
}

const send = (
    walletKit: FakeWalletKit,
    method: string,
    params: unknown[],
    id = 1,
    verified?: RequestOverrides['verified'],
) =>
    act(() => {
        walletKit.emit(
            'session_request',
            makeRequest({ id, method, params, chainId: ETH_MAINNET, verified }),
        )
    })

const answerOf = async (walletKit: FakeWalletKit) => {
    await waitFor(
        () => {
            expect(walletKit.respondSessionRequest).toHaveBeenCalledTimes(1)
        },
        { timeout: 15_000 },
    )
    return (walletKit.respondSessionRequest as Mock).mock.calls[0][0].response
}

describe('Flow: an eip155 dApp asks for a message signature', () => {
    setSuiteUnhandledRequestMode('bypass')

    beforeEach(async () => {
        // Actors and the queue are module state, so one test's leftover would
        // hold every later review behind it.
        __resetSigningActorRegistryForTests()
        useSigningStore.getState().resetState()
        resetTestKeystore()
        walletKitStub.reset()
        captured.registry = undefined
        useAccountsStore.getState().setAccounts([ETHEREUM_ACCOUNT])
        await getProvider().connections.store.clear()
        resetConnectionPairingStateForTesting()
        vi.clearAllMocks()
        setCapabilityOverrides({ dappConnect: true }, 'ethereum')
        vi.spyOn(kmsCore, 'sign').mockImplementation(async (_id, payload) =>
            vectorSignature(payload),
        )
        // The review sheet looks the peer up in the projects API.
        server.use(http.get('*/v1/projects/', () => HttpResponse.json([])))
    })

    afterEach(async () => {
        vi.restoreAllMocks()
        vi.useRealTimers()
        await getProvider().connections.store.clear()
        useAccountsStore.getState().setAccounts([])
        useRemoteConfigStore.getState().resetState()
    })

    it('Given a connected session, when the dApp sends personal_sign and the user slides to confirm, then the dApp receives a signature viem verifies for the signer', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'personal_sign', [HELLO_WORLD_HEX, SENDER])
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )
        expect(screen.queryByTestId(TYPED_DATA_WARNING)).toBeNull()
        fireEvent.click(screen.getByTestId(CONFIRM_SLIDE))

        const response = await answerOf(walletKit)
        expect(response.result).toBe(VIEM_HELLO_WORLD)
        await expect(
            verifyMessage({
                address: SENDER,
                message: 'hello world',
                signature: response.result,
            }),
        ).resolves.toBe(true)
    })

    it.each([
        {
            kind: 'personal_sign',
            method: 'personal_sign',
            params: [HELLO_WORLD_HEX, SENDER],
            signature: VIEM_HELLO_WORLD,
        },
        {
            kind: 'typed data',
            method: 'eth_signTypedData_v4',
            params: [SENDER, JSON.stringify(MAIL_TYPED_DATA)],
            signature: VIEM_MAIL,
        },
    ])(
        'Given a connected session, when the dApp sends $kind taller than the review, then Confirm waits behind the scroll hint until the review is scrolled to its end, and the dApp then receives a signature',
        async ({ method, params, signature }) => {
            const walletKit = await connectSession()

            send(walletKit, method, params)
            await waitFor(
                () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
                { timeout: 15_000 },
            )
            measureScrollBody(REVIEW_BODY, 400, 2000)

            expect(isElementDisabled(screen.getByTestId(CONFIRM_SLIDE))).toBe(
                true,
            )
            expect(screen.getByTestId(SCROLL_HINT)).toBeTruthy()

            scrollBodyTo(REVIEW_BODY, 1600)
            fireEvent.click(await findEnabledByTestId(CONFIRM_SLIDE))

            expect(screen.queryByTestId(SCROLL_HINT)).toBeNull()
            expect((await answerOf(walletKit)).result).toBe(signature)
        },
    )

    it('Given an account on Algorand and Ethereum, when the dApp sends personal_sign, then the review names the account by its 0x address, never its Algorand address', async () => {
        useAccountsStore.getState().setAccounts([MULTICHAIN_ACCOUNT])
        const walletKit = await connectSession(MULTICHAIN_ACCOUNT)

        send(walletKit, 'personal_sign', [HELLO_WORLD_HEX, SENDER])
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )

        const review = document.body.textContent ?? ''
        expect(review).toContain(truncateEvmAddress(SENDER))
        expect(review).not.toContain(ALGO25_TEST_ADDRESS.slice(0, 5))
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        expect((await answerOf(walletKit)).error).toMatchObject({ code: 4001 })
    })

    it('Given a connected session, when the dApp sends a Sign-In with Ethereum message for its own domain on another chain, then the review is titled by the domain, lists the parsed fields and notes the chain', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'personal_sign', [
            signInMessage('dapp.example', 8453),
            SENDER,
        ])
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )

        expect(screen.getByText('signing.sign_in.title')).toBeTruthy()
        expect(screen.getByTestId('sign_in_domain').textContent).toContain(
            'dapp.example',
        )
        expect(screen.getByTestId('sign_in_nonce').textContent).toContain(
            '3fp8w2kd',
        )
        expect(screen.getByTestId('sign_in_other_chain')).toBeTruthy()
        expect(screen.queryByTestId('sign_in_other_address')).toBeNull()
        expect(screen.queryByTestId('sign_in_site_mismatch')).toBeNull()
        expect(screen.queryByTestId('sign_in_grants_warning')).toBeNull()
        expect(screen.getByTestId('sign_in_advanced')).toBeTruthy()
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        expect((await answerOf(walletKit)).error).toMatchObject({ code: 4001 })
    })

    it('Given a connected session, when the dApp sends a Sign-In with Ethereum message whose resources include a ReCap, then the review lists each resource and warns of the permissions it grants', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'personal_sign', [
            signInMessage('dapp.example', 1, ['ipfs://bafy', RECAP]),
            SENDER,
        ])
        await waitFor(
            () =>
                expect(
                    screen.getByTestId('sign_in_grants_warning'),
                ).toBeTruthy(),
            { timeout: 15_000 },
        )

        expect(screen.getByTestId('sign_in_grant_0').textContent).toContain(
            'crud/update',
        )
        expect(screen.getByTestId('sign_in_resource_0').textContent).toContain(
            'ipfs://bafy',
        )
        expect(screen.getByTestId('sign_in_resource_1').textContent).toContain(
            'urn:recap:',
        )
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        expect((await answerOf(walletKit)).error).toMatchObject({ code: 4001 })
    })

    it('Given a connected session, when the dApp sends a Sign-In with Ethereum message for another domain from a site Verify vouches for, then the review warns that the sign-in is for another site', async () => {
        const walletKit = await connectSession()

        send(
            walletKit,
            'personal_sign',
            [signInMessage('opensea.io', 1), SENDER],
            1,
            VERIFIED,
        )
        await waitFor(
            () =>
                expect(
                    screen.getByTestId('sign_in_site_mismatch'),
                ).toBeTruthy(),
            { timeout: 15_000 },
        )

        expect(screen.queryByTestId('sign_in_other_chain')).toBeNull()
        expect(screen.queryByTestId('sign_in_malformed')).toBeNull()
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        expect((await answerOf(walletKit)).error).toMatchObject({ code: 4001 })
    })

    it('Given a connected session, when the dApp sends a Sign-In with Ethereum message for another domain from a verified site with a ReCap and an extra trailing line, then the review keeps the site and permission warnings and flags the unexpected content', async () => {
        const walletKit = await connectSession()

        send(
            walletKit,
            'personal_sign',
            [
                signInMessage('opensea.io', 1, [RECAP], ['Note: ignore me']),
                SENDER,
            ],
            1,
            VERIFIED,
        )
        await waitFor(
            () => expect(screen.getByTestId('sign_in_malformed')).toBeTruthy(),
            { timeout: 15_000 },
        )

        expect(screen.getByText('signing.sign_in.title')).toBeTruthy()
        expect(screen.getByTestId('sign_in_site_mismatch')).toBeTruthy()
        expect(screen.getByTestId('sign_in_grants_warning')).toBeTruthy()
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        expect((await answerOf(walletKit)).error).toMatchObject({ code: 4001 })
    })

    it('Given a connected session, when the dApp sends eth_signTypedData_v4 as a JSON string and the user slides to confirm, then the dApp receives a signature viem verifies for the signer', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData_v4', [
            SENDER,
            JSON.stringify(MAIL_TYPED_DATA),
        ])
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )
        expect(screen.getByTestId(TYPED_DATA_WARNING)).toBeTruthy()
        expect(screen.queryByTestId(SPEND_APPROVAL_WARNING)).toBeNull()
        fireEvent.click(screen.getByTestId(CONFIRM_SLIDE))

        const response = await answerOf(walletKit)
        expect(response.result).toBe(VIEM_MAIL)
        await expect(
            verifyTypedData({
                address: SENDER,
                signature: response.result,
                ...MAIL_TYPED_DATA,
            }),
        ).resolves.toBe(true)
    })

    it('Given a connected session, when the dApp sends unversioned eth_signTypedData with a v4 object and the user slides to confirm, then the review shows the typed-data warning and the dApp receives a signature viem verifies for the signer', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData', [
            SENDER,
            JSON.stringify(MAIL_TYPED_DATA),
        ])
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )
        expect(screen.getByTestId(TYPED_DATA_WARNING)).toBeTruthy()
        fireEvent.click(screen.getByTestId(CONFIRM_SLIDE))

        const response = await answerOf(walletKit)
        expect(response.result).toBe(VIEM_MAIL)
        await expect(
            verifyTypedData({
                address: SENDER,
                signature: response.result,
                ...MAIL_TYPED_DATA,
            }),
        ).resolves.toBe(true)
    })

    it('Given a connected session, when the dApp sends eth_signTypedData with a v1 array, then it is answered 4200 and no review opens', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData', [
            [{ type: 'string', name: 'Message', value: 'Hi, Alice!' }],
            SENDER,
        ])

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: 4200 })
        expect(screen.queryByTestId('sign-request-view')).toBeNull()
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it('Given a connected session, when the dApp sends a Permit2 PermitSingle whose declared EIP712Domain leaves out chainId, then it is answered -32602 and no review opens', async () => {
        pinClockToPermitFixtures()
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData_v4', [
            SENDER,
            JSON.stringify({
                ...PERMIT2_SINGLE_TYPED_DATA,
                types: {
                    EIP712Domain: [
                        { name: 'name', type: 'string' },
                        { name: 'verifyingContract', type: 'address' },
                    ],
                    ...PERMIT2_SINGLE_TYPED_DATA.types,
                },
            }),
        ])

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: -32_602 })
        expect(screen.queryByTestId('sign-request-view')).toBeNull()
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it('Given a connected session, when the dApp sends a Permit2 PermitSingle whose signature deadline has already passed, then it is answered -32602 and no review opens', async () => {
        const walletKit = await connectSession()

        // On the real clock the fixture's 2026-01-31 deadline has lapsed.
        send(walletKit, 'eth_signTypedData_v4', [
            SENDER,
            JSON.stringify(PERMIT2_SINGLE_TYPED_DATA),
        ])

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: -32_602 })
        expect(screen.queryByTestId('sign-request-view')).toBeNull()
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it('Given a connected session, when the dApp sends a Permit2 PermitSingle for an unlimited amount, then the review shows the network, the spender, an unlimited amount with its warning and one expiry row for an expiration that matches the signature deadline, and cancelling answers 4001', async () => {
        pinClockToPermitFixtures()
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData_v4', [
            SENDER,
            JSON.stringify(PERMIT2_SINGLE_UNLIMITED_TYPED_DATA),
        ])
        await waitFor(
            () =>
                expect(screen.getByTestId(SPEND_APPROVAL_WARNING)).toBeTruthy(),
            { timeout: 15_000 },
        )
        expect(screen.getByTestId(SPEND_APPROVAL_SPENDER)).toBeTruthy()
        expect(screen.queryByTestId(TYPED_DATA_WARNING)).toBeNull()
        expect(screen.getByTestId(SPEND_APPROVAL_AMOUNT).textContent).toContain(
            'signing.spend_approval.unlimited',
        )
        expect(
            screen.getByTestId('message-signing-spend-approval-deadline'),
        ).toBeTruthy()
        expect(
            screen.queryByTestId(
                'message-signing-spend-approval-signature-deadline',
            ),
        ).toBeNull()
        expect(
            screen.getByTestId('message-signing-spend-approval-unlimited-0'),
        ).toBeTruthy()
        expect(screen.getByTestId('review_network')).toBeTruthy()
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: 4001 })
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it('Given a connected session, when the dApp sends a Permit2 PermitSingle for a limited amount, then the review shows the spender and the base-unit amount instead of unlimited', async () => {
        pinClockToPermitFixtures()
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData_v4', [
            SENDER,
            JSON.stringify(PERMIT2_SINGLE_TYPED_DATA),
        ])
        await waitFor(
            () =>
                expect(screen.getByTestId(SPEND_APPROVAL_WARNING)).toBeTruthy(),
            { timeout: 15_000 },
        )
        // Checksummed and shortened as every EVM address is, not in Algorand's form.
        expect(
            screen.getByTestId(SPEND_APPROVAL_SPENDER).textContent,
        ).toContain('0x7099...79C8')
        await waitFor(
            () =>
                expect(
                    screen.getByTestId(SPEND_APPROVAL_AMOUNT).textContent,
                ).toContain('1,000,000'),
            { timeout: 15_000 },
        )
        // The token has no record here, so the figure must say what it counts.
        expect(screen.getByTestId(SPEND_APPROVAL_AMOUNT).textContent).toContain(
            'ethereum.contract_action.base_units',
        )
        expect(
            screen.getByTestId(SPEND_APPROVAL_AMOUNT).textContent,
        ).not.toContain('signing.spend_approval.unlimited')
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        await answerOf(walletKit)
    })

    it('Given a connected session, when the dApp sends an ERC-721 Permit, then the review shows the NFT by collection and token id, with no amount and the NFT spend warning', async () => {
        pinClockToPermitFixtures()
        const walletKit = await connectSession()

        send(walletKit, 'eth_signTypedData_v4', [
            SENDER,
            JSON.stringify(ERC721_PERMIT_TYPED_DATA),
        ])
        await waitFor(
            () =>
                expect(screen.getByTestId(SPEND_APPROVAL_WARNING)).toBeTruthy(),
            { timeout: 15_000 },
        )
        expect(screen.getByTestId(SPEND_APPROVAL_ASSET).textContent).toContain(
            'transactions.list_item.nft_subtitle',
        )
        expect(screen.queryByTestId(SPEND_APPROVAL_AMOUNT)).toBeNull()

        fireEvent.click(screen.getByTestId(SPEND_APPROVAL_WARNING))
        await waitFor(() =>
            expect(
                screen.getByTestId('message-signing-spend-approval-row-spend')
                    .textContent,
            ).toContain('signing.spend_approval.nft_spend_warning'),
        )
        expect(
            screen.queryByTestId(
                'message-signing-spend-approval-row-unlimited',
            ),
        ).toBeNull()
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))
        await answerOf(walletKit)
    })

    it.each([
        [
            'a TransferWithAuthorization',
            TRANSFER_AUTHORIZATION_TYPED_DATA,
            'signing.spend_approval.transfer_title',
            true,
        ],
        [
            'a PermitForAll',
            PERMIT_FOR_ALL_TYPED_DATA,
            'signing.spend_approval.allow_title_unknown_assets',
            false,
        ],
    ])(
        'Given a connected session, when the dApp sends %s, then the review says what it moves and to whom instead of the generic warning',
        async (_, typedData, title, hasAmount) => {
            pinClockToPermitFixtures()
            const walletKit = await connectSession()

            send(walletKit, 'eth_signTypedData_v4', [
                SENDER,
                JSON.stringify(typedData),
            ])
            await waitFor(
                () =>
                    expect(
                        screen.getByTestId(SPEND_APPROVAL_WARNING),
                    ).toBeTruthy(),
                { timeout: 15_000 },
            )

            expect(screen.queryByTestId(TYPED_DATA_WARNING)).toBeNull()
            expect(
                screen.getByTestId('message-signing-spend-approval-title')
                    .textContent,
            ).toContain(title)
            expect(
                screen.getByTestId(SPEND_APPROVAL_SPENDER).textContent,
            ).toContain('0x7099...79C8')
            expect(!!screen.queryByTestId(SPEND_APPROVAL_AMOUNT)).toBe(
                hasAmount,
            )
            fireEvent.click(screen.getByTestId(REJECT_BUTTON))
            await answerOf(walletKit)
        },
    )

    it('Given a message awaiting review, when the user cancels, then the dApp is answered 4001 and nothing is signed', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'personal_sign', [HELLO_WORLD_HEX, SENDER])
        await waitFor(
            () => expect(screen.getByTestId(REJECT_BUTTON)).toBeTruthy(),
            { timeout: 15_000 },
        )
        fireEvent.click(screen.getByTestId(REJECT_BUTTON))

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: 4001 })
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it('Given a signer that is not a session account, when the dApp sends personal_sign, then it is answered 4100 and no review opens', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'personal_sign', [
            HELLO_WORLD_HEX,
            NOT_A_SESSION_ACCOUNT,
        ])

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: 4100 })
        expect(screen.queryByTestId('sign-request-view')).toBeNull()
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it('Given a connected session, when the dApp sends eth_sign, then it is answered 4200 and no review opens', async () => {
        const walletKit = await connectSession()

        send(walletKit, 'eth_sign', [SENDER, HELLO_WORLD_HEX])

        const response = await answerOf(walletKit)
        expect(response.error).toMatchObject({ code: 4200 })
        expect(screen.queryByTestId('sign-request-view')).toBeNull()
        expect(kmsCore.sign).not.toHaveBeenCalled()
    })

    it.each([
        ['personal_sign', [HELLO_WORLD_HEX, SENDER]],
        ['eth_signTypedData_v4', [SENDER, JSON.stringify(MAIL_TYPED_DATA)]],
        ['eth_signTypedData', [SENDER, MAIL_TYPED_DATA]],
    ])(
        'Given a connected session, when messageSigning is switched off for Ethereum and the dApp sends %s, then it is answered 4200 and no review opens',
        async (method, params) => {
            const walletKit = await connectSession()
            setCapabilityOverrides(
                { dappConnect: true, messageSigning: false },
                'ethereum',
            )

            send(walletKit, method, params)

            const response = await answerOf(walletKit)
            expect(response.error).toMatchObject({ code: 4200 })
            expect(screen.queryByTestId('sign-request-view')).toBeNull()
            expect(screen.queryByTestId(CONFIRM_SLIDE)).toBeNull()
            expect(kmsCore.sign).not.toHaveBeenCalled()
        },
    )

    it('Given a personal_sign queued behind another, when messageSigning is switched off before its review is confirmed, then it is answered 4200 and only the first is signed', async () => {
        const walletKit = await connectSession()
        const responses = () =>
            (walletKit.respondSessionRequest as Mock).mock.calls.map(
                ([{ response }]) => response,
            )

        send(walletKit, 'personal_sign', [HELLO_WORLD_HEX, SENDER], 1)
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )
        send(walletKit, 'personal_sign', [HELLO_WORLD_HEX, SENDER], 2)
        fireEvent.click(screen.getByTestId(CONFIRM_SLIDE))
        await waitFor(() => expect(responses()).toHaveLength(1), {
            timeout: 15_000,
        })
        expect(responses()[0]).toMatchObject({
            id: 1,
            result: VIEM_HELLO_WORLD,
        })

        setCapabilityOverrides(
            { dappConnect: true, messageSigning: false },
            'ethereum',
        )
        await waitFor(
            () => expect(screen.getByTestId(CONFIRM_SLIDE)).toBeTruthy(),
            { timeout: 15_000 },
        )
        fireEvent.click(screen.getByTestId(CONFIRM_SLIDE))

        await waitFor(() => expect(responses()).toHaveLength(2), {
            timeout: 15_000,
        })
        expect(responses()[1]).toMatchObject({ id: 2, error: { code: 4200 } })
        expect(kmsCore.sign).toHaveBeenCalledTimes(1)
    })
})
