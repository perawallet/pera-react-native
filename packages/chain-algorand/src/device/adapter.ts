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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { DeviceChainAdapter } from '@perawallet/wallet-core-device'
import { KeyManagementError } from '@perawallet/wallet-core-kms'
import { encodeToBase64 } from '@perawallet/wallet-core-shared'
import { accountType, type AccountType } from '../accounts/vocabulary'
import { algorandDuplicateRank } from '../accounts/local-key-kinds'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import {
    algorandLedgerProofPayload,
    isAlgorandLedgerProofUsable,
} from '../ledger/deviceProof'

/**
 * Account types as the devices API spells them on the wire. A separate
 * declaration from `AccountTypes`, whose literals it mostly shares: this is a
 * backend contract, and `satisfies` makes an internal rename break the build
 * here instead of silently registering an `account_type` the backend doesn't
 * recognise — which, for a quantum account, means the backend prices its swap
 * quotes at the Ed25519 minimum fee and the swap fails on chain.
 */
export const ALGORAND_DEVICE_ACCOUNT_TYPES = {
    standalone: 'algo25',
    hdWallet: 'hdWallet',
    hardware: 'hardware',
    multisig: 'multisig',
    watch: 'watch',
    quantum: 'quantum',
} as const satisfies Record<AccountType, string>

export type AlgorandDeviceAccountType =
    (typeof ALGORAND_DEVICE_ACCOUNT_TYPES)[AccountType]

export const algorandDeviceAccountType = (
    account: WalletAccount,
): AlgorandDeviceAccountType =>
    ALGORAND_DEVICE_ACCOUNT_TYPES[accountType(account)]

const ED25519_SIGNATURE_LENGTH = 64

// The API refuses every proof of a request when one signature is too long.
const encodeProofSignature = (signature: Uint8Array): string => {
    if (signature.length !== ED25519_SIGNATURE_LENGTH) {
        throw new KeyManagementError(
            `A device proof signature has ${signature.length} bytes`,
        )
    }
    return encodeToBase64(signature)
}

// The rank the accounts store dedupes by, so registration can never report
// the kind of the duplicate the store dropped.
export const algorandDeviceAdapter: DeviceChainAdapter = {
    chainId: ALGORAND_CHAIN_ID,
    accountTypeOf: (account: WalletAccount) =>
        algorandDeviceAccountType(account),
    rankOf: (account: WalletAccount) => algorandDuplicateRank(account),
    isOnV3DevicesApi: true,
    // `muted_chains` refuses `algorand:` ids, so a mute rides each item's flag.
    muteChannel: 'accountItems',
    proof: {
        chain: 'algorand',
        namesDeployment: true,
        addressOf: address => address,
        payloadOf: message => message,
        encodeSignature: encodeProofSignature,
        hardware: {
            payloadOf: algorandLedgerProofPayload,
            encodeSignature: encodeProofSignature,
            isUsable: isAlgorandLedgerProofUsable,
        },
    },
}
