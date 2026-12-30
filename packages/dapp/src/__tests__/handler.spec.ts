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
import {
    createConnectionRegistry,
    DappRequestRejectedError,
    dappRequestChainAdapters,
    type ConnectionHandler,
    type ConnectionProposal,
    type DappRequestChainAdapter,
    type InboundMessage,
} from '@perawallet/wallet-core-connections'
import { memoryStore } from '@perawallet/wallet-core-connections/testing'
import type { NetworkId } from '@perawallet/wallet-core-chain-contract'
import type { Connection } from '@perawallet/wallet-extension-connections'
import { JsonRpcErrorCode, type JsonRpcResponse } from '../codec'
import { createDappConnectionHandler } from '../handler'
import type { SiteWarningLevel } from '../models'
import {
    DAPP_KIND,
    DAPP_METHODS,
    DAPP_NOTIFICATIONS,
    type DappMethod,
} from '../protocol'
import { FakeDappTransport } from './fake-transport'

const ORIGIN = 'https://app.example'
const ADDR_A = 'A'.repeat(58)
const ADDR_B = 'B'.repeat(58)
// Approved once, but not among the wallet's current signing accounts.
const ADDR_C = 'C'.repeat(58)
// Captured before `vi.useFakeTimers()` installs its own: a macrotask boundary
// that drains the handler's await chain without advancing the clock the expiry
// cases are steering.
const realSetTimeout = globalThis.setTimeout
const flush = (): Promise<void> =>
    new Promise(resolve => realSetTimeout(resolve, 0))

const errorOf = (response: JsonRpcResponse) =>
    'error' in response ? response.error : undefined
const resultOf = (response: JsonRpcResponse) =>
    'result' in response ? response.result : undefined

const KNOWN_GENESIS_HASH = 'known-testnet-hash'
const RELAYABLE_ERROR_NAME = 'ChainProtocolError'

// Stands in for a chain's adapter: the handler must behave the same for any
// chain, so nothing here is Algorand's real parsing.
const fakeChainAdapter = (
    overrides: Partial<DappRequestChainAdapter> = {},
): DappRequestChainAdapter => ({
    chainId: 'algorand',
    relayableErrorNames: [RELAYABLE_ERROR_NAME],
    accountTypeOf: () => 'Fixture',
    parseSigningParams: (type, params) => {
        const key = type === 'sign-transactions' ? 'txns' : 'data'
        return params[key] === undefined
            ? {
                  ok: false,
                  reason: 'missing',
                  message: `Missing required param: ${key}`,
              }
            : { ok: true, payload: params[key] }
    },
    resolveReportedNetwork: (scope, customGenesisHash) => {
        if (scope.networkId !== 'custom') return scope.networkId
        return customGenesisHash === KNOWN_GENESIS_HASH ? 'testnet' : undefined
    },
    walletConnect: {
        namespace: 'algorand',
        caip2ChainIdFor: () => null,
        networkForCaip2ChainId: () => null,
        toWireResult: () => null,
    },
    validateTransactionPayload: payload =>
        Array.isArray(payload) && payload.length > 0
            ? { ok: true, group: payload }
            : { ok: false, message: 'Invalid algo_signTxn payload' },
    useEnqueueTransactionSigning: () => async () => null,
    ...overrides,
})

const setup = (
    seed: Connection[] = [],
    overrides: {
        network?: NetworkId
        customGenesisHash?: string
        adapter?: DappRequestChainAdapter | null
        siteWarningOf?: (origin: string) => Promise<SiteWarningLevel>
        isWalletLocked?: () => boolean
    } = {},
) => {
    if (overrides.adapter !== null) {
        dappRequestChainAdapters.register(
            overrides.adapter ?? fakeChainAdapter(),
        )
    }
    const transport = new FakeDappTransport()
    const store = memoryStore(seed)
    let now = 1_000_000
    const handler = createDappConnectionHandler({
        transport,
        chainId: 'algorand',
        getNetworkId: () => overrides.network ?? 'mainnet',
        getCustomNetworkGenesisHash: () => overrides.customGenesisHash,
        getAccounts: () => [
            { address: ADDR_A, name: 'Main' },
            { address: ADDR_B, name: 'Savings' },
        ],
        siteWarningOf: overrides.siteWarningOf,
        isWalletLocked: overrides.isWalletLocked ?? (() => false),
        now: () => now,
        proposalTtlMs: 1_000,
        requestTtlMs: 1_000,
    })
    const registry = createConnectionRegistry({ store })
    registry.register(handler)
    const proposals: ConnectionProposal[] = []
    registry.subscribeToProposals(p => proposals.push(p))
    const messages: InboundMessage[] = []
    registry.subscribeToMessages(m => messages.push(m))
    return {
        transport,
        store,
        handler,
        registry,
        proposals,
        messages,
    }
}

const connected = (): Connection => ({
    id: ORIGIN,
    kind: DAPP_KIND,
    name: 'Example',
    peer: { name: 'Example', url: ORIGIN },
    accounts: [ADDR_A],
    status: 'active',
    createdAt: 1,
    lastActiveAt: 1,
})

describe('DappConnectionHandler', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        dappRequestChainAdapters.reset()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    describe('connect', () => {
        it('proposes a connection with the verified origin as peer.url and requesterOrigin, then answers the page on approve', async () => {
            const { transport, registry, proposals, store } = setup()
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'connect', {
                name: 'Example dApp',
                icons: [
                    'https://app.example/icon.png',
                    'https://cdn.other/x.png',
                ],
            })
            await flush()
            expect(proposals).toHaveLength(1)
            const proposal = proposals[0]
            expect(proposal.kind).toBe(DAPP_KIND)
            expect(proposal.peer).toEqual({
                name: 'Example dApp',
                url: ORIGIN,
                icons: ['https://app.example/icon.png'],
            })
            expect(proposal.requesterOrigin).toBe(ORIGIN)
            // Empty signatures are served unprompted, never granted.
            expect(proposal.requested).toEqual({
                networks: ['mainnet'],
                chains: ['algorand'],
                methods: DAPP_METHODS.filter(
                    method => method !== 'getEmptySignatures',
                ),
            })
            expect(proposal.pairingId).toBeUndefined()

            const connection = await proposal.approve([ADDR_A])
            expect(connection.id).toBe(ORIGIN)
            expect(connection.origin).toBeUndefined()
            expect((await store.get(ORIGIN))?.accounts).toEqual([ADDR_A])
            expect(resultOf(await pending)).toEqual({
                accounts: [{ address: ADDR_A, name: 'Main' }],
                network: 'mainnet',
                emptySignatures: {},
            })
        })

        it('falls back to the host name and the tab favicon when the page supplies neither', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            void transport.send(ORIGIN, 'connect', undefined, {
                faviconUrl: 'https://app.example/favicon.ico',
            })
            await flush()
            expect(proposals[0].peer).toEqual({
                name: 'app.example',
                url: ORIGIN,
                icons: ['https://app.example/favicon.ico'],
            })
        })

        it('answers UserRejected when the proposal is rejected', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'connect')
            await flush()
            await proposals[0].reject('no thanks')
            expect(errorOf(await pending)?.code).toBe(
                JsonRpcErrorCode.UserRejected,
            )
        })

        it('answers RequestTimedOut when the proposal expires unanswered', async () => {
            const { transport, registry } = setup()
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'connect')
            await flush()
            vi.advanceTimersByTime(1_001)
            expect(errorOf(await pending)?.code).toBe(
                JsonRpcErrorCode.RequestTimedOut,
            )
        })

        it('refuses to propose without user activation and opens no proposal', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                {
                    hasUserActivation: false,
                },
            )
            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
            expect(proposals).toHaveLength(0)
        })

        it('answers an already-connected origin immediately with its accounts, no proposal, no activation needed', async () => {
            vi.setSystemTime(1_000_000)
            const { transport, registry, proposals, store } = setup([
                connected(),
            ])
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                {
                    hasUserActivation: false,
                },
            )
            expect(resultOf(response)).toEqual({
                accounts: [{ address: ADDR_A, name: 'Main' }],
                network: 'mainnet',
                emptySignatures: {},
            })
            expect(proposals).toHaveLength(0)
            await flush()
            expect((await store.get(ORIGIN))?.lastActiveAt).toBe(1_000_000)
        })

        it('sends a flagged site that was already connected back through an approval', async () => {
            const siteWarningOf = vi.fn(
                async (): Promise<SiteWarningLevel> => 'blocked',
            )
            const { transport, registry, proposals } = setup([connected()], {
                siteWarningOf,
            })
            await registry.initialize()

            void transport.send(ORIGIN, 'connect')
            await flush()

            expect(siteWarningOf).toHaveBeenCalledWith(ORIGIN)
            expect(proposals).toHaveLength(1)
        })

        it('refuses a flagged site a gesture-free reconnect', async () => {
            const { transport, registry, proposals } = setup([connected()], {
                siteWarningOf: async () => 'blocked',
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                { hasUserActivation: false },
            )

            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
            expect(proposals).toHaveLength(0)
        })

        it('answers a reconnect without a proposal when the site check fails', async () => {
            const { transport, registry, proposals } = setup([connected()], {
                siteWarningOf: async () => {
                    throw new Error('lists unavailable')
                },
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                { hasUserActivation: false },
            )

            expect(resultOf(response)).toMatchObject({ network: 'mainnet' })
            expect(proposals).toHaveLength(0)
        })

        it('keeps a connected site’s accounts while it cannot be checked', async () => {
            const { transport, registry, proposals } = setup([connected()], {
                siteWarningOf: async () => 'unchecked',
            })
            await registry.initialize()

            const response = await transport.send(ORIGIN, 'getAddresses')

            expect(resultOf(response)).toEqual([
                { address: ADDR_A, name: 'Main' },
            ])
            expect(proposals).toHaveLength(0)
        })

        it.each(['look-alike', 'blocked'] as const)(
            'hides addresses from a site accepted unchecked once it is %s',
            async warning => {
                const { transport, registry } = setup(
                    [
                        {
                            ...connected(),
                            metadata: { acknowledgedSiteWarning: 'unchecked' },
                        },
                    ],
                    { siteWarningOf: async () => warning },
                )
                await registry.initialize()

                const response = await transport.send(ORIGIN, 'getAddresses')

                expect(errorOf(response)?.code).toBe(
                    JsonRpcErrorCode.Unauthorized,
                )
            },
        )

        it.each([
            ['clear', 'unchecked'],
            ['unchecked', 'clear'],
            ['unchecked', 'unchecked'],
            ['look-alike', 'blocked'],
        ] as const)(
            'connects a site read as %s after the user was shown %s',
            async (read, shown) => {
                const { transport, registry, proposals, store } = setup([], {
                    siteWarningOf: async () => read,
                })
                await registry.initialize()
                const pending = transport.send(ORIGIN, 'connect')
                await flush()

                await proposals[0].approve([ADDR_A], {
                    shownSiteWarning: shown,
                })

                expect(resultOf(await pending)).toMatchObject({
                    network: 'mainnet',
                })
                expect((await store.get(ORIGIN))?.metadata).toEqual({
                    acknowledgedSiteWarning: read,
                })
            },
        )

        it.each([
            ['blocked', 'unchecked'],
            ['blocked', 'look-alike'],
            ['look-alike', 'unchecked'],
            ['look-alike', 'clear'],
        ] as const)(
            'refuses a site read as %s when the user was only shown %s, and asks again',
            async (read, shown) => {
                const { transport, registry, proposals, store } = setup([], {
                    siteWarningOf: async () => read,
                })
                await registry.initialize()
                const pending = transport.send(ORIGIN, 'connect')
                await flush()

                await expect(
                    proposals[0].approve([ADDR_A], {
                        shownSiteWarning: shown,
                    }),
                ).rejects.toThrow()

                expect(errorOf(await pending)?.code).toBe(
                    JsonRpcErrorCode.UserRejected,
                )
                expect(await store.get(ORIGIN)).toBeUndefined()
                void transport.send(ORIGIN, 'connect')
                await flush()
                expect(proposals).toHaveLength(2)
            },
        )

        it('removes the grant of a flagged site the user turns away', async () => {
            const { transport, registry, proposals, store } = setup(
                [connected()],
                { siteWarningOf: async () => 'blocked' },
            )
            await registry.initialize()
            void transport.send(ORIGIN, 'connect')
            await flush()

            await proposals[0].reject()
            await flush()

            expect(await store.get(ORIGIN)).toBeUndefined()
        })

        it('gives a flagged connected site no addresses', async () => {
            const { transport, registry } = setup([connected()], {
                siteWarningOf: async () => 'blocked',
            })
            await registry.initialize()

            const response = await transport.send(ORIGIN, 'getAddresses')

            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
        })

        it('keeps giving addresses to a look-alike the user approved', async () => {
            const { transport, registry, proposals } = setup([], {
                siteWarningOf: async () => 'look-alike',
            })
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'connect')
            await flush()
            await proposals[0].approve([ADDR_A])
            await pending

            const addresses = await transport.send(ORIGIN, 'getAddresses')
            const reconnect = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                { hasUserActivation: false },
            )

            expect(resultOf(addresses)).toEqual([
                { address: ADDR_A, name: 'Main' },
            ])
            expect(resultOf(reconnect)).toMatchObject({ network: 'mainnet' })
            expect(proposals).toHaveLength(1)
        })

        it('hides the addresses of an approved look-alike once it is listed as a scam', async () => {
            let warning: SiteWarningLevel = 'look-alike'
            const { transport, registry, proposals } = setup([], {
                siteWarningOf: async () => warning,
            })
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'connect')
            await flush()
            await proposals[0].approve([ADDR_A])
            await pending

            warning = 'blocked'

            expect(
                errorOf(await transport.send(ORIGIN, 'getAddresses'))?.code,
            ).toBe(JsonRpcErrorCode.Unauthorized)
        })

        it('still reconnects an unflagged site silently', async () => {
            const { transport, registry, proposals } = setup([connected()], {
                siteWarningOf: async () => 'clear',
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                { hasUserActivation: false },
            )

            expect(resultOf(response)).toMatchObject({ network: 'mainnet' })
            expect(proposals).toHaveLength(0)
        })

        it('sends a connected site back through an approval while the wallet is locked, and keeps its grant when turned away', async () => {
            const { transport, registry, proposals, store } = setup([
                connected(),
            ])
            await registry.initialize()

            const pending = transport.send(ORIGIN, 'connect', undefined, {
                isWalletLocked: true,
            })
            await flush()
            expect(proposals).toHaveLength(1)
            await proposals[0].reject()

            expect(errorOf(await pending)?.code).toBe(
                JsonRpcErrorCode.UserRejected,
            )
            expect(await store.get(ORIGIN)).toEqual(connected())
        })

        it('refuses a gesture-free reconnect while the wallet is locked and answers it after the unlock', async () => {
            const { transport, registry, proposals } = setup([connected()])
            await registry.initialize()
            const reconnect = (isWalletLocked: boolean) =>
                transport.send(ORIGIN, 'connect', undefined, {
                    hasUserActivation: false,
                    isWalletLocked,
                })

            expect(errorOf(await reconnect(true))?.code).toBe(
                JsonRpcErrorCode.Unauthorized,
            )
            expect(resultOf(await reconnect(false))).toMatchObject({
                accounts: [{ address: ADDR_A, name: 'Main' }],
            })
            expect(proposals).toHaveLength(0)
        })

        it('does not restore a connection removed while its reconnect waits', async () => {
            let disconnect = async (): Promise<void> => {}
            const { transport, registry, store } = setup([connected()], {
                siteWarningOf: async () => {
                    await disconnect()
                    return 'clear'
                },
            })
            await registry.initialize()
            disconnect = () => registry.disconnect(ORIGIN)

            const response = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                { hasUserActivation: false },
            )
            await flush()

            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
            expect(await store.get(ORIGIN)).toBeUndefined()
        })

        it("hands back the chain's empty signatures for exactly the accounts it returns, on approve and on reconnect", async () => {
            const emptySignaturesFor = vi.fn((addresses: readonly string[]) =>
                Object.fromEntries(addresses.map(address => [address, 'gA=='])),
            )
            const { transport, registry, proposals } = setup([], {
                adapter: fakeChainAdapter({ emptySignaturesFor }),
            })
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'connect')
            await flush()

            // ADDR_C is no longer a signing account, so it is pruned before
            // the chain is asked and never reaches the page.
            await proposals[0].approve([ADDR_A, ADDR_C])
            const reconnect = await transport.send(
                ORIGIN,
                'connect',
                undefined,
                {
                    hasUserActivation: false,
                },
            )

            for (const response of [await pending, reconnect]) {
                expect(resultOf(response)).toMatchObject({
                    emptySignatures: { [ADDR_A]: 'gA==' },
                })
            }
            expect(emptySignaturesFor.mock.calls).toEqual([
                [[ADDR_A]],
                [[ADDR_A]],
            ])
        })

        it('rejects a second connect while one is pending for the origin', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            void transport.send(ORIGIN, 'connect')
            await flush()
            const second = await transport.send(ORIGIN, 'connect')
            expect(errorOf(second)?.code).toBe(JsonRpcErrorCode.InvalidRequest)
            expect(proposals).toHaveLength(1)
        })

        it('opens one proposal for two connect calls fired in the same task, and frees the slot once settled', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            // No flush between them: both suspend on the store read inside
            // handleConnect, which is the race the origin slot guards.
            const first = transport.send(ORIGIN, 'connect')
            const second = transport.send(ORIGIN, 'connect')
            await flush()

            expect(proposals).toHaveLength(1)
            expect(errorOf(await second)?.code).toBe(
                JsonRpcErrorCode.InvalidRequest,
            )

            await proposals[0].approve([ADDR_A])
            expect(resultOf(await first)).toEqual({
                accounts: [{ address: ADDR_A, name: 'Main' }],
                network: 'mainnet',
                emptySignatures: {},
            })
            const later = await transport.send(ORIGIN, 'connect', undefined, {
                hasUserActivation: false,
            })
            expect(resultOf(later)).toEqual({
                accounts: [{ address: ADDR_A, name: 'Main' }],
                network: 'mainnet',
                emptySignatures: {},
            })
        })

        it('answers Unauthorized, not NetworkNotSupported, when a gesture-free connect names a mismatching network', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'connect',
                { network: 'testnet' },
                { hasUserActivation: false },
            )
            // The wrong-network message names the wallet's active network, so
            // the activation gate has to win: an unapproved page must learn
            // nothing about the wallet from a connect it never earned.
            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
            expect(errorOf(response)?.message).not.toContain('mainnet')
            expect(proposals).toHaveLength(0)
        })

        it('holds the origin slot until the approved record is stored', async () => {
            const { transport, registry, proposals, store } = setup()
            await registry.initialize()
            void transport.send(ORIGIN, 'connect')
            await flush()

            let releaseUpsert = (): void => {}
            const realUpsert = store.upsert.bind(store)
            vi.spyOn(store, 'upsert').mockImplementation(async connection => {
                await new Promise<void>(resolve => {
                    releaseUpsert = resolve
                })
                return realUpsert(connection)
            })
            const approved = proposals[0].approve([ADDR_A])
            await flush()

            // A second tab of the same origin while the upsert is in flight:
            // the slot is still claimed, so no second proposal opens.
            const second = await transport.send(ORIGIN, 'connect')
            expect(errorOf(second)?.code).toBe(JsonRpcErrorCode.InvalidRequest)
            expect(proposals).toHaveLength(1)

            releaseUpsert()
            await approved
        })

        it('fails with NetworkNotSupported when the page names a different network', async () => {
            const { transport, registry, proposals } = setup()
            await registry.initialize()
            const response = await transport.send(ORIGIN, 'connect', {
                network: 'testnet',
            })
            expect(errorOf(response)?.code).toBe(
                JsonRpcErrorCode.NetworkNotSupported,
            )
            expect(proposals).toHaveLength(0)
        })

        it('fails with NetworkNotSupported on a custom network with an unknown genesis hash', async () => {
            const { transport, registry } = setup([], {
                network: 'custom',
                customGenesisHash: 'unknown',
            })
            await registry.initialize()
            const response = await transport.send(ORIGIN, 'connect')
            expect(errorOf(response)?.code).toBe(
                JsonRpcErrorCode.NetworkNotSupported,
            )
        })

        it('reports a custom network as the network the chain adapter resolves it to', async () => {
            const { transport, registry, proposals } = setup([], {
                network: 'custom',
                customGenesisHash: KNOWN_GENESIS_HASH,
            })
            await registry.initialize()
            void transport.send(ORIGIN, 'connect')
            await flush()
            expect(proposals[0].requested.networks).toEqual(['testnet'])
        })

        it('answers NetworkNotSupported for a chain with no adapter, opens no proposal and frees the slot', async () => {
            const { transport, registry, proposals } = setup([], {
                adapter: null,
            })
            await registry.initialize()
            const response = await transport.send(ORIGIN, 'connect')
            expect(errorOf(response)).toEqual({
                code: JsonRpcErrorCode.NetworkNotSupported,
                message: 'The wallet cannot answer requests for this chain',
            })
            expect(proposals).toHaveLength(0)

            dappRequestChainAdapters.register(fakeChainAdapter())
            void transport.send(ORIGIN, 'connect')
            await flush()
            expect(proposals).toHaveLength(1)
        })
    })

    describe('signing', () => {
        it('refuses a sign request from an unconnected origin', async () => {
            const { transport, registry, messages } = setup()
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'requestTransactionSigning',
                { txns: [{ txn: 'AA==' }] },
            )
            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
            expect(messages).toHaveLength(0)
        })

        it('stamps the browser-verified origin on the request so the pipeline can origin-bind it', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            void transport.send(ORIGIN, 'requestTransactionSigning', {
                txns: [{ txn: 'AA==' }],
            })
            await flush()
            const message = messages[0]
            if (message.kind !== 'request')
                throw new Error('expected a request')
            expect(message.verifiedOrigin).toBe(ORIGIN)
        })

        it('still raises a sign request while the wallet is locked, for the approval to unlock', async () => {
            const { transport, registry, messages } = setup([connected()], {
                isWalletLocked: () => true,
            })
            await registry.initialize()

            void transport.send(
                ORIGIN,
                'requestTransactionSigning',
                { txns: [{ txn: 'AA==' }] },
                { isWalletLocked: true },
            )
            await flush()

            expect(messages.map(message => message.kind)).toEqual(['request'])
        })

        it('emits a sign-transactions request keyed by a handler-minted id and maps the result back', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const pending = transport.send(
                ORIGIN,
                'requestTransactionSigning',
                {
                    txns: [{ txn: 'AA==' }],
                    opts: { message: 'ignored on the wire' },
                },
                { id: 'page-chosen-id' },
            )
            await flush()
            const message = messages[0]
            if (message.kind !== 'request')
                throw new Error('expected a request')
            expect(message.correlationId).not.toBe('page-chosen-id')
            expect(message.connectionId).toBe(ORIGIN)
            expect(message.sourceType).toBe('injected')
            expect(message.authorizedAccounts).toEqual([ADDR_A])
            expect(message.operation).toEqual({
                type: 'sign-transactions',
                group: [{ txn: 'AA==' }],
            })
            await message.respond({
                type: 'sign-transactions',
                signed: ['c2ln', null],
            })
            const response = await pending
            expect(response.id).toBe('page-chosen-id')
            expect(resultOf(response)).toEqual(['c2ln', null])
        })

        it('maps a sign-data result to base64 signatures', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const pending = transport.send(ORIGIN, 'requestDataSigning', {
                data: [{ signer: ADDR_A, data: 'aGVsbG8=', message: 'hi' }],
            })
            await flush()
            const message = messages[0]
            if (message.kind !== 'request')
                throw new Error('expected a request')
            expect(message.operation.type).toBe('sign-data')
            await message.respond({
                type: 'sign-data',
                signatures: [new Uint8Array([1, 2, 3])],
            })
            expect(resultOf(await pending)).toEqual(['AQID'])
        })

        it('answers a DappRequestRejectedError with UserRejected', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const pending = transport.send(
                ORIGIN,
                'requestTransactionSigning',
                {
                    txns: [{ txn: 'AA==' }],
                },
            )
            await flush()
            const m = messages[0]
            if (m.kind !== 'request') throw new Error('expected a request')
            await m.reject(new DappRequestRejectedError())
            expect(errorOf(await pending)?.code).toBe(
                JsonRpcErrorCode.UserRejected,
            )
        })

        it('maps a user rejection to UserRejected and other failures to a sanitized InternalError', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const first = transport.send(ORIGIN, 'requestTransactionSigning', {
                txns: [{ txn: 'AA==' }],
            })
            await flush()
            const cancelled = Object.assign(new Error('User cancelled'), {
                name: 'UserCancelledError',
            })
            const m1 = messages[0]
            if (m1.kind !== 'request') throw new Error('expected a request')
            await m1.reject(cancelled)
            expect(errorOf(await first)?.code).toBe(
                JsonRpcErrorCode.UserRejected,
            )

            const second = transport.send(ORIGIN, 'requestTransactionSigning', {
                txns: [{ txn: 'AA==' }],
            })
            await flush()
            const m2 = messages[1]
            if (m2.kind !== 'request') throw new Error('expected a request')
            await m2.reject(new Error(`secret address ${ADDR_B}`))
            const error = errorOf(await second)
            expect(error?.code).toBe(JsonRpcErrorCode.InternalError)
            expect(error?.message).not.toContain(ADDR_B)
        })

        it('relays the message of an error the chain adapter names, and only that one', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const first = transport.send(ORIGIN, 'requestTransactionSigning', {
                txns: [{ txn: 'AA==' }],
            })
            const second = transport.send(ORIGIN, 'requestTransactionSigning', {
                txns: [{ txn: 'AA==' }],
            })
            await flush()
            const [m1, m2] = messages
            if (m1.kind !== 'request' || m2.kind !== 'request')
                throw new Error('expected requests')
            await m1.reject(
                Object.assign(new Error('group is malformed'), {
                    name: RELAYABLE_ERROR_NAME,
                }),
            )
            await m2.reject(
                Object.assign(new Error('group is malformed'), {
                    name: 'OtherError',
                }),
            )
            expect(errorOf(await first)?.message).toBe('group is malformed')
            expect(errorOf(await second)?.message).toBe(
                'An error occurred during signing',
            )
        })

        it('answers InvalidParams when txns is missing', async () => {
            const { transport, registry } = setup([connected()])
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'requestTransactionSigning',
                {},
            )
            expect(errorOf(response)).toEqual({
                code: JsonRpcErrorCode.InvalidParams,
                message: 'Missing required param: txns',
            })
        })

        it('answers InvalidParams with the size-limit message when the chain adapter finds the request out of bounds', async () => {
            const { transport, registry, messages } = setup([connected()], {
                adapter: fakeChainAdapter({
                    parseSigningParams: () => ({
                        ok: false,
                        reason: 'out-of-bounds',
                        message: 'Request exceeds size limits',
                    }),
                }),
            })
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'requestTransactionSigning',
                { txns: [{ txn: 'AA==' }] },
            )
            expect(errorOf(response)).toEqual({
                code: JsonRpcErrorCode.InvalidParams,
                message: 'Request exceeds size limits',
            })
            expect(messages.some(m => m.kind === 'request')).toBe(false)
        })

        it.each(['requestTransactionSigning', 'requestDataSigning'])(
            'answers %s for a chain with no adapter before the registry sees it',
            async method => {
                const { transport, registry, messages } = setup([connected()], {
                    adapter: null,
                })
                await registry.initialize()
                const response = await transport.send(ORIGIN, method, {
                    txns: [{ txn: 'AA==' }],
                    data: [{ signer: ADDR_A, data: 'aGVsbG8=' }],
                })
                expect(errorOf(response)?.code).toBe(
                    JsonRpcErrorCode.NetworkNotSupported,
                )
                expect(messages).toHaveLength(0)
            },
        )

        it('maps the registry rejecting a malformed payload to InvalidParams, before any request reaches a subscriber', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const response = await transport.send(
                ORIGIN,
                'requestTransactionSigning',
                { txns: 'nope' },
            )
            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.InvalidParams)
            expect(messages.some(m => m.kind === 'request')).toBe(false)
        })

        it('expires an unanswered request: page gets RequestTimedOut and the registry hears request-expired', async () => {
            const { transport, registry, messages } = setup([connected()])
            await registry.initialize()
            const pending = transport.send(
                ORIGIN,
                'requestTransactionSigning',
                { txns: [{ txn: 'AA==' }] },
            )
            await flush()
            vi.advanceTimersByTime(1_001)
            expect(errorOf(await pending)?.code).toBe(
                JsonRpcErrorCode.RequestTimedOut,
            )
            expect(
                messages.some(
                    m =>
                        m.kind === 'request-expired' &&
                        m.connectionId === ORIGIN,
                ),
            ).toBe(true)
        })
    })

    describe('getEmptySignatures', () => {
        const signaturesAdapter = () =>
            fakeChainAdapter({
                emptySignaturesFor: addresses =>
                    Object.fromEntries(
                        addresses.map(address => [address, 'gA==']),
                    ),
            })

        it("answers a connected origin with its live accounts' empty signatures, no prompt", async () => {
            const { transport, registry, proposals, messages } = setup(
                [{ ...connected(), accounts: [ADDR_A, ADDR_C] }],
                { adapter: signaturesAdapter() },
            )
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'getEmptySignatures',
                { network: 'mainnet' },
                { hasUserActivation: false },
            )

            // ADDR_C is no longer a signing account, so it is never answered.
            expect(resultOf(response)).toEqual({ [ADDR_A]: 'gA==' })
            expect(proposals).toHaveLength(0)
            expect(messages).toHaveLength(0)
        })

        it('answers none on a chain without empty signatures', async () => {
            const { transport, registry } = setup([connected()], {
                adapter: fakeChainAdapter(),
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'getEmptySignatures',
                { network: 'mainnet' },
            )

            expect(resultOf(response)).toEqual({})
        })

        it('refuses an origin that is not connected', async () => {
            const { transport, registry } = setup([], {
                adapter: signaturesAdapter(),
            })
            await registry.initialize()

            const response = await transport.send(ORIGIN, 'getEmptySignatures')

            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
        })

        it('answers none while the wallet is locked', async () => {
            const { transport, registry } = setup([connected()], {
                adapter: signaturesAdapter(),
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'getEmptySignatures',
                undefined,
                { isWalletLocked: true },
            )

            expect(resultOf(response)).toEqual({})
        })

        it('refuses a site flagged since its approval', async () => {
            const { transport, registry } = setup([connected()], {
                adapter: signaturesAdapter(),
                siteWarningOf: async () => 'blocked',
            })
            await registry.initialize()

            const response = await transport.send(ORIGIN, 'getEmptySignatures')

            expect(errorOf(response)?.code).toBe(JsonRpcErrorCode.Unauthorized)
        })

        it("refuses a network other than the wallet's current one", async () => {
            const { transport, registry } = setup([connected()], {
                adapter: signaturesAdapter(),
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'getEmptySignatures',
                { network: 'testnet' },
            )

            expect(errorOf(response)?.code).toBe(
                JsonRpcErrorCode.NetworkNotSupported,
            )
        })
    })

    describe('matchesChainScope', () => {
        it('matches only the selected network of its own chain', () => {
            const { handler } = setup()
            const connection = connected()

            expect(
                handler.matchesChainScope(connection, {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                }),
            ).toBe(true)
            expect(
                handler.matchesChainScope(connection, {
                    chainId: 'algorand',
                    networkId: 'testnet',
                }),
            ).toBe(false)
            expect(
                handler.matchesChainScope(connection, {
                    chainId: 'ethereum',
                    networkId: 'mainnet',
                }),
            ).toBe(false)
        })
    })

    describe('getAddresses / disconnect / unknown', () => {
        it('returns the approved accounts with names, or Unauthorized when not connected', async () => {
            const { transport, registry } = setup([connected()])
            await registry.initialize()
            expect(
                resultOf(await transport.send(ORIGIN, 'getAddresses')),
            ).toEqual([{ address: ADDR_A, name: 'Main' }])
            expect(
                errorOf(
                    await transport.send(
                        'https://other.example',
                        'getAddresses',
                    ),
                )?.code,
            ).toBe(JsonRpcErrorCode.Unauthorized)
        })

        it('shows a connected site no accounts while the wallet is locked, without a site check', async () => {
            const siteWarningOf = vi.fn(
                async (): Promise<SiteWarningLevel> => 'blocked',
            )
            const { transport, registry } = setup([connected()], {
                siteWarningOf,
            })
            await registry.initialize()

            const response = await transport.send(
                ORIGIN,
                'getAddresses',
                undefined,
                { isWalletLocked: true },
            )

            expect(resultOf(response)).toEqual([])
            expect(siteWarningOf).not.toHaveBeenCalled()
        })

        it('drops an approved address the wallet no longer lists as signing-capable', async () => {
            const stale: Connection = {
                ...connected(),
                accounts: [ADDR_A, 'C'.repeat(58)],
            }
            const { transport, registry } = setup([stale])
            await registry.initialize()
            expect(
                resultOf(await transport.send(ORIGIN, 'getAddresses')),
            ).toEqual([{ address: ADDR_A, name: 'Main' }])
        })

        it('disconnect from the page removes the record and notifies the origin', async () => {
            const { transport, registry, store } = setup([connected()])
            await registry.initialize()
            const response = await transport.send(ORIGIN, 'disconnect')
            expect(resultOf(response)).toBeNull()
            expect(await store.get(ORIGIN)).toBeUndefined()
            expect(transport.notifications).toEqual([
                {
                    origin: ORIGIN,
                    notification: {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.disconnect,
                        params: {},
                    },
                },
            ])
        })

        it('disconnect from the wallet (registry) notifies the origin too', async () => {
            const { transport, registry } = setup([connected()])
            await registry.initialize()
            await registry.disconnect(ORIGIN)
            expect(
                transport.notifications.map(n => n.notification.method),
            ).toEqual([DAPP_NOTIFICATIONS.disconnect])
        })

        describe('when something changes during the site check', () => {
            const setupChecked = (duringCheck: () => unknown) => {
                let isLocked = false
                const site = setup([connected()], {
                    siteWarningOf: async () => {
                        await duringCheck()
                        return 'clear'
                    },
                    isWalletLocked: () => isLocked,
                })
                return {
                    ...site,
                    lock: () => {
                        isLocked = true
                    },
                }
            }
            const ask = (transport: FakeDappTransport, method: DappMethod) =>
                transport.send(ORIGIN, method, undefined, {
                    hasUserActivation: false,
                })

            it('a wallet locked meanwhile answers no account', async () => {
                const site = setupChecked(() => site.lock())
                await site.registry.initialize()

                expect(
                    errorOf(await ask(site.transport, 'connect'))?.code,
                ).toBe(JsonRpcErrorCode.Unauthorized)
                expect(
                    resultOf(await ask(site.transport, 'getAddresses')),
                ).toEqual([])
                expect(
                    resultOf(await ask(site.transport, 'getEmptySignatures')),
                ).toEqual({})
            })

            it.each(['connect', 'getAddresses', 'getEmptySignatures'] as const)(
                'a site disconnected meanwhile gets nothing from %s',
                async method => {
                    const site = setupChecked(() =>
                        site.registry.disconnect(ORIGIN),
                    )
                    await site.registry.initialize()

                    expect(
                        errorOf(await ask(site.transport, method))?.code,
                    ).toBe(JsonRpcErrorCode.Unauthorized)
                },
            )

            it.each<Parameters<NonNullable<ConnectionHandler['notify']>>[1]>([
                { type: 'lock-changed', isLocked: false },
                {
                    type: 'accounts-changed',
                    chainId: 'algorand',
                    accounts: [ADDR_A],
                    changed: [ADDR_A],
                },
            ])(
                'a site disconnected meanwhile is pushed no accounts on $type',
                async notice => {
                    const site = setupChecked(() =>
                        site.registry.disconnect(ORIGIN),
                    )
                    await site.registry.initialize()

                    await site.handler.notify?.(ORIGIN, notice)

                    expect(
                        JSON.stringify(site.transport.notifications),
                    ).not.toContain(ADDR_A)
                },
            )
        })

        describe('wallet notices', () => {
            const notified = async (
                notice: Parameters<NonNullable<ConnectionHandler['notify']>>[1],
                overrides: Parameters<typeof setup>[1] = {},
            ) => {
                const { transport, registry, handler } = setup(
                    [connected()],
                    overrides,
                )
                await registry.initialize()
                await handler.notify?.(ORIGIN, notice)
                return transport.notifications.map(n => n.notification)
            }

            it('reports an Algorand network change as the page-facing network', async () => {
                expect(
                    await notified({
                        type: 'network-changed',
                        scope: { chainId: 'algorand', networkId: 'testnet' },
                    }),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.networkChanged,
                        params: { network: 'testnet' },
                    },
                ])
            })

            it('says nothing about a network it must not disclose', async () => {
                expect(
                    await notified({
                        type: 'network-changed',
                        scope: { chainId: 'algorand', networkId: 'custom' },
                    }),
                ).toEqual([])
            })

            it('ignores a network notice for another chain', async () => {
                expect(
                    await notified({
                        type: 'network-changed',
                        scope: { chainId: 'ethereum', networkId: 'sepolia' },
                    }),
                ).toEqual([])
            })

            it('ignores an accounts notice for another chain', async () => {
                expect(
                    await notified({
                        type: 'accounts-changed',
                        chainId: 'ethereum',
                        accounts: [ADDR_A],
                        changed: [ADDR_A],
                    }),
                ).toEqual([])
            })

            it('reports only the connection’s addresses the wallet still holds, when it held a changed one', async () => {
                expect(
                    await notified({
                        type: 'accounts-changed',
                        chainId: 'algorand',
                        accounts: [ADDR_A, ADDR_B],
                        changed: [ADDR_B, ADDR_A],
                    }),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.accountsChanged,
                        params: { accounts: [ADDR_A] },
                    },
                ])
            })

            it('reports an empty list once the wallet holds none of them', async () => {
                expect(
                    await notified({
                        type: 'accounts-changed',
                        chainId: 'algorand',
                        accounts: [ADDR_B],
                        changed: [ADDR_A],
                    }),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.accountsChanged,
                        params: { accounts: [] },
                    },
                ])
            })

            it('pushes no accounts while the wallet is locked', async () => {
                expect(
                    await notified(
                        {
                            type: 'accounts-changed',
                            chainId: 'algorand',
                            accounts: [ADDR_A, ADDR_B],
                            changed: [ADDR_A],
                        },
                        { isWalletLocked: () => true },
                    ),
                ).toEqual([])
            })

            it('pushes no accounts to a site flagged since its approval', async () => {
                expect(
                    await notified(
                        {
                            type: 'accounts-changed',
                            chainId: 'algorand',
                            accounts: [ADDR_A, ADDR_B],
                            changed: [ADDR_A],
                        },
                        { siteWarningOf: async () => 'blocked' },
                    ),
                ).toEqual([])
            })

            it('pushes no accounts when the wallet locks during the site check', async () => {
                let isLocked = false

                expect(
                    await notified(
                        {
                            type: 'accounts-changed',
                            chainId: 'algorand',
                            accounts: [ADDR_A, ADDR_B],
                            changed: [ADDR_A],
                        },
                        {
                            siteWarningOf: async () => {
                                isLocked = true
                                return 'clear'
                            },
                            isWalletLocked: () => isLocked,
                        },
                    ),
                ).toEqual([])
            })

            it('withdraws the accounts when the wallet locks', async () => {
                expect(
                    await notified({ type: 'lock-changed', isLocked: true }),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.accountsChanged,
                        params: { accounts: [] },
                    },
                ])
            })

            it('hands back the granted accounts the wallet still holds when it unlocks', async () => {
                expect(
                    await notified({ type: 'lock-changed', isLocked: false }),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.accountsChanged,
                        params: { accounts: [ADDR_A] },
                    },
                ])
            })

            it('sends no accounts on unlock when the wallet locks again during the site check', async () => {
                let isLocked = false

                expect(
                    await notified(
                        { type: 'lock-changed', isLocked: false },
                        {
                            siteWarningOf: async () => {
                                isLocked = true
                                return 'clear'
                            },
                            isWalletLocked: () => isLocked,
                        },
                    ),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.accountsChanged,
                        params: { accounts: [] },
                    },
                ])
            })

            it('keeps the accounts from a site flagged since its approval when the wallet unlocks', async () => {
                expect(
                    await notified(
                        { type: 'lock-changed', isLocked: false },
                        { siteWarningOf: async () => 'blocked' },
                    ),
                ).toEqual([
                    {
                        jsonrpc: '2.0',
                        method: DAPP_NOTIFICATIONS.accountsChanged,
                        params: { accounts: [] },
                    },
                ])
            })

            it('stays quiet when the changed addresses are none of the connection’s', async () => {
                expect(
                    await notified({
                        type: 'accounts-changed',
                        chainId: 'algorand',
                        accounts: [ADDR_A, ADDR_B],
                        changed: [ADDR_B],
                    }),
                ).toEqual([])
            })
        })

        it('answers MethodNotFound for anything outside the method set', async () => {
            const { transport, registry } = setup()
            await registry.initialize()
            expect(
                errorOf(await transport.send(ORIGIN, 'pushWebView'))?.code,
            ).toBe(JsonRpcErrorCode.MethodNotFound)
        })

        it('stops listening on teardown', async () => {
            const { transport, registry } = setup()
            await registry.initialize()
            await registry.teardown()
            expect(transport.listener).toBeUndefined()
        })
    })
})
