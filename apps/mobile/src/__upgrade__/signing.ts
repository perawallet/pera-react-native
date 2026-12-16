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

// Signing runs after the state dump, through the app's own hooks, and LocalNet
// (or a P-256 verification for a passkey) judges the result.

import { createElement, type ReactNode } from 'react'
import { renderHook } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import algosdk from 'algosdk'
import {
    createPrivateKey,
    createPublicKey,
    randomBytes,
    sign,
    verify,
} from 'node:crypto'
import { PeraWalletProvider } from '@perawallet/wallet-extension-provider'
import {
    multisigParametersOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { setCustomNetwork } from '@perawallet/wallet-core-chain-algorand/blockchain'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand/descriptor'
import { toUnsignedAlgorandTransactions } from '@perawallet/wallet-core-chain-algorand/signing'
import { assembleSignedMultisigTransactions } from '@perawallet/wallet-core-chain-algorand/multisig'
import {
    CUSTOM_NETWORK_ID,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useListPasskeysForBackup } from '@perawallet/wallet-core-backup'
import { useLocalKeyTransactionSigner } from '@perawallet/wallet-core-signing'
import { toError, type Optional } from '@perawallet/wallet-core-shared'
import { queryClient } from '../providers/QueryProvider'
import type { SignCheck, SignTarget } from './bootContract'

const ALGOD_URL = 'http://localhost:4001'
const INDEXER_URL = 'http://localhost:8980'
const LOCALNET_TOKEN = 'a'.repeat(64)
const CONFIRMATION_TIMEOUT_MS = 20_000

export const replayWrapper = ({ children }: { children: ReactNode }) =>
    createElement(
        PeraWalletProvider,
        null,
        createElement(QueryClientProvider, { client: queryClient }, children),
    )

const algod = (): algosdk.Algodv2 =>
    new algosdk.Algodv2(LOCALNET_TOKEN, ALGOD_URL, undefined)

const localNetScope = async (): Promise<ChainScope> => {
    const params = await algod().getTransactionParams().do()
    setCustomNetwork({
        algodUrl: ALGOD_URL,
        algodToken: LOCALNET_TOKEN,
        indexerUrl: INDEXER_URL,
        indexerToken: '',
        genesisId: params.genesisID,
        genesisHash: Buffer.from(params.genesisHash).toString('base64'),
    })
    return { chainId: ALGORAND_CHAIN_ID, networkId: CUSTOM_NETWORK_ID }
}

const selfPayment = async (sender: string): Promise<algosdk.Transaction> =>
    algosdk.makePaymentTxnWithSuggestedParamsFromObject({
        sender,
        receiver: sender,
        amount: 0,
        // Boots run in parallel over the same accounts; without a note their payments are byte-identical and collide in the pool.
        note: new Uint8Array(randomBytes(16)),
        suggestedParams: await algod().getTransactionParams().do(),
    })

// LocalNet seals a block per transaction and then forgets the transaction from its pool, so a 404 after an accepted submit means it went in.
const waitForPayment = async (id: string): Promise<void> => {
    // upgrade.setup.ts freezes Date, so the deadline needs a clock that still moves.
    const deadline = performance.now() + CONFIRMATION_TIMEOUT_MS
    for (;;) {
        const info = await algod()
            .pendingTransactionInformation(id)
            .do()
            .catch((error: unknown) => {
                if ((error as { status?: number }).status === 404) return null
                throw error
            })
        if (info === null || (info.confirmedRound ?? 0n) > 0n) return
        if (info.poolError !== '') throw new Error(info.poolError)
        if (performance.now() > deadline) {
            throw new Error('the transaction was never confirmed')
        }
        await new Promise(resolve => setTimeout(resolve, 200))
    }
}

const submit = async (bytes: Uint8Array[]): Promise<void> => {
    const { txid } = await algod().sendRawTransaction(bytes).do()
    await waitForPayment(txid)
}

const addressOf = (account: WalletAccount): Optional<string> =>
    (
        account.chains as unknown as Record<
            string,
            Optional<{ address?: string }>
        >
    )[ALGORAND_CHAIN_ID]?.address

type SignTransactions = ReturnType<
    typeof useLocalKeyTransactionSigner
>['signTransactions']

const signWithAccount = async (
    signTransactions: SignTransactions,
    scope: ChainScope,
    account: WalletAccount,
    txn: algosdk.Transaction,
): Promise<Uint8Array> => {
    const [signed] = await signTransactions(
        toUnsignedAlgorandTransactions([txn], scope),
        [0],
        account,
        scope,
    )
    return signed.bytes
}

const signJoint = async (
    signTransactions: SignTransactions,
    scope: ChainScope,
    joint: WalletAccount,
    held: readonly WalletAccount[],
): Promise<Uint8Array> => {
    const jointAddress = addressOf(joint) as string
    const parameters = multisigParametersOf(joint, ALGORAND_CHAIN_ID)
    if (parameters === undefined) {
        throw new Error('the joint account has no multisig parameters')
    }
    const txn = await selfPayment(jointAddress)
    const responses = []
    for (const member of held) {
        const address = addressOf(member)
        if (
            address === undefined ||
            !parameters.addresses.includes(address) ||
            member.custody.kind !== 'local'
        ) {
            continue
        }
        const bytes = await signWithAccount(
            signTransactions,
            scope,
            member,
            txn,
        )
        const sig = algosdk.decodeSignedTransaction(bytes).sig
        if (sig === undefined) continue
        responses.push({
            address,
            response: 'signed' as const,
            signatures: [Buffer.from(sig).toString('base64')],
        })
    }
    const assembled = await assembleSignedMultisigTransactions({
        rawTransactionsBase64: [
            Buffer.from(algosdk.encodeUnsignedTransaction(txn)).toString(
                'base64',
            ),
        ],
        participantAddresses: parameters.addresses,
        version: parameters.version,
        threshold: parameters.threshold,
        responses,
        multisigAddress: jointAddress,
    })
    if (assembled.kind !== 'success') {
        throw new Error(
            `the joint signatures did not assemble: ${assembled.kind}`,
        )
    }
    return assembled.signedTransactionsBytes[0]
}

const CHALLENGE = new TextEncoder().encode('upgrade replay challenge')
const P256_SPKI_POINT_BYTES = 65

const verifyPasskey = (
    privateKey: Uint8Array,
    publicKeySpkiDer: string,
): boolean => {
    const spki = Buffer.from(publicKeySpkiDer, 'base64')
    const point = spki.subarray(spki.length - P256_SPKI_POINT_BYTES)
    const key = createPrivateKey({
        format: 'jwk',
        key: {
            kty: 'EC',
            crv: 'P-256',
            d: Buffer.from(privateKey).toString('base64url'),
            x: point.subarray(1, 33).toString('base64url'),
            y: point.subarray(33).toString('base64url'),
        },
    })
    const signature = sign('sha256', CHALLENGE, key)
    return verify(
        'sha256',
        CHALLENGE,
        createPublicKey({ key: spki, format: 'der', type: 'spki' }),
        signature,
    )
}

const failed = (target: SignTarget, error: unknown): SignCheck => ({
    target,
    outcome: 'failed',
    reason: toError(error).message,
})

const confirmed = (target: SignTarget): SignCheck => ({
    target,
    outcome: 'confirmed',
    reason: null,
})

/** Signs and confirms every target; a failure of one never stops the others. */
export const runSignChecks = async (
    targets: readonly SignTarget[],
    held: readonly WalletAccount[],
): Promise<SignCheck[]> => {
    const results: SignCheck[] = []
    const { result } = renderHook(() => useLocalKeyTransactionSigner(), {
        wrapper: replayWrapper,
    })
    const { result: listPasskeys } = renderHook(
        () => useListPasskeysForBackup(ALGORAND_CHAIN_ID),
        { wrapper: replayWrapper },
    )
    const needsChain = targets.some(target => target.subject === 'account')
    let scope: Optional<ChainScope>
    let scopeError: Optional<Error>
    if (needsChain) {
        try {
            scope = await localNetScope()
        } catch (error) {
            scopeError = toError(error)
        }
    }

    for (const target of targets) {
        try {
            if (target.subject === 'passkey') {
                const passkeys = await listPasskeys.current()
                const passkey = passkeys.find(
                    candidate => candidate.credentialId === target.credentialId,
                )
                if (passkey === undefined) {
                    throw new Error('the passkey is no longer listed')
                }
                if (
                    !verifyPasskey(passkey.privateKey, passkey.publicKeySpkiDer)
                ) {
                    throw new Error('the passkey signature did not verify')
                }
                results.push(confirmed(target))
                continue
            }
            const account = held.find(
                candidate => addressOf(candidate) === target.address,
            )
            if (scopeError !== undefined) throw scopeError
            if (account === undefined || scope === undefined) {
                throw new Error('the account is no longer stored')
            }
            if (target.kind === 'joint') {
                await submit([
                    await signJoint(
                        result.current.signTransactions,
                        scope,
                        account,
                        held,
                    ),
                ])
            } else {
                await submit([
                    await signWithAccount(
                        result.current.signTransactions,
                        scope,
                        account,
                        await selfPayment(target.address),
                    ),
                ])
            }
            results.push(confirmed(target))
        } catch (error) {
            results.push(failed(target, error))
        }
    }
    return results
}
