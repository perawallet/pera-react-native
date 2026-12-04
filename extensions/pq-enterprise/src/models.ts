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

/** The WebAuthn assertion fields the PQ Enterprise contract carries: the id in base64url, the bytes in standard base64. */
export type PqeAssertion = {
    credentialId: string
    authenticatorData: string
    clientDataJSON: string
    signature: string
    // oxlint-disable-next-line pera/prefer-nullable-alias -- this extension stays free of Pera packages so it can be handed to the PQ Enterprise team
    userHandle: string | null
}

/** A registration's attestation; the bytes in standard base64. */
export type PqeAttestation = {
    credentialId: string
    attestationObject: string
    clientDataJSON: string
    transports: string[]
}

/** The registration challenge's `publicKey`: WebAuthn creation options with binary fields in base64url. */
export type PqeCreationOptions = {
    rp: PublicKeyCredentialRpEntity
    user: { id: string; name: string; displayName: string }
    challenge: string
    pubKeyCredParams: PublicKeyCredentialParameters[]
    timeout?: number
    excludeCredentials?: {
        type: 'public-key'
        id: string
        transports?: AuthenticatorTransport[]
    }[]
    authenticatorSelection?: AuthenticatorSelectionCriteria
    attestation?: AttestationConveyancePreference
    extensions?: AuthenticationExtensionsClientInputs
}

/**
 * The member's passkey, however the host keeps it. The caller must have
 * verified the user before `assert` runs: the custodian trusts the UV flag.
 */
export type PqePasskey = {
    /** As the custodian stores the key record: the SEC1 uncompressed point (`0x04‖X‖Y`) for ES256. */
    publicKey: Uint8Array
    assert: (input: {
        challenge: Uint8Array
        origin: string
    }) => Promise<PqeAssertion>
}

export type PqeContext = {
    /** The custodian API, e.g. `http://localhost:8080`. */
    apiUrl: string
    /** The console origin the workspace's passkeys are bound to; signed into every clientDataJSON. */
    origin: string
    passkey: PqePasskey
}

export type PqeSessionContext = PqeContext & {
    token: string
    /** The server's id of the member's credential (`Credential.id`), named on action tokens. */
    credentialId: string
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

export type PqeTransferRequest = {
    walletId: string
    destination: string
    asset: string
    /** Base units. */
    amount: Decimal
}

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

export type PqeMe = {
    id: string
    name: string
    roles: { role: string }[]
}

export const PQE_ROLES = [
    'admin',
    'approver',
    'initiator',
    'viewer',
    'auditor',
] as const

export type PqeRole = (typeof PQE_ROLES)[number]

export type PqeInviteRequest = {
    name: string
    email: string
    roles: { role: PqeRole }[]
}

export type PqeInvitation = {
    userId: string
    /** The console's register link, which Pera's join screen also takes. */
    link: string
    expiresAt: string
}

export type PqeNetwork = {
    id: string
    /** Every mode the network knows, preview ones included; `walletModes` leaves those out. */
    modes: { mode: string }[]
}
