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

import type { Nullable } from '@perawallet/wallet-core-shared'
import type {
    DappBatchSending,
    DappNodeReads,
    DappRequestChainAdapter,
    DappRequestFailure,
    DappRequestValidation,
    DappTransactionSending,
    EnqueueTransactionSigning,
    PreparedDappBatch,
    WalletConnectRequestRoute,
    WalletConnectV2ChainSupport,
    WalletOperationType,
} from '@perawallet/wallet-core-connections'
import type {
    NetworkId,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import { fixtureCodec } from '@perawallet/wallet-core-chain-contract/testing'
import { fixtureAuthorityAt } from '../authorities'
import { FIXTURE_CHAIN_ID, fixtureScope } from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import { isFixtureNodeFailure, requestFixtureNode } from '../node-client'
import { buildFixtureTransaction, fixtureSummary } from '../transaction'

const MAX_GROUP_SIZE = 16
const V1_CHAIN_ID = 9999

const PAYLOAD_PARAMS: Record<WalletOperationType, string> = {
    'sign-transactions': 'txns',
    'sign-data': 'data',
    'send-transaction': 'transaction',
    'sign-message': 'message',
    'sign-typed-data': 'typedData',
    'switch-network': 'caip2ChainId',
    'send-batch': 'calls',
    'show-batch': 'batchId',
    'watch-asset': 'asset',
}

const WIRE_CODES: Record<DappRequestFailure, number> = {
    'user-rejected': 4001,
    'unauthorized-account': 4100,
    'unsupported-method': 4200,
    'unselected-chain': 4901,
    'unrecognized-chain': 4902,
    'invalid-params': -32_602,
    'limit-exceeded': -32_005,
}

type SendRequest = { from: string; to: string; amount: string }

const caip2ChainIdFor = (networkId: NetworkId): Nullable<string> =>
    fixtureDescriptor.networks.find(({ id }) => id === networkId)?.caip2 ?? null

const validateSend = (
    params: unknown,
    authorizedAccounts: readonly string[],
): DappRequestValidation<SendRequest> => {
    const request = params as Nullable<Partial<SendRequest>>
    if (!request?.from || !request.to || !request.amount) {
        return {
            ok: false,
            failure: 'invalid-params',
            message: 'A send names from, to and amount',
        }
    }
    return authorizedAccounts.includes(request.from)
        ? { ok: true, request: request as SendRequest }
        : {
              ok: false,
              failure: 'unauthorized-account',
              message: 'The sender is not connected',
          }
}

const transactionOf = ({
    from,
    to,
    amount,
}: SendRequest): UnsignedTransaction =>
    buildFixtureTransaction(
        fixtureScope(),
        { signer: from, body: `to:${to}`, amount },
        fixtureSummary({
            kind: 'transfer',
            direction: 'out',
            counterparty: to,
            icon: 'send',
        }),
    )

const sendTransaction: Complete<DappTransactionSending> = {
    validate: validateSend,
    build: async request => transactionOf(request as SendRequest),
}

// The first transaction's id and sender of every batch started, by batch id.
const batches = new Map<string, { sender: string; txId: string }>()

const sendBatch: Complete<DappBatchSending> = {
    validate: (params, authorizedAccounts) => {
        const calls = Array.isArray(params) ? params : []
        const refused = calls
            .map(call => validateSend(call, authorizedAccounts))
            .find(result => !result.ok)
        if (refused) return refused
        return calls.length > 0
            ? { ok: true, request: calls }
            : {
                  ok: false,
                  failure: 'invalid-params',
                  message: 'The batch is empty',
              }
    },
    prepare: async request => {
        const [first, ...following] = (request as SendRequest[]).map(
            transactionOf,
        )
        return {
            batchId: `batch-${batches.size + 1}`,
            first,
            following,
            request,
        }
    },
    start: async ({ batchId, request }: PreparedDappBatch, first) => {
        const [{ from }] = request as SendRequest[]
        batches.set(batchId, { sender: from, txId: first.id })
    },
    locate: async (batchId, authorizedAccounts) => {
        const batch = batches.get(batchId)
        return batch && authorizedAccounts.includes(batch.sender)
            ? { scope: fixtureScope(), txId: batch.txId }
            : null
    },
}

const nodeReads: Complete<DappNodeReads> = {
    methods: ['fx_getBalance'],
    request: async (networkId, method, params) => {
        if (!nodeReads.methods.includes(method)) {
            throw new Error(`fixturehex serves no ${method}`)
        }
        try {
            return {
                ok: true,
                result: await requestFixtureNode('/rpc', {
                    body: { networkId, method, params },
                }),
            }
        } catch (error) {
            if (!isFixtureNodeFailure(error)) throw error
            return {
                ok: false,
                error: { code: error.status, message: error.message },
            }
        }
    },
}

const operation = (
    type: WalletOperationType,
    params: unknown,
): WalletConnectRequestRoute => ({ kind: 'operation', type, params })

const SIGNING_ROUTES: Record<string, WalletOperationType> = {
    fx_signTransactions: 'sign-transactions',
    fx_signData: 'sign-data',
    fx_signMessage: 'sign-message',
    fx_sendTransaction: 'send-transaction',
    fx_sendBatch: 'send-batch',
}

const handleRequest = (
    method: string,
    params: unknown,
): WalletConnectRequestRoute => {
    if (Object.hasOwn(SIGNING_ROUTES, method)) {
        return operation(SIGNING_ROUTES[method], params)
    }
    if (method === 'fx_switchNetwork') {
        const [caip2ChainId] = Array.isArray(params) ? params : []
        return typeof caip2ChainId === 'string'
            ? { kind: 'switch-network', caip2ChainId }
            : {
                  kind: 'refused',
                  error: {
                      code: WIRE_CODES['invalid-params'],
                      message: 'Missing chain id',
                  },
              }
    }
    if (method === 'fx_showBatch') return operation('show-batch', params)
    if (method === 'fx_accounts') {
        return { kind: 'public-data', answer: addresses => [...addresses] }
    }
    return { kind: 'unsupported' }
}

const signingMethods = [...Object.keys(SIGNING_ROUTES), 'fx_switchNetwork']

const v2: Complete<WalletConnectV2ChainSupport> = {
    methods: [...signingMethods, 'fx_showBatch', 'fx_accounts'],
    signingMethods,
    handleRequest,
    sessionEvents: {
        chainChangedData: caip2ChainIdFor,
    } satisfies Complete<
        NonNullable<WalletConnectV2ChainSupport['sessionEvents']>
    >,
}

// Nothing is signable without the signing pipeline, so every group is answered
// unsigned. A constant, since the hook's identity must hold across renders.
const enqueueTransactionSigning: EnqueueTransactionSigning = async (
    { group },
    transport,
) => {
    await transport.respondWithResult(group.map(() => null))
    return null
}

export const fixtureDappRequestAdapter: Complete<DappRequestChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    relayableErrorNames: ['CannotSignError', 'SubmissionError'],
    parseSigningParams: (type, params) => {
        const payload = params[PAYLOAD_PARAMS[type]]
        if (payload === undefined) {
            return {
                ok: false,
                reason: 'missing',
                message: `Missing ${PAYLOAD_PARAMS[type]}`,
            }
        }
        if (Array.isArray(payload) && payload.length > MAX_GROUP_SIZE) {
            return {
                ok: false,
                reason: 'out-of-bounds',
                message: `At most ${MAX_GROUP_SIZE} are accepted`,
            }
        }
        return { ok: true, payload }
    },
    resolveReportedNetwork: ({ networkId }, customGenesisHash) =>
        customGenesisHash || !caip2ChainIdFor(networkId)
            ? undefined
            : networkId,
    emptySignaturesFor: addresses =>
        Object.fromEntries(
            addresses
                .filter(address => fixtureCodec.isValid(address))
                .map(address => [address, btoa('\0'.repeat(64))]),
        ),
    walletConnect: {
        namespace: 'fixturehex',
        caip2ChainIdFor,
        networkForCaip2ChainId: caip2 =>
            fixtureDescriptor.networks.find(network => network.caip2 === caip2)
                ?.id ?? null,
        toWireResult: result => {
            switch (result.type) {
                case 'sign-transactions': {
                    return result.signed
                }
                case 'sign-data': {
                    return result.signatures.map(bytes => Array.from(bytes))
                }
                case 'send-transaction': {
                    return result.txId
                }
                case 'send-batch': {
                    return { id: result.batchId }
                }
                case 'sign-message':
                case 'sign-typed-data': {
                    return Array.from(result.signature)
                }
                default: {
                    return null
                }
            }
        },
        toWireErrorCode: failure => WIRE_CODES[failure],
        v1: {
            isChainIdAcceptable: (chainId, networkId) =>
                chainId === V1_CHAIN_ID && caip2ChainIdFor(networkId) !== null,
            networksFor: chainId =>
                chainId === V1_CHAIN_ID
                    ? fixtureDescriptor.networks.map(({ id }) => id)
                    : [],
            screenRequest: (type, _params, knownAddresses) =>
                knownAddresses.length > 0
                    ? { ok: true }
                    : { ok: false, reason: `No account can answer ${type}` },
        } satisfies Complete<
            NonNullable<DappRequestChainAdapter['walletConnect']['v1']>
        >,
        v2,
    } satisfies Complete<DappRequestChainAdapter['walletConnect']>,
    validateTransactionPayload: payload =>
        Array.isArray(payload) && payload.length > 0
            ? { ok: true, group: payload }
            : { ok: false, message: 'Empty transaction payload' },
    sendTransaction,
    sendBatch,
    nodeReads,
    validateMessagePayload: (type, params, authorizedAccounts) => {
        const { address, message } = (params ?? {}) as {
            address?: string
            message?: unknown
        }
        if (!address || message === undefined) {
            return {
                ok: false,
                failure: 'invalid-params',
                message: 'A message request names address and message',
            }
        }
        if (!authorizedAccounts.includes(address)) {
            return {
                ok: false,
                failure: 'unauthorized-account',
                message: 'The signer is not connected',
            }
        }
        return {
            ok: true,
            request: {
                method:
                    type === 'sign-message' ? 'arbitrary-data' : 'auth-data',
                signer: address,
                payload: message,
            },
        }
    },
    useEnqueueTransactionSigning: () => enqueueTransactionSigning,
    accountTypeOf: (account, _accounts, scope) => {
        const address = account.chains[FIXTURE_CHAIN_ID]?.address ?? ''
        return fixtureAuthorityAt(scope, address)
            ? 'delegated'
            : account.custody.kind
    },
}
