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

import { fromByteArray, toByteArray } from 'base64-js'
import { pqeFetch } from './client'
import type {
    PqeAttestation,
    PqeConnectRequest,
    PqeContext,
    PqeCreationOptions,
    PqeDecision,
    PqeSession,
    PqeSessionContext,
} from './models'
import {
    actionChallenge,
    approvalChallenge,
    bodySha256,
    decisionTimestamp,
} from './statements'

const b64urlToBytes = (value: string): Uint8Array =>
    toByteArray(
        value
            .replace(/-/g, '+')
            .replace(/_/g, '/')
            .padEnd(Math.ceil(value.length / 4) * 4, '='),
    )

type SessionTokenResponse = { token: string; expiresAt: string }

const toSession = ({ token, expiresAt }: SessionTokenResponse): PqeSession => ({
    token,
    expiresAt: Date.parse(expiresAt),
})

export type PqeRegistration<P> = {
    /** Whatever `createPasskey` returned, so the caller can keep the key it made. */
    created: P
    credentialId: string
    principalId: string
    principalName: string
    session: PqeSession
}

/**
 * Has `createPasskey` answer the registration challenge and joins the
 * workspace with that passkey, by invitation or by signing a new workspace up.
 */
export const registerWithWorkspace = async <
    P extends { attestation: PqeAttestation },
>(
    request: PqeConnectRequest,
    {
        credentialName,
        createPasskey,
    }: {
        /** The name the workspace shows for this credential. */
        credentialName: string
        createPasskey: (input: {
            creationOptions: PqeCreationOptions
            origin: string
        }) => Promise<P>
    },
): Promise<PqeRegistration<P>> => {
    const { apiUrl, origin } = request
    const { termsVersion } = await pqeFetch<{ termsVersion: string }>({
        apiUrl,
        path: '/v1/auth/config',
    })
    const challenge = await pqeFetch<{
        challengeId: string
        publicKey: PqeCreationOptions
    }>({
        apiUrl,
        method: 'POST',
        path: '/v1/auth/credentials/challenge',
        body: JSON.stringify(
            request.mode === 'invitation'
                ? { kind: 'passkey', invitationToken: request.invitationToken }
                : {
                      kind: 'passkey',
                      user: {
                          name: request.adminEmail,
                          displayName: request.adminName,
                      },
                  },
        ),
    })
    const created = await createPasskey({
        creationOptions: challenge.publicKey,
        origin,
    })
    const credential = {
        kind: 'passkey',
        name: credentialName,
        attestation: created.attestation,
    }

    type RegistrationResponse = {
        principal?: { id: string; name: string }
        credential?: { id: string }
        session: SessionTokenResponse
    }
    const registration =
        request.mode === 'invitation'
            ? await pqeFetch<RegistrationResponse>({
                  apiUrl,
                  method: 'POST',
                  path: '/v1/auth/register',
                  body: JSON.stringify({
                      invitationToken: request.invitationToken,
                      challengeId: challenge.challengeId,
                      credential,
                      termsVersion,
                  }),
              })
            : await pqeFetch<RegistrationResponse>({
                  apiUrl,
                  method: 'POST',
                  path: '/v1/accounts',
                  body: JSON.stringify({
                      name: request.workspaceName,
                      admin: {
                          name: request.adminName,
                          email: request.adminEmail,
                      },
                      challengeId: challenge.challengeId,
                      credential,
                      termsVersion,
                  }),
              })

    const session = toSession(registration.session)
    // A sign-up answers no principal or credential: read both back with the new session.
    const me = await pqeFetch<{ id: string; name: string }>({
        apiUrl,
        path: '/v1/me',
        token: session.token,
    })
    const credentials = await pqeFetch<{
        items: { id: string; kind: string; status?: string }[]
    }>({
        apiUrl,
        path: `/v1/principals/${me.id}/credentials`,
        token: session.token,
    })
    const credentialId =
        registration.credential?.id ??
        credentials.items.find(item => item.kind === 'passkey')?.id
    if (!credentialId) {
        throw new Error('PQ Enterprise registered no passkey credential')
    }
    return {
        created,
        credentialId,
        principalId: me.id,
        principalName: me.name,
        session,
    }
}

export const signIn = async ({
    apiUrl,
    origin,
    passkey,
}: PqeContext): Promise<PqeSession> => {
    const challenge = await pqeFetch<{
        challengeId: string
        publicKey: { challenge: string }
    }>({
        apiUrl,
        method: 'POST',
        path: '/v1/auth/passkey/challenge',
        body: '{}',
    })
    const assertion = await passkey.assert({
        challenge: b64urlToBytes(challenge.publicKey.challenge),
        origin,
    })
    return toSession(
        await pqeFetch<SessionTokenResponse>({
            apiUrl,
            method: 'POST',
            path: '/v1/auth/passkey',
            body: JSON.stringify({
                challengeId: challenge.challengeId,
                assertion,
            }),
        }),
    )
}

/** Sends a request that changes something, with a single-use `Fractal-Action` token signed by the passkey. */
export const signedRequest = async <T>(
    context: PqeSessionContext,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body = '',
): Promise<T> => {
    const { apiUrl, origin, token } = context
    const challenge = await pqeFetch<{
        challengeId: string
        challenge: string
    }>({
        apiUrl,
        method: 'POST',
        path: '/v1/auth/actions/challenge',
        token,
        body: JSON.stringify({
            method,
            path,
            bodySha256: fromByteArray(bodySha256(body)),
        }),
    })
    const assertion = await context.passkey.assert({
        origin,
        challenge: actionChallenge({
            challenge: challenge.challenge,
            method,
            path,
            body,
            origin,
        }),
    })
    const { actionToken } = await pqeFetch<{ actionToken: string }>({
        apiUrl,
        method: 'POST',
        path: '/v1/auth/actions',
        token,
        body: JSON.stringify({
            challengeId: challenge.challengeId,
            credentialId: context.credentialId,
            assertion,
        }),
    })
    return pqeFetch<T>({
        apiUrl,
        method,
        path,
        token,
        body: body || undefined,
        action: actionToken,
    })
}

/**
 * Approves or denies with the passkey; the custodian has the enclave add the
 * approver key's signature once it has verified this assertion.
 */
export const decideApproval = async (
    context: PqeContext & { token: string },
    approvalId: string,
    value: PqeDecision,
): Promise<void> => {
    const { apiUrl, token } = context
    const approval = await pqeFetch<{ subjectDigest: string }>({
        apiUrl,
        path: `/v1/approvals/${approvalId}`,
        token,
    })
    const keys = await pqeFetch<{
        items: {
            id: string
            custody: string
            status: string
            publicKey: string
            // oxlint-disable-next-line pera/prefer-nullable-alias -- this extension stays free of Pera packages so it can be handed to the PQ Enterprise team
            pairedPasskeyKeyId?: string | null
        }[]
    }>({ apiUrl, path: '/v1/keys?purpose=approver', token })
    // The passkey is itself a key record, and the enclave approver key
    // points at that record, not at the credential.
    const passkeyPublicKey = fromByteArray(context.passkey.publicKey)
    const passkeyKeyId = keys.items.find(
        key => key.publicKey === passkeyPublicKey,
    )?.id
    const approverKey = keys.items.find(
        key =>
            key.custody === 'enclave' &&
            key.status === 'active' &&
            key.pairedPasskeyKeyId === passkeyKeyId,
    )
    if (!passkeyKeyId || !approverKey) {
        throw new Error('This member has no approver key in the workspace')
    }

    const decidedAt = decisionTimestamp(new Date())
    const statement = {
        approvalId,
        subjectDigest: approval.subjectDigest,
        value,
        decidedAt,
    }
    const passkeyAssertion = await context.passkey.assert({
        challenge: approvalChallenge(statement),
        origin: context.origin,
    })
    await pqeFetch({
        apiUrl,
        method: 'POST',
        path: `/v1/approvals/${approvalId}/decisions`,
        token,
        body: JSON.stringify({
            ...statement,
            pqKeyId: approverKey.id,
            passkeyAssertion,
        }),
    })
}
