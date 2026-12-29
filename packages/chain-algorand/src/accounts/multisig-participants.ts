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

import { couldBeCurvePoint, decodeAddress, isValidAddress } from 'algosdk'
import {
    canSignDirectly,
    chainAccountOf,
    isAccountKeyMissing,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    isSameSigningScheme,
    type SigningScheme,
} from '@perawallet/wallet-core-chain-contract'
import type { MultisigParameters } from '@perawallet/wallet-core-multisig'
import type { Optional } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import { ALGORAND_ED25519_SCHEME } from '../signing-schemes'
import { algorandLocalKeyKinds } from './local-key-kinds'
import { algorandMultisigNative } from './multisig-native'
import { algorandAddressOf } from './vocabulary'

/** The multisig parameters an account carries on Algorand; `undefined` when a legacy record lacks them. */
export const algorandMultisigOf = (
    account: WalletAccount,
): Optional<MultisigParameters> =>
    algorandMultisigNative.parametersOf(
        chainAccountOf(account, ALGORAND_CHAIN_ID)?.native,
    )

/**
 * Multisig slots verify Ed25519 subsignatures only, and algosdk's PQ signer
 * rejects multisig signing outright.
 */
export const acceptsAlgorandParticipantScheme = (
    scheme: SigningScheme,
): boolean => isSameSigningScheme(scheme, ALGORAND_ED25519_SCHEME)

/**
 * A slot verifies against the address's own bytes as an Ed25519 key, whatever
 * the account is rekeyed to. A post-quantum address is salted so it is never
 * one, which settles it without the indexer: that only knows accounts that
 * have signed, and reports the last signing key rather than the address's own.
 */
export const acceptsAlgorandParticipantAddress = (address: string): boolean =>
    isValidAddress(address) &&
    couldBeCurvePoint(decodeAddress(address).publicKey)

// Only a local key kind can sign a scheme other than Ed25519; every other
// custody that signs at all (a hardware key) signs Ed25519.
const ownSchemeOf = (account: WalletAccount): SigningScheme => {
    const { custody } = account
    if (custody.kind !== 'local') return ALGORAND_ED25519_SCHEME
    const kind = algorandLocalKeyKinds.find(({ seed }) => seed === custody.seed)
    return kind?.signingScheme ?? ALGORAND_ED25519_SCHEME
}

const heldAt = (
    address: string,
    accounts: readonly WalletAccount[],
): Optional<WalletAccount> =>
    accounts.find(account => algorandAddressOf(account) === address)

/**
 * The held account at `address` when it can contribute its own subsignature.
 * Slots bind to the participant's own pubkey, so rekey indirection is not
 * followed, and its key must sign a scheme
 * {@link acceptsAlgorandParticipantScheme} takes.
 */
export const signableParticipantAt = (
    address: string,
    accounts: readonly WalletAccount[],
): Optional<WalletAccount> => {
    const participant = heldAt(address, accounts)
    return participant &&
        acceptsAlgorandParticipantScheme(ownSchemeOf(participant)) &&
        canSignDirectly(participant) &&
        !isAccountKeyMissing(participant, ALGORAND_CHAIN_ID)
        ? participant
        : undefined
}

/** Multisig signing is propose-based, so one local signable participant is enough. */
export const canSignViaParticipants = (
    participantAddresses: readonly string[],
    accounts: readonly WalletAccount[],
): boolean =>
    participantAddresses.some(
        address => signableParticipantAt(address, accounts) !== undefined,
    )

/** Whether a held account can propose for the multisig; false while its parameters are unknown. */
export const hasLocalCoSigner = (
    multisig: WalletAccount,
    accounts: readonly WalletAccount[],
): boolean => {
    const parameters = algorandMultisigOf(multisig)
    return (
        !!parameters && canSignViaParticipants(parameters.addresses, accounts)
    )
}

/**
 * {@link hasLocalCoSigner}, and the slots whose key isn't known to be lost
 * still reach the threshold. A slot this wallet doesn't hold counts as reachable.
 */
export const canReachThreshold = (
    multisig: WalletAccount,
    accounts: readonly WalletAccount[],
): boolean => {
    const parameters = algorandMultisigOf(multisig)
    if (!parameters || !hasLocalCoSigner(multisig, accounts)) return false
    const reachable = parameters.addresses.filter(address => {
        const held = heldAt(address, accounts)
        return !held || !isAccountKeyMissing(held, ALGORAND_CHAIN_ID)
    })
    return reachable.length >= parameters.threshold
}
