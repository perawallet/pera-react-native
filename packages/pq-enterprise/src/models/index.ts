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

import type { Decimal } from 'decimal.js'
import type { Nullable } from '@perawallet/wallet-core-shared'

/** The WebAuthn assertion fields the PQ Enterprise contract carries: the id in base64url, the bytes in standard base64. */
export type PqeAssertion = {
    credentialId: string
    authenticatorData: string
    clientDataJSON: string
    signature: string
    userHandle: Nullable<string>
}

/** Pera's passkey for one workspace, as kept at rest. */
export type PqeStoredPasskey = {
    /** The RP's `user.id`, base64url, returned as `userHandle` on every assertion. */
    userHandle: string
    /** Uncompressed P-256 point without the `0x04` prefix, base64url. */
    publicKeyXY: string
    /** PKCS#8 private key sealed under the keystore master key (`sealData`). */
    sealedPrivateKey: string
}

export interface PqeConnection {
    /** The custodian API, e.g. `http://localhost:8080`. */
    apiUrl: string
    /** The console origin the workspace's passkeys are bound to; signed into every clientDataJSON. */
    origin: string
    /** The server's id of Pera's credential (`Credential.id`), named on action tokens. */
    credentialId: string
    principalId: string
    principalName: string
    passkey: PqeStoredPasskey
}

export type PqeSession = {
    token: string
    /** Epoch ms. */
    expiresAt: number
}

export interface PqeWallet {
    id: string
    vaultId: string
    name?: string
    network: string
    address: string
    mode: string
    status: string
}

export interface PqeBalance {
    /** `<network>:native` or `<network>:asa:<id>`. */
    asset: string
    /** Base units. */
    amount: Decimal
    decimals: number
}

export interface PqeTransaction {
    id: string
    status: string
    subStatus?: string
    walletId: string
    destinationAddress?: string
    asset?: string
    /** Base units. */
    amount?: Decimal
    approvalId?: string
    txHash?: string
    createdAt: string
}

export interface PqeApproval {
    id: string
    status: string
    subjectId: string
    subjectType: string
    /** Standard padded base64 of SHA-256 over the subject's canonical bytes, as the API carries it. */
    subjectDigest: string
    expiresAt: string
}

export type PqeDecision = 'approve' | 'deny'

export type PqeConnectRequest =
    | {
          mode: 'invitation'
          apiUrl: string
          origin: string
          invitationToken: string
      }
    | {
          mode: 'create'
          apiUrl: string
          origin: string
          workspaceName: string
          adminName: string
          adminEmail: string
      }
