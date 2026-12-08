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

// The shipped connections path: `ConnectionsProvider` → the registry → the
// WalletConnect v1 and v2 handlers → `ConnectionApprovalView` → the signing
// adapter. Both protocols are covered here; `connections-origin.spec.tsx`
// covers what the pairing origin does after approval and
// `connections-quantum-fee.spec.tsx` the quantum fee override.
//
// Only the bottom-level transports are stubbed (via vitest resolve.alias):
// `@perawallet/walletconnect` for v1, `@reown/walletkit` for v2. Everything
// above them — provider, registry, both handlers, approval sheet, signing
// adapter — is production code, which is what makes the v2 cases below the
// acceptance test for the abstraction: registering a second protocol touched
// the provider's `register` calls and nothing else.

import React, { useEffect, useRef } from 'react'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type MockInstance,
} from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { Address, Transaction, TransactionType } from 'algosdk'
import { http, HttpResponse } from 'msw'
import {
    decodeSignedTransaction,
    encodeTransaction,
    encodeTransactionRaw,
    rawTransactionsMatch,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import {
    mockAlgodAccountInformation,
    mockAlgodSimulate,
    mockAlgodStatus,
    mockAlgodTransactionParams,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'

import { render } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { server, setSuiteUnhandledRequestMode } from '@test-utils/msw-server'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import {
    buildPaymentTransaction,
    seedAlgo25Signer,
} from '@test-utils/signing-review'
import { walletConnectClientStub } from '@test-utils/walletconnect-client-stub'
import { walletKitStub, type FakeWalletKit } from '@test-utils/walletkit-stub'
// The v2 handler's own fixtures, reached by path: the WalletKit fake is a
// test-only module and must never gain a package export the prod-bundle guard
// would then have to police.
import type { WalletKitVerifyContext } from '@packages/walletconnect/src/v2/client'
import {
    makeProposal,
    makeRequest,
    TESTNET_CHAIN_ID,
    TOPIC as V2_SESSION_TOPIC,
    V2_URI,
} from '@packages/walletconnect/src/v2/__tests__/fakeWalletKit'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    usePreferences,
    useSettingsStore,
} from '@perawallet/wallet-core-settings'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import {
    AlgorandWalletConnectChainId,
    WalletConnectDeclinedRequestError,
} from '@perawallet/wallet-core-walletconnect'
import { GenesisHashMismatchError } from '@perawallet/wallet-core-signing'
import {
    resetConnectionPairingStateForTesting,
    useConnectionRegistry,
    type ConnectionRegistryClient,
} from '@perawallet/wallet-core-connections'
import type { ConnectionOrigin } from '@perawallet/wallet-extension-connections'
import {
    decodeFromBase64,
    encodeToBase64,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useDeepLink } from '@modules/deeplink/hooks/useDeepLink'
import { ConnectionsProvider } from '@modules/connections/shell'
import { BottomSheetManager } from '@modules/bottom-sheet'
import { SigningOverlays } from '@modules/signing/shell'
import { UserPreferences } from '@constants/user-preferences'

import {
    closestPressable,
    getAllPressables,
    isElementDisabled,
} from '@test-utils/rnw'
import { ALGO25_TEST_ADDRESS, HD_TEST_ADDRESS } from './__fixtures__/onboarding'
import { QUANTUM_TEST_ADDRESS } from './__fixtures__/quantum'
import { addressOf } from './__fixtures__/accounts'
import {
    recordAnalyticsEvents,
    type AnalyticsRecorder,
} from '@test-utils/analytics-recorder'
import { expectFlowEvents } from './__fixtures__/analytics-flows'

// v2 has no anonymous mode: with no Reown project id the handler reports
// itself unavailable and builds no client at all. `generated-env.ts` is
// gitignored and carries one only where the secret is in the environment, so
// the flow would pass or fail by machine. Everything else in the module stays
// real.
vi.mock('@perawallet/wallet-core-config', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-config')
    >('@perawallet/wallet-core-config')
    return {
        ...actual,
        config: { ...actual.config, reownProjectId: 'integration-project-id' },
    }
})

const SIGNING_ACCOUNT: WalletAccount = {
    id: 'conn-a',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: { address: ALGO25_TEST_ADDRESS, keyPairId: 'conn-a-key' },
    },
    name: 'Trading',
}
const OTHER_ACCOUNT: WalletAccount = {
    id: 'conn-b',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: HD_TEST_ADDRESS, keyPairId: 'conn-b-key' } },
    name: 'DeFi',
}

// No key behind it: the approval gate only asks which account TYPE is selected.
const QUANTUM_ACCOUNT: WalletAccount = {
    id: 'conn-q',
    custody: { kind: 'local', seed: 'quantum' },
    chains: {
        algorand: { address: QUANTUM_TEST_ADDRESS, keyPairId: 'conn-q-key' },
    },
    name: 'Falcon',
}

const SLIDE_TEST_ID = 'signing-confirm-slide'
const QUANTUM_DAPP_WARNING_TEST_ID = 'quantum-dapp-warning-sheet'

// Canonical testnet genesis hash — the active network in these tests is
// mainnet, so a transaction carrying this hash must be rejected before signing.
// Re-wrapped so it is the same realm algosdk's constructor validates against.
const TESTNET_GENESIS_HASH = new Uint8Array(
    decodeFromBase64('SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI='),
)

// 'in-app' suppresses the post-approval success sheet, which would otherwise
// sit over the surface the next sheet needs.
const IN_APP_ORIGIN: ConnectionOrigin = { source: 'in-app' }

// The registry lives inside the provider, so the only honest way to start a
// pairing is the hook every real caller uses.
type DeepLinkDispatch = ReturnType<typeof useDeepLink>['handleDeepLink']
const captured: {
    registry: Optional<ConnectionRegistryClient>
    handleDeepLink: Optional<DeepLinkDispatch>
} = {
    registry: undefined,
    handleDeepLink: undefined,
}
const RegistryProbe = () => {
    captured.registry = useConnectionRegistry()
    return null
}

// The scanner's front door: `useQRScannerView` hands a scanned string to this
// exact function, and it is the parser — not the registry — that decides
// whether a v2 URI ever reaches a handler.
const DeepLinkProbe = () => {
    captured.handleDeepLink = useDeepLink().handleDeepLink
    return null
}

const findButton = (label: string): Optional<HTMLButtonElement> =>
    getAllPressables().find(button =>
        (button.textContent ?? '').includes(label),
    ) as Optional<HTMLButtonElement>

const rowFor = (name: string): HTMLButtonElement => {
    const matches = screen.getAllByText((_, node) =>
        (node?.textContent ?? '').includes(name),
    )
    const leaf = matches.find(el => el.children.length === 0) ?? matches[0]
    const button = closestPressable(leaf)
    if (!button) throw new Error(`Row not found for "${name}"`)
    return button as HTMLButtonElement
}

const mountProvider = async () => {
    const rendered = render(
        <>
            <ConnectionsProvider>
                <RegistryProbe />
                <DeepLinkProbe />
            </ConnectionsProvider>
            <BottomSheetManager />
        </>,
    )
    await waitFor(() => {
        expect(captured.registry).toBeTruthy()
        expect(captured.handleDeepLink).toBeTruthy()
    })
    return rendered
}

/**
 * The provider next to the review sheet, as `RootComponent` mounts them: the
 * signing adapter inside `ConnectionsProvider` enqueues the request and
 * `SigningOverlays` is what turns it into a signature. The once-per-device
 * request FAQ is pre-acknowledged so it cannot open a competing sheet.
 */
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

// Inside a navigator: the review sheet's own screens use navigation, and
// `renderWithNavigation` mounts the one `BottomSheetManager` both the approval
// and the signing sheets are requested from.
const mountProviderWithSigning = async () => {
    renderWithNavigation(ConnectionsWithSigning, 'ConnectionsWithSigning')
    await waitFor(() => {
        expect(captured.registry).toBeTruthy()
    })
}

/** Pairs and delivers a handshake the way the relay would. */
const pairAndHandshake = async (
    peerName: string,
    opts?: { url?: string; origin?: ConnectionOrigin },
) => {
    await act(async () => {
        await captured.registry!.pair(
            `wc:${Math.random()}@1?bridge=https://relay.example.test&key=ff`,
            opts?.origin ? { origin: opts.origin } : undefined,
        )
    })
    const connector = walletConnectClientStub.last()
    if (!connector) throw new Error('No connector instance captured')

    act(() => {
        connector.fire('session_request', null, {
            id: 42,
            params: [
                {
                    peerMeta: {
                        name: peerName,
                        description: '',
                        url: opts?.url ?? 'https://connections-dapp.example',
                        icons: [],
                    },
                    chainId: AlgorandWalletConnectChainId.mainnet,
                    permissions: ['algo_signTxn'],
                },
            ],
        })
    })
    return connector
}

const payTransactionFrom = (sender: string): Transaction =>
    new Transaction({
        type: TransactionType.pay,
        sender: Address.fromString(sender),
        suggestedParams: {
            fee: 1000n,
            minFee: 1000n,
            flatFee: true,
            firstValid: 1000n,
            lastValid: 2000n,
            genesisID: 'mainnet-v1.0',
            genesisHash: new Uint8Array(32).fill(0xab),
        },
        paymentParams: {
            receiver: Address.fromString(addressOf(SIGNING_ACCOUNT)),
            amount: 1_000_000n,
        },
    })

const approveViaUi = async (accountName: string) => {
    await waitFor(() => {
        expect(findButton('common.connect.label')).toBeTruthy()
    })
    fireEvent.click(rowFor(accountName))
    await waitFor(() => {
        expect(isElementDisabled(findButton('common.connect.label')!)).toBe(
            false,
        )
    })
    fireEvent.click(findButton('common.connect.label')!)
}

// `approveSession` fires before the record is written, and the handler answers
// a follow-up request against the STORED session.
const waitForStoredConnection = async (clientId: string) => {
    await waitFor(async () => {
        expect(await getProvider().connections.store.get(clientId)).toBeTruthy()
    })
}

// A long budget on purpose: the client only appears at the END of the boot
// sequence — keystore hydration, the migration gate, the legacy import — which
// takes well over `waitFor`'s default second when the whole integration project
// is running in parallel.
const waitForWalletKit = (): Promise<FakeWalletKit> =>
    waitFor(
        () => {
            const client = walletKitStub.last()
            if (!client) throw new Error('WalletKit was never initialised')
            return client
        },
        { timeout: 15_000 },
    )

/**
 * The v2 counterpart of `pairAndHandshake`: pairs on a `wc:…@2` URI and
 * delivers the proposal the relay would. With no v2 session stored, the
 * client is only started by that first pairing, so it is read after `pair`.
 */
const pairAndProposeV2 = async (
    verified?: Partial<WalletKitVerifyContext['verified']>,
): Promise<FakeWalletKit> => {
    await act(async () => {
        await captured.registry!.pair(V2_URI, { origin: IN_APP_ORIGIN })
    })
    const walletKit = await waitForWalletKit()
    act(() => {
        walletKit.emit('session_proposal', makeProposal({}, verified))
    })
    return walletKit
}

/** The JSON-RPC frame the handler put on the wire, narrowed to its result. */
const signedSlotsFrom = (walletKit: FakeWalletKit): Nullable<string>[] => {
    expect(walletKit.respondSessionRequest).toHaveBeenCalledTimes(1)
    const [{ topic, response }] = walletKit.respondSessionRequest.mock.calls[0]
    expect(topic).toBe(V2_SESSION_TOPIC)
    if (!('result' in response)) {
        throw new Error('the peer was answered with an error, not a signature')
    }
    return response.result as Nullable<string>[]
}

describe('Flow: ConnectionsProvider pair → approve → sign', () => {
    let analytics: AnalyticsRecorder
    beforeEach(() => {
        analytics = recordAnalyticsEvents()
    })
    afterEach(() => {
        analytics.restore()
    })

    // Outside the signing-pipeline suite the approval header's projects lookup
    // is left unmocked; these cases assert pairing, not project metadata.
    setSuiteUnhandledRequestMode('bypass')
    beforeEach(async () => {
        resetTestKeystore()
        walletConnectClientStub.reset()
        walletKitStub.reset()
        captured.registry = undefined
        useAccountsStore
            .getState()
            .setAccounts([SIGNING_ACCOUNT, OTHER_ACCOUNT])
        useAccountsStore.getState().setSelectedAccountId(SIGNING_ACCOUNT.id)
        await getProvider().connections.store.clear()
        // The front-door dispatcher dedupes concurrent pairings by topic in
        // module state, and every v2 case here pairs on the same URI.
        resetConnectionPairingStateForTesting()
        vi.clearAllMocks()
    })

    afterEach(async () => {
        await getProvider().connections.store.clear()
        useAccountsStore.getState().setAccounts([])
        useRemoteConfigStore.getState().resetState()
    })

    it('Given a dApp pairs through the registry, when the user picks one account and taps Connect, then approveSession carries that exact address list and the connection is persisted', async () => {
        await mountProvider()
        const connector = await pairAndHandshake('Connections dApp')

        await approveViaUi(SIGNING_ACCOUNT.name as string)

        await waitFor(() => {
            expect(connector.approveSessionCalls).toHaveLength(1)
        })
        const call = connector.approveSessionCalls[0]
        expect(call.chainId).toBe(AlgorandWalletConnectChainId.mainnet)
        expect(call.accounts).toEqual([addressOf(SIGNING_ACCOUNT)])

        const stored = await getProvider().connections.store.list()
        expect(stored.map(connection => connection.id)).toEqual([
            connector.clientId,
        ])
        // The session key never reaches the record — it lives in the
        // keystore behind `secretRef`.
        expect(stored[0].accounts).toEqual([addressOf(SIGNING_ACCOUNT)])
        expectFlowEvents(analytics, 'walletConnectApprove', 'algorand')
    })

    it('Given a v2 URI arrives at the deeplink front door, when the dApp proposes, then the approval sheet opens and the session is persisted', async () => {
        // Every other v2 case starts at `registry.pair`, which skips the
        // parser — and the parser is what a scanned or OS-delivered URI
        // meets first. A v2 URI carries no `bridge=`, so a parser that
        // requires one turns the whole handler into unreachable code and
        // the user into an invalid-URL toast.
        await mountProvider()

        const dispatched = captured.handleDeepLink!(V2_URI, false, 'qr')
        const walletKit = await waitForWalletKit()
        await waitFor(() => {
            expect(walletKit.pair).toHaveBeenCalledTimes(1)
        })
        act(() => {
            walletKit.emit('session_proposal', makeProposal())
        })
        // Resolves on the peer's answer, well before the user decides.
        await act(async () => {
            await dispatched
        })

        // An Algorand proposal reads as before: the Algorand network, the
        // account by its Algorand address, nothing marked as not added.
        await waitFor(() => {
            expect(
                screen.getByTestId('wc_requested_network_algorand'),
            ).toBeTruthy()
        })
        expect(
            screen.getByText('walletconnect.request.title_connect'),
        ).toBeTruthy()
        expect(
            screen.getByTestId('wc_requested_network_added_algorand'),
        ).toBeTruthy()
        expect(
            screen.getByText(
                addressCodecs
                    .get('algorand')
                    .truncate(addressOf(SIGNING_ACCOUNT)),
            ),
        ).toBeTruthy()

        await approveViaUi(SIGNING_ACCOUNT.name as string)

        await waitForStoredConnection(V2_SESSION_TOPIC)
        expect(walletKit.approveSession).toHaveBeenCalledTimes(1)
        const stored =
            await getProvider().connections.store.get(V2_SESSION_TOPIC)
        expect(stored?.accounts).toEqual([addressOf(SIGNING_ACCOUNT)])
        // The scanner's source, carried from the dispatcher through the
        // registry onto the record.
        expect(stored?.origin?.source).toBe('qr')
    })

    it('Given a v2 proposal whose attested origin is not the url it claims, when the sheet opens, then it warns with both origins instead of linking the claimed one, and Connect still works', async () => {
        await mountProvider()
        const walletKit = await pairAndProposeV2({
            validation: 'INVALID',
            origin: 'https://evil.example',
        })

        const warning = await screen.findByTestId('wc_origin_warning')
        expect(warning.textContent).toBe('dapp.approval.requester_mismatch')
        expect(findButton('dapp.example')).toBeUndefined()

        await approveViaUi(SIGNING_ACCOUNT.name as string)
        await waitForStoredConnection(V2_SESSION_TOPIC)
        expect(walletKit.approveSession).toHaveBeenCalledTimes(1)
    })

    it('Given a v2 proposal no origin was attested for, when the sheet opens, then it notes the site is unverified and keeps the claimed url', async () => {
        await mountProvider()
        await pairAndProposeV2()

        expect(await screen.findByTestId('wc_origin_unverified')).toBeTruthy()
        expect(screen.queryByTestId('wc_origin_warning')).toBeNull()
        expect(findButton('dapp.example')).toBeTruthy()
    })

    it('Given a session approved for one account, when the dApp asks to sign for another the wallet holds, then the peer is rejected rather than left waiting', async () => {
        // The headline security property. The refusal is a THROW out of the
        // ARC-0001 resolver, and the provider must turn that into a
        // `rejectRequest`: "nothing was signed" is only half of it, and this
        // is the guard on the other half: the dApp must hear back rather than
        // time out.
        await mountProvider()
        const connector = await pairAndHandshake('Rejecting dApp')
        await approveViaUi(SIGNING_ACCOUNT.name as string)
        await waitForStoredConnection(connector.clientId)

        // Sender is OTHER_ACCOUNT: signable by the wallet, but never
        // approved for this session.
        const unauthorized = payTransactionFrom(addressOf(OTHER_ACCOUNT))

        const requestId = 9101
        act(() => {
            connector.fire('algo_signTxn', null, {
                id: requestId,
                method: 'algo_signTxn',
                params: [
                    [
                        {
                            txn: encodeToBase64(
                                encodeTransaction(unauthorized),
                            ),
                        },
                    ],
                ],
            })
        })

        await waitFor(() => {
            expect(connector.rejectRequestCalls).toHaveLength(1)
        })
        expect(connector.rejectRequestCalls[0].id).toBe(requestId)
        const rejected = connector.rejectRequestCalls[0].error as
            | (Error & { code?: number })
            | undefined
        // 4100 is ARC-0001's `Unauthorized`.
        expect(rejected?.code).toBe(4100)
        expect(connector.approveRequestCalls).toHaveLength(0)
    })

    it('Given an approved v1 session, when the provider unmounts and mounts again as on an Android activity restart, then the old socket is closed and the restored one answers the dApp', async () => {
        const first = await mountProvider()
        const connector = await pairAndHandshake('Restarted dApp')
        await approveViaUi(SIGNING_ACCOUNT.name as string)
        await waitForStoredConnection(connector.clientId)
        const firstRegistry = captured.registry

        first.unmount()
        await waitFor(() => {
            expect(connector.transportCloseCalls).toBe(1)
        })
        expect(() => connector.fire('algo_signTxn', null, {})).toThrow(
            'no handler registered',
        )

        captured.registry = undefined
        await mountProvider()
        expect(captured.registry).toBe(firstRegistry)
        await waitFor(() => {
            expect(walletConnectClientStub.instances).toHaveLength(2)
        })
        const restored = walletConnectClientStub.last()!
        expect(restored.clientId).toBe(connector.clientId)

        const requestId = 9201
        act(() => {
            restored.fire('algo_signTxn', null, {
                id: requestId,
                method: 'algo_signTxn',
                params: [
                    [
                        {
                            txn: encodeToBase64(
                                encodeTransaction(
                                    payTransactionFrom(
                                        addressOf(OTHER_ACCOUNT),
                                    ),
                                ),
                            ),
                        },
                    ],
                ],
            })
        })

        await waitFor(() => {
            expect(restored.rejectRequestCalls).toHaveLength(1)
        })
        expect(restored.rejectRequestCalls[0].id).toBe(requestId)
        expect(connector.rejectRequestCalls).toHaveLength(0)
    })

    it('Given an open proposal, when the user taps Cancel, then nothing is persisted and the pairing socket is closed', async () => {
        await mountProvider()
        const connector = await pairAndHandshake('Declined dApp')

        await waitFor(() => {
            expect(findButton('common.cancel.label')).toBeTruthy()
        })
        await act(async () => {
            fireEvent.click(findButton('common.cancel.label')!)
        })

        await waitFor(() => {
            expect(connector.rejectSessionCalls).toBe(1)
        })
        expect(await getProvider().connections.store.list()).toEqual([])
        // The SDK's `rejectSession` forgets the connector synchronously
        // and leaves the socket open, so only a teardown by reference
        // stops a late `session_request` popping a ghost approval sheet.
        expect(connector.transportCloseCalls).toBe(1)
        expect(connector.approveSessionCalls).toHaveLength(0)
        expectFlowEvents(analytics, 'walletConnectReject', 'algorand')
    })

    it('Given an approved session, when it is revoked through the registry, then the peer is killed and the record is gone', async () => {
        await mountProvider()
        const connector = await pairAndHandshake('Revoked dApp')
        await approveViaUi(SIGNING_ACCOUNT.name as string)
        await waitForStoredConnection(connector.clientId)

        await act(async () => {
            await captured.registry!.disconnect(connector.clientId)
        })

        expect(connector.killSessionCalls).toHaveLength(1)
        expect(await getProvider().connections.store.list()).toEqual([])
    })

    it('Given a second dApp handshakes while the first proposal is on screen, when the first settles, then the second opens instead of being dropped', async () => {
        // `subscribeToProposals` is an unbuffered fan-out: without the
        // provider's queue the second dApp would wait out its own TTL.
        await mountProvider()
        const first = await pairAndHandshake('First dApp', {
            url: 'https://first.example',
            // The success sheet would otherwise hold the queue until the
            // user dismissed it.
            origin: IN_APP_ORIGIN,
        })
        const second = await pairAndHandshake('Second dApp', {
            url: 'https://second.example',
            origin: IN_APP_ORIGIN,
        })

        await waitFor(() => {
            expect(findButton('first.example')).toBeTruthy()
        })
        expect(findButton('second.example')).toBeUndefined()

        await approveViaUi(SIGNING_ACCOUNT.name as string)

        await waitFor(() => {
            expect(findButton('second.example')).toBeTruthy()
        })
        await approveViaUi(OTHER_ACCOUNT.name as string)

        await waitFor(() => {
            expect(second.approveSessionCalls).toHaveLength(1)
        })
        expect(first.approveSessionCalls[0].accounts).toEqual([
            addressOf(SIGNING_ACCOUNT),
        ])
        expect(second.approveSessionCalls[0].accounts).toEqual([
            addressOf(OTHER_ACCOUNT),
        ])
        const stored = await getProvider().connections.store.list()
        expect(stored.map(connection => connection.origin?.source)).toEqual([
            'in-app',
            'in-app',
        ])
    })

    it('Given an approved session, when the dApp asks to sub-sign a multisig slot, then the peer is rejected 4200 rather than shown an ordinary signing sheet', async () => {
        // The `msig` slot reaches the resolver only because the request
        // schema is the resolver's own: a hand-written copy would strip
        // the field and turn this refusal into a signing sheet.
        await mountProvider()
        const connector = await pairAndHandshake('Multisig dApp')
        await approveViaUi(SIGNING_ACCOUNT.name as string)
        await waitForStoredConnection(connector.clientId)

        const requestId = 9202
        act(() => {
            connector.fire('algo_signTxn', null, {
                id: requestId,
                method: 'algo_signTxn',
                params: [
                    [
                        {
                            txn: encodeToBase64(
                                encodeTransaction(
                                    payTransactionFrom(
                                        addressOf(SIGNING_ACCOUNT),
                                    ),
                                ),
                            ),
                            msig: {
                                version: 1,
                                threshold: 2,
                                addrs: [
                                    addressOf(SIGNING_ACCOUNT),
                                    addressOf(OTHER_ACCOUNT),
                                ],
                            },
                        },
                    ],
                ],
            })
        })

        await waitFor(() => {
            expect(connector.rejectRequestCalls).toHaveLength(1)
        })
        expect(connector.rejectRequestCalls[0].id).toBe(requestId)
        const rejected = connector.rejectRequestCalls[0].error as
            | (Error & { code?: number })
            | undefined
        // 4200 is ARC-0001's `Unsupported`.
        expect(rejected?.code).toBe(4200)
        expect(connector.approveRequestCalls).toHaveLength(0)
    })

    it('Given an established session, when the dApp fires algo_signTxn with no params, then the request is rejected as a malformed sign request before anything is enqueued', async () => {
        await mountProvider()
        const connector = await pairAndHandshake('Garbage dApp')
        await approveViaUi(SIGNING_ACCOUNT.name as string)
        await waitForStoredConnection(connector.clientId)
        const reported: Error[] = []
        captured.registry!.subscribeToErrors(error => reported.push(error))

        const requestId = 9002
        act(() => {
            connector.fire('algo_signTxn', null, {
                id: requestId,
                method: 'algo_signTxn',
                params: [],
            })
        })

        await waitFor(() => {
            expect(connector.rejectRequestCalls).toHaveLength(1)
        })
        expect(connector.rejectRequestCalls[0].id).toBe(requestId)
        expect(connector.rejectRequestCalls[0].error?.message).toBe(
            'An error occurred during signing',
        )
        expect(reported).toEqual([
            expect.any(WalletConnectDeclinedRequestError),
        ])
        expect(connector.approveRequestCalls).toHaveLength(0)
    })

    it('Given a quantum account is selected, when the user taps Connect, then the warning sheet appears once even on a double tap, and Cancel rejects the session without persisting it', async () => {
        // The acknowledgement is a persisted preference on a singleton
        // store, so a prior test's Continue would hide the warning here.
        useSettingsStore
            .getState()
            .deletePreference(UserPreferences.quantumDappWarningAcknowledged)
        useAccountsStore
            .getState()
            .setAccounts([SIGNING_ACCOUNT, QUANTUM_ACCOUNT])
        await mountProvider()
        const connector = await pairAndHandshake('Quantum dApp')

        await approveViaUi(QUANTUM_ACCOUNT.name as string)

        await waitFor(() => {
            expect(
                screen.getByTestId(QUANTUM_DAPP_WARNING_TEST_ID),
            ).toBeTruthy()
        })
        // The sheet's own request is still pending, so this lands while
        // `confirmQuantumDappUsage`'s await is genuinely unresolved.
        fireEvent.click(findButton('common.connect.label')!)
        expect(
            screen.getAllByTestId(QUANTUM_DAPP_WARNING_TEST_ID),
        ).toHaveLength(1)

        fireEvent.click(findButton('quantum.dapp_warning.cancel')!)

        await waitFor(() => {
            expect(connector.rejectSessionCalls).toBe(1)
        })
        expect(connector.approveSessionCalls).toHaveLength(0)
        expect(await getProvider().connections.store.list()).toEqual([])
    })

    // Own suite because the success path is the only one that reaches the
    // signing pipeline: it needs a real key in the keystore, algod for
    // suggested params and the asset database the review sheet reads. The
    // refusals above reach their verdict before any of that.
    describe('through the signing pipeline', () => {
        // The in-memory keystore signs ed25519 with 64 zero bytes, and
        // algosdk's canonical encoding DROPS an all-zero fixed-size field — so
        // a signed transaction and an unsigned one are the same bytes on the
        // wire. A visible signature is what lets the assertion below fail.
        const VISIBLE_SIGNATURE = new Uint8Array(64).fill(7)
        type KeyStoreSign = ReturnType<
            typeof getProvider
        >['key']['store']['sign']
        let signSpy: MockInstance<KeyStoreSign>

        setSuiteUnhandledRequestMode('warn')

        beforeAll(async () => {
            await setupTestDatabase()
        })
        afterAll(async () => {
            await teardownTestDatabase()
        })
        afterEach(() => {
            signSpy.mockRestore()
        })

        beforeEach(async () => {
            await resetTestDatabase()
            await seedAlgoAsset('mainnet')
            useNetworkStore.getState().setMode('live')
            signSpy = vi
                .spyOn(getProvider().key.store, 'sign')
                .mockResolvedValue(VISIBLE_SIGNATURE)
            server.use(
                // The review sheet looks the peer's url up in the projects
                // API; left unmocked it is a real network round-trip.
                http.get('*/v1/projects/', () => HttpResponse.json([])),
                mockAlgodTransactionParams({
                    response: { fee: 1000, 'min-fee': 1000 },
                }),
                mockAlgodAccountInformation({
                    address: ALGO25_TEST_ADDRESS,
                    response: { amount: 5_000_000, 'min-balance': 100_000 },
                }),
                mockAlgodAccountInformation({
                    address: HD_TEST_ADDRESS,
                    response: { amount: 5_000_000, 'min-balance': 100_000 },
                }),
                mockAlgodStatus({ response: { 'last-round': 100 } }),
                mockIndexerSearchForAccounts(),
            )
        })

        it('Given a session approved for an account the wallet holds, when the dApp requests a signature and the user confirms, then the peer is answered once with a signed transaction carrying the bytes it asked for', async () => {
            // The branch's headline claim, end to end on the shipped path:
            // provider → registry → v1 handler → signing adapter →
            // ARC-0001 resolver → review sheet → `respond` →
            // `toWireResult` → the connector. Only the relay socket is a
            // stub.
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const connector = await pairAndHandshake('Signing dApp', {
                origin: IN_APP_ORIGIN,
            })
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(connector.clientId)

            const requested = buildPaymentTransaction({
                sender: addressOf(signer),
                receiver: HD_TEST_ADDRESS,
                amount: 1_000_000n,
            })
            // ARC-0001 carries the UNPREFIXED msgpack, which is what the
            // delivered signed transaction is compared against below.
            const requestedTxn = encodeToBase64(encodeTransactionRaw(requested))
            const requestId = 9303
            act(() => {
                connector.fire('algo_signTxn', null, {
                    id: requestId,
                    method: 'algo_signTxn',
                    params: [[{ txn: requestedTxn }]],
                })
            })

            await waitFor(
                () => {
                    expect(screen.getByTestId(SLIDE_TEST_ID)).toBeTruthy()
                },
                { timeout: 15_000 },
            )
            fireEvent.click(screen.getByTestId(SLIDE_TEST_ID))

            await waitFor(
                () => {
                    expect(connector.approveRequestCalls).toHaveLength(1)
                },
                { timeout: 15_000 },
            )
            expect(connector.approveRequestCalls[0].id).toBe(requestId)
            const result = connector.approveRequestCalls[0]
                .result as Nullable<string>[]
            // ARC-0001 slot-order contract: one entry per requested txn.
            expect(result).toHaveLength(1)
            const carrier = result[0]
            if (!carrier) throw new Error('the peer got no signed slot')

            const signed = decodeSignedTransaction(decodeFromBase64(carrier))
            // The signature the peer got is the one the keystore produced,
            // over the requested transaction's own signing bytes.
            expect(signed.sig).toEqual(VISIBLE_SIGNATURE)
            expect(signSpy).toHaveBeenCalledTimes(1)
            expect(encodeToBase64(signSpy.mock.calls[0][1])).toBe(
                encodeToBase64(encodeTransaction(requested)),
            )
            // And the transaction inside the envelope is the dApp's own
            // bytes, not something the wallet re-encoded.
            expect(
                rawTransactionsMatch(
                    [requestedTxn],
                    [encodeToBase64(encodeTransactionRaw(signed.txn))],
                ),
            ).toBe(true)
            expect(connector.rejectRequestCalls).toHaveLength(0)
            expectFlowEvents(analytics, 'walletConnectConfirm', 'algorand')
        })

        it('Given a session approved for an account the wallet holds, when the user rejects the requested signature, then the peer is rejected and the decline is tracked on algorand', async () => {
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const connector = await pairAndHandshake('Declining dApp', {
                origin: IN_APP_ORIGIN,
            })
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(connector.clientId)

            const requested = buildPaymentTransaction({
                sender: addressOf(signer),
                receiver: HD_TEST_ADDRESS,
                amount: 1_000_000n,
            })
            act(() => {
                connector.fire('algo_signTxn', null, {
                    id: 9304,
                    method: 'algo_signTxn',
                    params: [
                        [
                            {
                                txn: encodeToBase64(
                                    encodeTransactionRaw(requested),
                                ),
                            },
                        ],
                    ],
                })
            })

            await waitFor(
                () => {
                    expect(
                        screen.getByTestId('signing_reject_button'),
                    ).toBeTruthy()
                },
                { timeout: 15_000 },
            )
            fireEvent.click(screen.getByTestId('signing_reject_button'))

            await waitFor(
                () => {
                    expect(connector.rejectRequestCalls).toHaveLength(1)
                },
                { timeout: 15_000 },
            )
            expect(connector.approveRequestCalls).toHaveLength(0)
            expectFlowEvents(analytics, 'walletConnectDecline', 'algorand')
        })

        it("Given a dApp names the wallet's account as the authority for a sender the wallet doesn't hold, when the user confirms, then the peer is answered with the transaction signed by that authority", async () => {
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const connector = await pairAndHandshake('Rekeyed dApp', {
                origin: IN_APP_ORIGIN,
            })
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(connector.clientId)

            const requested = buildPaymentTransaction({
                sender: HD_TEST_ADDRESS,
                receiver: addressOf(signer),
                amount: 1_000_000n,
            })
            const requestId = 9304
            act(() => {
                connector.fire('algo_signTxn', null, {
                    id: requestId,
                    method: 'algo_signTxn',
                    params: [
                        [
                            {
                                txn: encodeToBase64(
                                    encodeTransactionRaw(requested),
                                ),
                                authAddr: addressOf(signer),
                            },
                        ],
                    ],
                })
            })

            await waitFor(
                () => {
                    expect(screen.getByTestId(SLIDE_TEST_ID)).toBeTruthy()
                },
                { timeout: 15_000 },
            )
            fireEvent.click(screen.getByTestId(SLIDE_TEST_ID))

            await waitFor(
                () => {
                    expect(connector.approveRequestCalls).toHaveLength(1)
                },
                { timeout: 15_000 },
            )
            const [carrier] = connector.approveRequestCalls[0]
                .result as Nullable<string>[]
            if (!carrier) throw new Error('the peer got no signed slot')
            const signed = decodeSignedTransaction(decodeFromBase64(carrier))
            expect(signed.sig).toEqual(VISIBLE_SIGNATURE)
            expect(signed.sgnr?.toString()).toBe(addressOf(signer))
            expect(signed.txn.sender.toString()).toBe(HD_TEST_ADDRESS)
        })

        it('Given a request the user already signed, when the bridge delivers it again, then no review sheet appears and the peer is answered only once', async () => {
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const connector = await pairAndHandshake('Replaying dApp', {
                origin: IN_APP_ORIGIN,
            })
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(connector.clientId)
            // Pera Connect's id shape (`Date.now() * 1000` plus a suffix):
            // only a send-time id is remembered across redeliveries.
            const frame = {
                id: 1_728_000_000_000_305,
                method: 'algo_signTxn',
                params: [
                    [
                        {
                            txn: encodeToBase64(
                                encodeTransactionRaw(
                                    buildPaymentTransaction({
                                        sender: addressOf(signer),
                                        receiver: HD_TEST_ADDRESS,
                                        amount: 1_000_000n,
                                    }),
                                ),
                            ),
                        },
                    ],
                ],
            }
            act(() => {
                connector.fire('algo_signTxn', null, frame)
            })
            await waitFor(
                () => {
                    expect(screen.getByTestId(SLIDE_TEST_ID)).toBeTruthy()
                },
                { timeout: 15_000 },
            )
            fireEvent.click(screen.getByTestId(SLIDE_TEST_ID))
            await waitFor(
                () => {
                    expect(connector.approveRequestCalls).toHaveLength(1)
                },
                { timeout: 15_000 },
            )
            await waitFor(() => {
                expect(screen.queryByTestId(SLIDE_TEST_ID)).toBeNull()
            })

            act(() => {
                connector.fire('algo_signTxn', null, frame)
            })
            // Long enough for a stale-check and review sheet to have shown.
            await new Promise(resolve => setTimeout(resolve, 500))

            expect(screen.queryByTestId(SLIDE_TEST_ID)).toBeNull()
            expect(connector.approveRequestCalls).toHaveLength(1)
            expect(connector.rejectRequestCalls).toHaveLength(0)
        })

        it('Given a request whose group algod already holds, when the dApp requests a signature, then it is declined without a review sheet', async () => {
            server.use(
                mockAlgodSimulate({
                    failureMessage: request =>
                        `transaction already in ledger: ${request.txnGroups[0].txns[0].txn.txID()}`,
                }),
            )
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const connector = await pairAndHandshake('Stale dApp', {
                origin: IN_APP_ORIGIN,
            })
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(connector.clientId)
            const requestId = 9306

            act(() => {
                connector.fire('algo_signTxn', null, {
                    id: requestId,
                    method: 'algo_signTxn',
                    params: [
                        [
                            {
                                txn: encodeToBase64(
                                    encodeTransactionRaw(
                                        buildPaymentTransaction({
                                            sender: addressOf(signer),
                                            receiver: HD_TEST_ADDRESS,
                                            amount: 1_000_000n,
                                        }),
                                    ),
                                ),
                            },
                        ],
                    ],
                })
            })

            let sheetOpened = false
            await waitFor(
                () => {
                    // Polled with the decline, so a sheet that flashed open
                    // during the chain check is caught too.
                    if (screen.queryByTestId('sign-request-view')) {
                        sheetOpened = true
                    }
                    expect(connector.rejectRequestCalls).toHaveLength(1)
                },
                { timeout: 15_000, interval: 10 },
            )
            expect(sheetOpened).toBe(false)
            expect(connector.rejectRequestCalls[0].id).toBe(requestId)
            expect(connector.rejectRequestCalls[0].error?.message).toBe(
                'This transaction group was already submitted or has expired',
            )
            expect(screen.queryByTestId(SLIDE_TEST_ID)).toBeNull()
            expect(connector.approveRequestCalls).toHaveLength(0)
        })

        it('Given a mainnet session, when the dApp requests a signature over a transaction carrying the testnet genesis hash, then the peer is rejected for the genesis-hash mismatch and no signature is produced', async () => {
            // The chain-id gate passes (the session IS mainnet); this is
            // the analyzer's own safety net, reached only through the
            // signing pipeline. The sender is the session's account so the
            // resolver places the transaction in `toSign` — an empty
            // toSign short-circuits before analysis.
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const connector = await pairAndHandshake('Foreign-chain dApp', {
                origin: IN_APP_ORIGIN,
            })
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(connector.clientId)
            const reported: Error[] = []
            captured.registry!.subscribeToErrors(error => reported.push(error))

            const foreign = new Transaction({
                type: TransactionType.pay,
                sender: Address.fromString(addressOf(signer)),
                suggestedParams: {
                    fee: 1000n,
                    minFee: 1000n,
                    flatFee: true,
                    firstValid: 1000n,
                    lastValid: 2000n,
                    genesisID: 'testnet-v1.0',
                    genesisHash: TESTNET_GENESIS_HASH,
                },
                paymentParams: {
                    receiver: Address.fromString(HD_TEST_ADDRESS),
                    amount: 1_000_000n,
                },
            })
            const requestId = 9404
            act(() => {
                connector.fire('algo_signTxn', null, {
                    id: requestId,
                    method: 'algo_signTxn',
                    params: [
                        [
                            {
                                txn: encodeToBase64(
                                    encodeTransactionRaw(foreign),
                                ),
                            },
                        ],
                    ],
                })
            })

            await waitFor(
                () => {
                    expect(connector.rejectRequestCalls).toHaveLength(1)
                },
                { timeout: 15_000 },
            )
            expect(connector.rejectRequestCalls[0].id).toBe(requestId)
            // The mismatch names the wallet's network, so the peer gets the
            // generic copy; the cause is pinned wallet-side instead.
            expect(connector.rejectRequestCalls[0].error?.message).toBe(
                'An error occurred during signing',
            )
            expect(reported).toEqual([expect.any(GenesisHashMismatchError)])
            expect(connector.approveRequestCalls).toHaveLength(0)
        })

        it('Given a dApp pairs on a v2 URI, when the user approves and the dApp requests a signature, then the peer is answered on the session topic with a signed transaction', async () => {
            // The whole design's acceptance claim: the same provider,
            // registry, approval sheet, signing adapter and ARC-0001
            // resolver, over a protocol whose pairing topic is not its
            // session topic and whose chain ids are CAIP-2 — and the only
            // app file that had to learn about it is the one that calls
            // `register`.
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const walletKit = await pairAndProposeV2()

            await approveViaUi(signer.name as string)
            // The record is keyed by the SESSION topic, which the pairing
            // topic in `V2_URI` is not.
            await waitForStoredConnection(V2_SESSION_TOPIC)

            const requested = buildPaymentTransaction({
                sender: addressOf(signer),
                receiver: HD_TEST_ADDRESS,
                amount: 1_000_000n,
            })
            const requestedTxn = encodeToBase64(encodeTransactionRaw(requested))
            const requestId = 9505
            act(() => {
                walletKit.emit(
                    'session_request',
                    makeRequest({
                        id: requestId,
                        // ARC-0025 puts the ARC-0001 group in the first
                        // positional slot.
                        params: [[{ txn: requestedTxn }]],
                    }),
                )
            })

            await waitFor(
                () => {
                    expect(screen.getByTestId(SLIDE_TEST_ID)).toBeTruthy()
                },
                { timeout: 15_000 },
            )
            fireEvent.click(screen.getByTestId(SLIDE_TEST_ID))

            await waitFor(
                () => {
                    expect(walletKit.respondSessionRequest).toHaveBeenCalled()
                },
                { timeout: 15_000 },
            )
            const result = signedSlotsFrom(walletKit)
            expect(result).toHaveLength(1)
            const carrier = result[0]
            if (!carrier) throw new Error('the peer got no signed slot')

            const signed = decodeSignedTransaction(decodeFromBase64(carrier))
            expect(signed.sig).toEqual(VISIBLE_SIGNATURE)
            expect(
                rawTransactionsMatch(
                    [requestedTxn],
                    [encodeToBase64(encodeTransactionRaw(signed.txn))],
                ),
            ).toBe(true)
        })

        it('Given an approved v2 session, when the dApp requests a signature on a chain it was not approved for, then the peer is refused and nothing is offered to sign', async () => {
            // A v2 session can hold several chains at once, so the guard
            // is not "is this my session" but "is this the chain the
            // wallet is on" — a mainnet dApp must not get a testnet group
            // signed while the wallet shows mainnet.
            const signer = await seedAlgo25Signer()
            await mountProviderWithSigning()
            const walletKit = await pairAndProposeV2()
            await approveViaUi(signer.name as string)
            await waitForStoredConnection(V2_SESSION_TOPIC)

            const requestId = 9606
            act(() => {
                walletKit.emit(
                    'session_request',
                    makeRequest({
                        id: requestId,
                        chainId: TESTNET_CHAIN_ID,
                    }),
                )
            })

            await waitFor(() => {
                expect(walletKit.respondSessionRequest).toHaveBeenCalled()
            })
            const [{ response }] = walletKit.respondSessionRequest.mock.calls[0]
            expect(response).toMatchObject({ id: requestId })
            expect('result' in response).toBe(false)
            // Refused before the registry ever validated the payload, so
            // no review sheet and no key access.
            expect(screen.queryByTestId(SLIDE_TEST_ID)).toBeNull()
            expect(signSpy).not.toHaveBeenCalled()
        })
    })
})
