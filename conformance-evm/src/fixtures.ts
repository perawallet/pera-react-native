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
    bytesToHex,
    getAddress,
    hexToBytes,
    type Address,
    type Hex,
} from 'viem'
import { expect } from 'vitest'
import { createEvmClient } from '@perawallet/wallet-core-chain-ethereum/blockchain/utils/createEvmClient'
import { readBalances } from '@perawallet/wallet-core-chain-ethereum/blockchain/utils/erc20'
import { evmChainOf } from '@perawallet/wallet-core-chain-ethereum/chains/table'
import type { EthereumTransactionPayload } from '@perawallet/wallet-core-chain-ethereum/signing/adapter'
import type { UnsignedTransaction } from '@perawallet/wallet-core-chain-contract'
import type {
    ConformanceFixtures,
    KeyKindFixture,
    NativeAmount,
    TokenFixture,
} from '@perawallet/wallet-core-conformance-core'

import {
    createHdEvmAccount,
    createRawKeyEvmAccount,
    fundEvmAccount,
    nativeBalanceOf,
    type EvmConformanceAccount,
} from './harness/accounts'
import { expectEvmConformant } from './harness/assert/roundTrip'
import {
    ANVIL_DEV_PRIVATE_KEY,
    castAddressFromMnemonic,
    castAddressFromPrivateKey,
    castCalldata,
    castMktx,
    castSend,
} from './harness/cast'
import {
    createEvmConformanceEnv,
    type EvmConformanceEnv,
} from './harness/context'
import {
    deployContract,
    installMulticall3,
    type ContractName,
} from './harness/contracts'
import { EVMNET, type EvmnetChain } from './harness/evmnet'
import { signTransactionWithApp } from './harness/sign'
import { broadcastAndConfirm } from './harness/submit'
import {
    buildTransfer,
    type AppChosenFees,
} from './suites/construction/support'
import { ANVIL_DEV_MNEMONIC_VECTOR } from './vectors/knownAnswerVectors'

export type BuiltEvmTransfer = {
    unsigned: UnsignedTransaction
    fees: AppChosenFees
}

type EvmKeyKind = KeyKindFixture<
    EvmConformanceEnv,
    EvmConformanceAccount,
    BuiltEvmTransfer
>

const transactionOf = ({ unsigned }: BuiltEvmTransfer) =>
    (unsigned.payload as EthereumTransactionPayload).transaction

const signWithCast =
    (chain: EvmnetChain) =>
    async (
        { privateKey }: EvmConformanceAccount,
        built: BuiltEvmTransfer,
    ): Promise<Uint8Array> => {
        const transaction = transactionOf(built)
        return hexToBytes(
            await castMktx({
                chain,
                privateKey,
                nonce: transaction.nonce!,
                to: transaction.to!,
                value: transaction.value ?? 0n,
                data: transaction.data,
                gas: transaction.gas!,
                maxFeePerGas: transaction.maxFeePerGas!,
                maxPriorityFeePerGas: transaction.maxPriorityFeePerGas!,
            }),
        )
    }

const rawKind = (chain: EvmnetChain): EvmKeyKind => ({
    name: 'raw',
    createAccount: env => createRawKeyEvmAccount(env),
    independentAddressOf: ({ privateKey }) =>
        castAddressFromPrivateKey(privateKey),
    vectors: [
        {
            name: 'the published Anvil dev key',
            address: ANVIL_DEV_MNEMONIC_VECTOR.addresses[1],
            deriveAddress: async env =>
                (
                    await createRawKeyEvmAccount(
                        env,
                        ANVIL_DEV_MNEMONIC_VECTOR.privateKeys[1],
                    )
                ).address,
        },
    ],
    signIndependently: signWithCast(chain),
})

const hdKind = (chain: EvmnetChain): EvmKeyKind => ({
    name: 'hd',
    createAccount: (env, keyIndex) =>
        createHdEvmAccount(env, { index: keyIndex }),
    independentAddressOf: ({ mnemonic }, keyIndex) =>
        castAddressFromMnemonic({ mnemonic: mnemonic!, index: keyIndex }),
    // A vector pins the derivation, which no chain changes.
    vectors:
        chain === 'ethereum'
            ? [0, 1].map(index => ({
                  name: `the published Anvil dev vector at index ${index}`,
                  address: ANVIL_DEV_MNEMONIC_VECTOR.addresses[index]!,
                  deriveAddress: async env =>
                      (
                          await createHdEvmAccount(env, {
                              mnemonic: ANVIL_DEV_MNEMONIC_VECTOR.mnemonic,
                              index,
                          })
                      ).address,
              }))
            : [],
    signIndependently: signWithCast(chain),
})

const token = (
    name: ContractName,
    amount: bigint,
): TokenFixture<EvmConformanceEnv, EvmConformanceAccount> => ({
    name,
    amount,
    issue: async (env, holder, _recipient, sent) => {
        // The app reads token balances through it, and a fresh node has none.
        await installMulticall3(env.chain)
        const contract = await deployContract(
            env.chain,
            name,
            ['Conformance Token', 'CFT', (10n ** 30n).toString()],
            'constructor(string,string,uint256)',
        )
        await castSend({
            chain: env.chain,
            privateKey: ANVIL_DEV_PRIVATE_KEY,
            to: contract,
            sig: 'transfer(address,uint256)',
            args: [holder.address, (sent * 2n).toString()],
        })
        return { chainId: env.chain, assetId: contract }
    },
})

const readTokenBalance = async (
    env: EvmConformanceEnv,
    address: string,
    assetId: string,
): Promise<bigint> => {
    const client = createEvmClient(env.scope, env.ctx, env.evmChain)
    const balances = await readBalances(
        client,
        [address],
        [assetId],
        // viem caches the block number, which would read before the transfer.
        await client.getBlockNumber({ cacheTime: 0 }),
    )
    const balance = balances
        .get(getAddress(address))
        ?.tokens.get(getAddress(assetId))
    if (balance === undefined) {
        throw new Error(`the app read no balance of ${assetId} for ${address}`)
    }
    return balance
}

// Only Ethereum takes the whole set; the other chains run the core path, which
// keeps the job inside its time limit.
const amountsOn = (chain: EvmnetChain): NativeAmount[] =>
    chain === 'ethereum'
        ? [
              { name: 'one wei', amount: 1n },
              { name: 'an amount above 2^53 wei', amount: 10n ** 18n + 1n },
          ]
        : [{ name: 'just over 0.001 of the coin', amount: 10n ** 15n + 1n }]

export const evmConformanceFixtures = (
    chain: EvmnetChain,
): ConformanceFixtures<
    EvmConformanceEnv,
    EvmConformanceAccount,
    BuiltEvmTransfer
> => {
    const nativeAsset = evmChainOf(chain).descriptor.nativeAsset.ref

    return {
        name: chain,
        nativeAsset,
        openWallet: () => createEvmConformanceEnv(chain),
        keyKinds:
            chain === 'ethereum'
                ? [rawKind(chain), hdKind(chain)]
                : [hdKind(chain)],
        creditedAmount: 123_456_789_012_345_678n,
        fund: (env, address, amount) =>
            fundEvmAccount(env, address as Address, amount),
        readNativeBalance: (env, address) =>
            nativeBalanceOf(env, address as Address),
        transfers: {
            funding: 2n * 10n ** 18n,
            nativeAmounts: amountsOn(chain),
            tokens:
                chain === 'ethereum'
                    ? [
                          token('TestToken', 2n ** 60n + 7n),
                          token('SixDecimalToken', 1_234_567n),
                      ]
                    : [],
            buildTransfer: (env, _sender, { from, to, assetRef, amount }) =>
                buildTransfer(env, {
                    from: from as Address,
                    to: to as Address,
                    assetRef,
                    amount,
                }),
            sign: async (env, signer, { unsigned }) =>
                hexToBytes(await signTransactionWithApp(env, signer, unsigned)),
            submitAndConfirm: async (env, signedBytes) =>
                (await broadcastAndConfirm(env, bytesToHex(signedBytes))).hash,
            expectConfirmedAsDeclared: async (
                env,
                { declared, unsigned: { fees }, signedBytes, txId },
            ) => {
                const { from, to, assetRef, amount } = declared
                const call =
                    assetRef.assetId === nativeAsset.assetId
                        ? { to: to as Address, value: amount }
                        : {
                              to: assetRef.assetId as Address,
                              data: await castCalldata(
                                  'transfer(address,uint256)',
                                  [to, amount.toString()],
                              ),
                          }
                const receipt = await expectEvmConformant({
                    env,
                    intent: {
                        chainId: EVMNET[chain].eip155ChainId,
                        from: from as Address,
                        // Every case sends from an account that never has.
                        nonce: 0,
                        ...call,
                        ...fees,
                    },
                    raw: bytesToHex(signedBytes),
                    hash: txId as Hex,
                })
                expect(
                    receipt.gasUsed * receipt.effectiveGasPrice,
                ).toBeLessThanOrEqual(fees.gas * fees.maxFeePerGas)
            },
            readTokenBalance: (env, address, { assetId }) =>
                readTokenBalance(env, address, assetId),
        },
    }
}
