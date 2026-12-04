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

export type {
    PqeApproval,
    PqeAssertion,
    PqeBalance,
    PqeConnectRequest,
    PqeDecision,
    PqeSession,
    PqeTransaction,
    PqeTransferRequest,
    PqeWallet,
} from '@perawallet/wallet-extension-pq-enterprise'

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
