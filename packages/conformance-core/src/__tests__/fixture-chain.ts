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

import {
    createPrivateKey,
    createPublicKey,
    generateKeyPairSync,
    sign as signBytes,
    type KeyObject,
} from 'node:crypto'
import { Decimal } from 'decimal.js'
import { vi } from 'vitest'

import type {
    ChainScope,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    fixturePlanner,
    TEST_SIGNING_SCHEMES,
    type FixturePayload,
} from '@perawallet/wallet-core-chain-contract/testing'
import { fixtureAccountsAdapter } from '@perawallet/wallet-core-chain-fixture/accounts/adapter'
import {
    FIXTURE_NATIVE_ASSET_ID,
    FIXTURE_TOKEN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureDescriptor } from '@perawallet/wallet-core-chain-fixture/descriptor'
import {
    FIXTURE_NODE_URL,
    requestFixtureNode,
} from '@perawallet/wallet-core-chain-fixture/node-client'
import { fixtureBroadcasterAdapter } from '@perawallet/wallet-core-chain-fixture/signing/broadcaster'
import {
    assetRefOf,
    FIXTURE_MIN_FEE,
    readTransferBody,
} from '@perawallet/wallet-core-chain-fixture/transaction'
import { fixtureTransferAdapter } from '@perawallet/wallet-core-chain-fixture/transactions/transfer'

import type { ConformanceFixtures, SentTransfer } from '../fixtures'

export type FixtureWallet = {
    scope: ChainScope
    keys: Map<string, KeyObject>
}

export type FixtureAccount = { address: string; publicKey: Uint8Array }

/** Ways to break the node, so a spec can watch a case catch it. */
export type NodeFaults = {
    credit?: (amount: bigint) => bigint
    debit?: (amount: bigint) => bigint
    fee?: bigint
    isNeverConfirming?: boolean
}

type Move = {
    signer: string
    to: string
    assetId: string
    amount: string
}

const NETWORK = {
    networkId: 'mainnet',
    scheme: TEST_SIGNING_SCHEMES.ed25519,
} as const

// RFC 8032, section 7.1, test 1.
const RFC_8032_SEED =
    '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'
const RFC_8032_ADDRESS = 'fxd75a980182b10ab7d54bfed3c964073a0ee172f3'
const PKCS8_ED25519_PREFIX = '302e020100300506032b657004220420'

const publicKeyOf = (privateKey: KeyObject): Uint8Array =>
    Buffer.from(
        createPublicKey(privateKey).export({ format: 'jwk' }).x as string,
        'base64url',
    )

const createNode = (faults: NodeFaults) => {
    const native = new Map<string, bigint>()
    const tokens = new Map<string, bigint>()
    const transactions = new Map<string, Move>()

    const tokenKey = (address: string, assetId: string) =>
        `${address}/${assetId}`
    const add = (ledger: Map<string, bigint>, key: string, amount: bigint) =>
        ledger.set(key, (ledger.get(key) ?? 0n) + amount)

    const apply = (bytes: number[]) => {
        const { signer, body, signatures } = JSON.parse(
            new TextDecoder().decode(new Uint8Array(bytes)),
        ) as FixturePayload & { signatures: number[][] }
        const { to, assetId, amount } = readTransferBody(body)!
        const moved = BigInt(amount!)
        const debited = faults.debit?.(moved) ?? moved
        const credited = faults.credit?.(moved) ?? moved

        add(native, signer, -(faults.fee ?? BigInt(FIXTURE_MIN_FEE)))
        if (assetId === FIXTURE_NATIVE_ASSET_ID) {
            add(native, signer, -debited)
            add(native, to, credited)
        } else {
            add(tokens, tokenKey(signer, assetId!), -debited)
            add(tokens, tokenKey(to, assetId!), credited)
        }
        transactions.set(Buffer.from(signatures[0]).toString('hex'), {
            signer,
            to,
            assetId: assetId!,
            amount: amount!,
        })
    }

    const accountOf = (address: string) => ({
        balance: String(native.get(address) ?? 0n),
        assets: Object.fromEntries(
            [...tokens]
                .filter(([key]) => key.startsWith(`${address}/`))
                .map(([key, amount]) => [
                    key.slice(address.length + 1),
                    String(amount),
                ]),
        ),
    })

    const fetch = async (
        url: string,
        init?: { body?: string },
    ): Promise<Response> => {
        const [resource, id] = url
            .slice(FIXTURE_NODE_URL.length + 1)
            .split('/')
        if (resource === 'accounts') return Response.json(accountOf(id))
        if (init?.body !== undefined) {
            const { transactions: signed } = JSON.parse(init.body) as {
                transactions: number[][]
            }
            signed.forEach(apply)
            return Response.json({})
        }
        const move = transactions.get(id)
        return move
            ? Response.json({
                  ...move,
                  isConfirmed: !faults.isNeverConfirming,
              })
            : Response.json({ code: 'not-found' }, { status: 404 })
    }

    return {
        fetch,
        credit: (address: string, amount: bigint) =>
            add(native, address, amount),
        creditToken: (address: string, assetId: string, amount: bigint) =>
            add(tokens, tokenKey(address, assetId), amount),
    }
}

const readAccountState = (address: string) =>
    fixtureAccountsAdapter.fetchAccountState(address, fixtureScope(), {
        priorChainState: undefined,
    })

const balanceOf = async (address: string): Promise<bigint> =>
    BigInt(
        (
            await readAccountState(address)
        ).nativeBalanceBaseUnits.toFixed(),
    )

const expectConfirmedAsDeclared = async (
    _wallet: FixtureWallet,
    {
        declared,
        signedBytes,
        txId,
        senderBalanceBefore,
    }: SentTransfer<FixtureAccount, UnsignedTransaction>,
): Promise<void> => {
    const expected: Move = {
        signer: declared.from,
        to: declared.to,
        assetId: declared.assetRef.assetId,
        amount: String(declared.amount),
    }
    const { signer, body } = JSON.parse(
        new TextDecoder().decode(signedBytes),
    ) as FixturePayload
    expect({ signer, ...readTransferBody(body) }).toEqual({
        signer: expected.signer,
        to: expected.to,
        assetId: expected.assetId,
        amount: expected.amount,
    })
    expect(
        await requestFixtureNode(`/transactions/${txId}`),
    ).toMatchObject(expected)

    const isNativeSpend =
        expected.assetId === FIXTURE_NATIVE_ASSET_ID &&
        declared.from !== declared.to
    expect(senderBalanceBefore - (await balanceOf(declared.from))).toBe(
        BigInt(FIXTURE_MIN_FEE) + (isNativeSpend ? declared.amount : 0n),
    )
}

export const fixtureChainConformance = (
    faults: NodeFaults = {},
): ConformanceFixtures<
    FixtureWallet,
    FixtureAccount,
    UnsignedTransaction
> => {
    const node = createNode(faults)
    const minted = new Map<string, KeyObject>()

    return {
        name: 'fixturehex',
        nativeAsset: fixtureDescriptor.nativeAsset.ref,
        openWallet: async () => {
            vi.stubGlobal('fetch', node.fetch)
            return { scope: fixtureScope(), keys: new Map() }
        },
        keyKinds: [
            {
                name: 'plain key',
                createAccount: async wallet => {
                    const { privateKey } = generateKeyPairSync('ed25519')
                    const publicKey = publicKeyOf(privateKey)
                    const address = fixtureCodec.fromPublicKey(
                        publicKey,
                        NETWORK,
                    )
                    wallet.keys.set(address, privateKey)
                    minted.set(address, privateKey)
                    return { address, publicKey }
                },
                independentAddressOf: async ({ publicKey }) =>
                    `fx${Buffer.from(publicKey).toString('hex').slice(0, 40)}`,
                vectors: [
                    {
                        name: 'the RFC 8032 test key',
                        address: RFC_8032_ADDRESS,
                        deriveAddress: async () =>
                            fixtureCodec.fromPublicKey(
                                publicKeyOf(
                                    createPrivateKey({
                                        key: Buffer.from(
                                            PKCS8_ED25519_PREFIX +
                                                RFC_8032_SEED,
                                            'hex',
                                        ),
                                        format: 'der',
                                        type: 'pkcs8',
                                    }),
                                ),
                                NETWORK,
                            ),
                    },
                ],
                signIndependently: async ({ address }, unsigned) => {
                    const { signer, body } = unsigned.payload as FixturePayload
                    const signature = signBytes(
                        null,
                        Buffer.from(body),
                        minted.get(address)!,
                    )
                    return new TextEncoder().encode(
                        JSON.stringify({
                            signer,
                            body,
                            cosigners: [],
                            signatures: [Array.from(signature)],
                        }),
                    )
                },
            },
        ],
        creditedAmount: 123_456n,
        fund: async (_wallet, address, amount) => {
            node.credit(address, amount)
        },
        readNativeBalance: (_wallet, address) => balanceOf(address),
        transfers: {
            funding: 2n ** 60n,
            nativeAmounts: [
                { name: 'a small amount', amount: 250n },
                { name: 'an amount above 2^53', amount: 2n ** 53n + 1n },
            ],
            tokens: [
                {
                    name: 'the fixture token',
                    amount: 400n,
                    issue: async (_wallet, holder, _recipient, amount) => {
                        node.creditToken(
                            holder.address,
                            FIXTURE_TOKEN_ID,
                            amount * 2n,
                        )
                        return assetRefOf(FIXTURE_TOKEN_ID)
                    },
                },
            ],
            buildTransfer: async ({ scope }, _sender, declared) => {
                const [unsigned] = await fixtureTransferAdapter.build(
                    {
                        kind: 'transfer',
                        from: declared.from,
                        to: declared.to,
                        assetRef: declared.assetRef,
                        amount: new Decimal(String(declared.amount)),
                    },
                    { scope },
                )
                return unsigned
            },
            sign: async (wallet, _signer, unsigned) => {
                const requests = await fixturePlanner.plan(unsigned)
                const signed = await fixturePlanner.assemble(
                    unsigned,
                    requests.map(
                        ({ requestIndex, signer, scheme, payload }) => ({
                            requestIndex,
                            signer,
                            scheme,
                            bytes: signBytes(
                                null,
                                payload,
                                wallet.keys.get(signer)!,
                            ),
                        }),
                    ),
                )
                return signed.bytes
            },
            submitAndConfirm: async ({ scope }, signedBytes) => {
                const txIds = await fixtureBroadcasterAdapter.submit(scope, [
                    signedBytes,
                ])
                await fixtureBroadcasterAdapter.waitForConfirmation(
                    scope,
                    txIds,
                )
                return txIds[0]
            },
            expectConfirmedAsDeclared,
            readTokenBalance: async (_wallet, address, { assetId }) => {
                const { holdings } = await readAccountState(address)
                const holding = holdings.find(h => h.assetId === assetId)
                return BigInt(holding?.amount.toFixed() ?? 0)
            },
        },
    }
}
