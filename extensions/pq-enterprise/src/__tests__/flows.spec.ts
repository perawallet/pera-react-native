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

import { fromByteArray } from 'base64-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideApproval } from '../flows'
import type { PqePasskey } from '../models'

const publicKey = Uint8Array.of(0x04, ...new Uint8Array(64).fill(7))

const passkey: PqePasskey = {
    publicKey,
    assert: vi.fn(async () => ({
        credentialId: 'cred',
        authenticatorData: 'ad',
        clientDataJSON: 'cd',
        signature: 'sig',
        userHandle: null,
    })),
}

const keys = [
    {
        id: 'key_other',
        custody: 'passkey',
        status: 'active',
        publicKey: 'AAAA',
    },
    {
        id: 'key_passkey',
        custody: 'passkey',
        status: 'active',
        publicKey: fromByteArray(publicKey),
    },
    {
        id: 'key_enclave_other',
        custody: 'enclave',
        status: 'active',
        publicKey: 'BBBB',
        pairedPasskeyKeyId: 'key_other',
    },
    {
        id: 'key_enclave',
        custody: 'enclave',
        status: 'active',
        publicKey: 'CCCC',
        pairedPasskeyKeyId: 'key_passkey',
    },
]

const stubCustodian = (items: typeof keys) => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
        if (url.endsWith('/v1/approvals/apr_1')) {
            return new Response(JSON.stringify({ subjectDigest: 'digest' }))
        }
        if (url.includes('/v1/keys')) {
            return new Response(JSON.stringify({ items }))
        }
        return new Response('')
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('decideApproval', () => {
    it('names the enclave key paired with this passkey', async () => {
        const fetchMock = stubCustodian(keys)

        await decideApproval(
            {
                apiUrl: 'http://pqe',
                origin: 'http://console',
                passkey,
                token: 't',
            },
            'apr_1',
            'approve',
        )

        const [url, init] = fetchMock.mock.calls[2]
        expect(url).toBe('http://pqe/v1/approvals/apr_1/decisions')
        expect(JSON.parse(init?.body as string)).toMatchObject({
            approvalId: 'apr_1',
            subjectDigest: 'digest',
            value: 'approve',
            pqKeyId: 'key_enclave',
            passkeyAssertion: { signature: 'sig' },
        })
    })

    it('refuses when no approver key is paired with this passkey', async () => {
        stubCustodian(keys.filter(key => key.id !== 'key_enclave'))

        await expect(
            decideApproval(
                {
                    apiUrl: 'http://pqe',
                    origin: 'http://console',
                    passkey,
                    token: 't',
                },
                'apr_1',
                'deny',
            ),
        ).rejects.toThrow('no approver key')
    })
})
