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

import type { AssetRef } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'

// Throughout: `W` is the chain's open wallet, `A` its account and `U` its
// unsigned transaction. Amounts are base units.

export type AddressedAccount = { address: string }

/** A published known answer. */
export type AddressVector<W> = {
    name: string
    address: string
    deriveAddress: (wallet: W) => Promise<string>
}

/** A kind of key the wallet can hold. */
export type KeyKindFixture<W, A extends AddressedAccount, U> = {
    name: string
    /** Always makes a new key. Kinds without an index ignore `keyIndex`. */
    createAccount: (wallet: W, keyIndex: number) => Promise<A>
    independentAddressOf: (account: A, keyIndex: number) => Promise<string>
    vectors: readonly AddressVector<W>[]
    /** `null` when nothing outside the app can sign for this kind. */
    signIndependently: Nullable<
        (account: A, unsigned: U) => Promise<Uint8Array>
    >
}

/** What a transfer is supposed to be. */
export type TransferDeclaration = {
    from: string
    to: string
    assetRef: AssetRef
    amount: bigint
}

export type NativeAmount = { name: string; amount: bigint }

export type TokenFixture<W, A> = {
    name: string
    amount: bigint
    /**
     * Creates a token, gives `holder` at least `amount`, and leaves
     * `recipient` able to receive it. `holder` is already funded.
     */
    issue: (
        wallet: W,
        holder: A,
        recipient: A,
        amount: bigint,
    ) => Promise<AssetRef>
}

export type SentTransfer<A, U> = {
    sender: A
    declared: TransferDeclaration
    unsigned: U
    signedBytes: Uint8Array
    txId: string
    /** Read right before broadcasting, after any token setup. */
    senderBalanceBefore: bigint
}

export type TransferFixtures<W, A, U> = {
    funding: bigint
    nativeAmounts: readonly NativeAmount[]
    tokens: readonly TokenFixture<W, A>[]
    buildTransfer: (
        wallet: W,
        sender: A,
        declared: TransferDeclaration,
    ) => Promise<U>
    sign: (wallet: W, signer: A, unsigned: U) => Promise<Uint8Array>
    /** Returns the transaction id. */
    submitAndConfirm: (wallet: W, signedBytes: Uint8Array) => Promise<string>
    /**
     * Must check the submitted bytes, the node's own copy, and that the
     * sender's native balance moved by exactly what the transfer and its fee
     * account for.
     */
    expectConfirmedAsDeclared: (
        wallet: W,
        sent: SentTransfer<A, U>,
    ) => Promise<void>
    readTokenBalance: (
        wallet: W,
        address: string,
        assetRef: AssetRef,
    ) => Promise<bigint>
}

export type ConformanceFixtures<W, A extends AddressedAccount, U> = {
    name: string
    nativeAsset: AssetRef
    openWallet: () => Promise<W>
    keyKinds: readonly KeyKindFixture<W, A, U>[]
    creditedAmount: bigint
    fund: (wallet: W, address: string, amount: bigint) => Promise<void>
    /**
     * Through the app's own read, and 0n for an address the node never saw.
     */
    readNativeBalance: (wallet: W, address: string) => Promise<bigint>
    /** `null` when the chain can't send yet. */
    transfers: Nullable<TransferFixtures<W, A, U>>
}
