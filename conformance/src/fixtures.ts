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
    BIP32DerivationType,
    fromSeed,
    KeyContext,
    XHDWalletAPI,
} from '@algorandfoundation/xhd-wallet-api'
import { mnemonicToSeed } from '@scure/bip39'
import algosdk from 'algosdk'

import { FALLBACK_PQ_MULTIPLIER } from '@perawallet/wallet-core-chain-algorand/blockchain/constants'
import { calculateMinTxnFee } from '@perawallet/wallet-core-chain-algorand/blockchain/fees/feeCalculator'
import type { PeraTransaction } from '@perawallet/wallet-core-chain-algorand/blockchain/models/algosdk-shapes'
import {
    ALGORAND_CHAIN_ID,
    algorandDescriptor,
} from '@perawallet/wallet-core-chain-algorand/descriptor'
import { algorandBroadcasterAdapter } from '@perawallet/wallet-core-chain-algorand/signing/broadcaster'
import {
    buildOptInTxs,
    buildTransferTxs,
} from '@perawallet/wallet-core-chain-algorand/transactions/builders'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type {
    ConformanceFixtures,
    KeyKindFixture,
    TransferDeclaration,
} from '@perawallet/wallet-core-conformance-core'

import {
    createAlgo25Account,
    createHdAccount,
    createQuantumAccount,
    fundAccount,
    type ConformanceAccount,
} from './harness/accounts'
import {
    algokeyAddressFromMnemonic,
    algokeyQuantumAddressFromMnemonic,
    algokeyQuantumSign,
    algokeySign,
} from './harness/algokey'
import { expectConformant } from './harness/assert/roundTrip'
import { createTestAsset, onlyTxn, signWithKeystore } from './harness/build'
import { balanceOf, getConformanceClient, holdingOf } from './harness/client'
import {
    createConformanceKeyStore,
    type ConformanceKeyStore,
} from './harness/keystore'
import { localNetScope } from './harness/scope'
import {
    GO_ALGORAND_PQ_VECTOR,
    IN_REPO_HD_VECTOR,
} from './vectors/knownAnswerVectors'

export type AlgorandConformanceWallet = {
    scope: ChainScope
    keyStore: ConformanceKeyStore
}

type AlgorandKeyKind = KeyKindFixture<
    AlgorandConformanceWallet,
    ConformanceAccount,
    PeraTransaction
>

/**
 * Derives the address for `mnemonic`/`index` by calling
 * `@algorandfoundation/xhd-wallet-api` directly, bypassing the keystore and its
 * shim wiring entirely.
 *
 * NOT an independent oracle: keystore-core's default `BIP32-Ed25519` shim
 * binding *is* this same package, so comparing against it cannot catch a bug in
 * the library's own derivation math; the pinned HD vector is the independent
 * check for that. It does catch a wiring bug on the app's path (wrong path
 * segment, derivation type or metadata). algokey has no ARC-52 /
 * BIP32-Ed25519 command to compare with instead.
 */
const deriveAddressViaLibraryDirectly = async (
    mnemonic: string,
    index: number,
): Promise<string> => {
    const rootKey = fromSeed(Buffer.from(await mnemonicToSeed(mnemonic)))
    const publicKey = await new XHDWalletAPI().keyGen(
        rootKey,
        KeyContext.Address,
        0,
        index,
        BIP32DerivationType.Peikert,
    )
    return algosdk.encodeAddress(publicKey)
}

// algokey takes the bare unsigned blob, not the "TX"-prefixed preimage.
// `PeraTransaction` only hides members from the type; the object is algosdk's.
const encodedUnsigned = (unsigned: PeraTransaction): Uint8Array =>
    algosdk.encodeUnsignedTransaction(unsigned as algosdk.Transaction)

const algo25: AlgorandKeyKind = {
    name: 'algo25',
    createAccount: ({ keyStore }) => createAlgo25Account(keyStore),
    independentAddressOf: ({ mnemonic }) =>
        algokeyAddressFromMnemonic(mnemonic),
    vectors: [],
    signIndependently: ({ mnemonic }, unsigned) =>
        algokeySign({
            mnemonic,
            unsignedTxn: encodedUnsigned(unsigned),
        }),
}

const hd: AlgorandKeyKind = {
    name: 'hd',
    createAccount: ({ keyStore }, keyIndex) =>
        createHdAccount(keyStore, undefined, keyIndex),
    independentAddressOf: ({ mnemonic }, keyIndex) =>
        deriveAddressViaLibraryDirectly(mnemonic, keyIndex),
    vectors: [
        {
            name: 'the in-repo pinned vector',
            address: IN_REPO_HD_VECTOR.address,
            deriveAddress: async ({ keyStore }) =>
                (await createHdAccount(keyStore, IN_REPO_HD_VECTOR.mnemonic, 0))
                    .address,
        },
    ],
    signIndependently: null,
}

const quantum: AlgorandKeyKind = {
    name: 'quantum',
    createAccount: ({ keyStore }) => createQuantumAccount(keyStore),
    independentAddressOf: async ({ mnemonic }) =>
        (await algokeyQuantumAddressFromMnemonic(mnemonic)).address,
    vectors: [
        {
            name: 'the go-algorand pinned vector',
            address: GO_ALGORAND_PQ_VECTOR.address,
            deriveAddress: async ({ keyStore }) =>
                (
                    await createQuantumAccount(
                        keyStore,
                        algosdk.mnemonicFromSeed(GO_ALGORAND_PQ_VECTOR.entropy),
                    )
                ).address,
        },
    ],
    signIndependently: ({ mnemonic }, unsigned) =>
        algokeyQuantumSign({
            mnemonic,
            unsignedTxn: encodedUnsigned(unsigned),
        }),
}

// A post-quantum signature pays a surcharge the builder doesn't add by itself.
const explicitFeeOf = async ({
    kind,
}: ConformanceAccount): Promise<bigint | undefined> => {
    if (kind !== 'quantum') return undefined
    const { minFee } = await getConformanceClient()
        .client.algod.getTransactionParams()
        .do()
    return calculateMinTxnFee({
        baseMinFee: BigInt(minFee),
        isPQSigner: true,
        pqMultiplier: FALLBACK_PQ_MULTIPLIER,
    })
}

// Not the harness's `submitAndConfirm`, which skips the app's broadcaster.
const broadcast = async (
    scope: ChainScope,
    signedBytes: Uint8Array,
): Promise<string> => {
    const txIds = await algorandBroadcasterAdapter.submit(scope, [signedBytes])
    await algorandBroadcasterAdapter.waitForConfirmation(scope, txIds)
    return txIds[0]
}

const isNative = ({ assetRef }: TransferDeclaration): boolean =>
    assetRef.assetId === algorandDescriptor.nativeAsset.ref.assetId

export const algorandConformanceFixtures = (): ConformanceFixtures<
    AlgorandConformanceWallet,
    ConformanceAccount,
    PeraTransaction
> => ({
    name: 'algorand',
    nativeAsset: algorandDescriptor.nativeAsset.ref,
    openWallet: async () => ({
        scope: await localNetScope(),
        keyStore: await createConformanceKeyStore(),
    }),
    keyKinds: [algo25, hd, quantum],
    creditedAmount: 1_000_000n,
    fund: (_wallet, address, amount) => fundAccount(address, amount),
    readNativeBalance: (_wallet, address) => balanceOf(address),
    transfers: {
        funding: 10_000_000n,
        // Above the minimum balance, since the recipient starts empty.
        nativeAmounts: [{ name: 'a quarter of an Algo', amount: 250_000n }],
        tokens: [
            {
                name: 'an asset',
                amount: 400n,
                issue: async (
                    { scope, keyStore },
                    holder,
                    recipient,
                    amount,
                ) => {
                    const assetId = await createTestAsset(keyStore, holder, {
                        total: amount * 2n,
                    })
                    await fundAccount(recipient.address, 1_000_000n)
                    const optIn = onlyTxn(
                        await buildOptInTxs({
                            scope,
                            sender: recipient.address,
                            assetId: assetId.toString(),
                        }),
                    )
                    await broadcast(
                        scope,
                        await signWithKeystore(keyStore, recipient, optIn),
                    )
                    return {
                        chainId: ALGORAND_CHAIN_ID,
                        assetId: assetId.toString(),
                    }
                },
            },
        ],
        buildTransfer: async ({ scope }, sender, declared) =>
            onlyTxn(
                await buildTransferTxs({
                    scope,
                    sender: declared.from,
                    receiver: declared.to,
                    assetId: declared.assetRef.assetId,
                    amount: declared.amount,
                    fee: await explicitFeeOf(sender),
                }),
            ),
        sign: ({ keyStore }, signer, unsigned) =>
            signWithKeystore(keyStore, signer, unsigned),
        submitAndConfirm: ({ scope }, signedBytes) =>
            broadcast(scope, signedBytes),
        expectConfirmedAsDeclared: async (
            _wallet,
            {
                sender,
                declared,
                unsigned,
                signedBytes,
                txId,
                senderBalanceBefore,
            },
        ) => {
            const transfer = {
                sender: declared.from,
                receiver: declared.to,
                amount: declared.amount,
                fee: (await explicitFeeOf(sender)) ?? unsigned.fee,
            }
            await expectConformant({
                intent: isNative(declared)
                    ? { type: 'pay', ...transfer }
                    : {
                          type: 'axfer',
                          assetId: BigInt(declared.assetRef.assetId),
                          ...transfer,
                      },
                signedBytes,
                txId,
                senderBalanceBefore,
            })
        },
        readTokenBalance: async (_wallet, address, { assetId }) =>
            (await holdingOf(address, BigInt(assetId))) ?? 0n,
    },
})
