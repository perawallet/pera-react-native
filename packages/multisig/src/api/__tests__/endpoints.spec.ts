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

import { describe, test, expect, vi, beforeEach, type Mock } from 'vitest'
import {
    createMultisigAccount,
    getMultisigAccountDetail,
    proposeSignRequest,
    addSignature,
    getSignRequestDetail,
    deleteImportInbox,
    getSignRequestsWithSignatures,
    markSignRequestsConfirmed,
    checkIsMultisigAddress,
} from '../endpoints'
import { ProposalOutcomeUnknownError } from '../../errors'
import { queryClient, PeraNetworkError } from '@perawallet/wallet-core-shared'

const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

vi.mock(import('@perawallet/wallet-core-shared'), async importOriginal => {
    const actual = await importOriginal()
    return {
        ...actual,
        queryClient: vi.fn(),
    }
})

const validAccountResponse = {
    custom_id: 'msig-1',
    creation_datetime: '2025-01-01T00:00:00Z',
    address: 'MSIG_ADDR',
    version: 1,
    threshold: 2,
    participant_addresses: ['ADDR1', 'ADDR2'],
}

const validSignRequestResponse = {
    id: '1',
    status: 'pending',
    type: 'async',
    creation_datetime: '2025-01-01T00:00:00Z',
    expected_expire_datetime: '2025-01-02T00:00:00Z',
    fail_reason_display: null,
    joint_account: validAccountResponse,
    transaction_lists: [],
}

describe('createMultisigAccount', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validAccountResponse,
        })

        const params = {
            version: 1,
            threshold: 2,
            participant_addresses: ['ADDR1', 'ADDR2'],
            device_id: 'device-1',
        }
        await createMultisigAccount(ALGORAND_TESTNET, params)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            url: '/v1/joint-accounts/accounts/',
            data: params,
        })
    })

    test('returns parsed response', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validAccountResponse,
        })

        const result = await createMultisigAccount(ALGORAND_TESTNET, {
            version: 1,
            threshold: 2,
            participant_addresses: ['ADDR1', 'ADDR2'],
            device_id: 'device-1',
        })
        expect(result.address).toBe('MSIG_ADDR')
    })

    test('throws when response fails schema validation', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: { invalid: 'data' },
        })

        await expect(
            createMultisigAccount(ALGORAND_TESTNET, {
                version: 1,
                threshold: 2,
                participant_addresses: ['ADDR1'],
                device_id: 'device-1',
            }),
        ).rejects.toThrow()
    })
})

describe('getMultisigAccountDetail', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validAccountResponse,
        })

        await getMultisigAccountDetail(ALGORAND_MAINNET, 'MSIG_ADDR')

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_MAINNET,
            method: 'GET',
            url: '/v1/joint-accounts/accounts/MSIG_ADDR/',
        })
    })
})

describe('proposeSignRequest', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validSignRequestResponse,
        })

        const params = {
            joint_account_address: 'MSIG_ADDR',
            proposer_address: 'ADDR1',
            type: 'async',
            raw_transaction_lists: [['tx1']],
            responses: [
                {
                    address: 'ADDR1',
                    response: 'signed' as const,
                    signatures: [['sig1']],
                },
            ],
        }
        await proposeSignRequest(ALGORAND_TESTNET, params)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            url: '/v1/joint-accounts/sign-requests/',
            data: params,
        })
    })

    test('returns parsed sign request response', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validSignRequestResponse,
        })

        const result = await proposeSignRequest(ALGORAND_TESTNET, {
            joint_account_address: 'MSIG_ADDR',
            proposer_address: 'ADDR1',
            type: 'async',
            raw_transaction_lists: [['tx1']],
            responses: [
                {
                    address: 'ADDR1',
                    response: 'signed' as const,
                    signatures: [['sig1']],
                },
            ],
        })
        expect(result.status).toBe('pending')
    })
})

describe('addSignature', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validSignRequestResponse,
        })

        const responses = [
            {
                address: 'ADDR1',
                response: 'signed' as const,
                signatures: [['sig1']],
            },
        ]
        await addSignature(ALGORAND_TESTNET, 'sr-1', responses)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            url: '/v1/joint-accounts/sign-requests/sr-1/responses/',
            deviceSecret: 'ifReadable',
            data: responses,
        })
    })
})

describe('getSignRequestDetail', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('routes through the search endpoint with the device id and sign request id', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: { count: 1, results: [validSignRequestResponse] },
        })

        const result = await getSignRequestDetail(
            ALGORAND_MAINNET,
            'device-7',
            validSignRequestResponse.id,
        )

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_MAINNET,
            method: 'POST',
            url: '/v1/joint-accounts/sign-requests/search/',
            deviceSecret: 'ifReadable',
            data: {
                device_id: 'device-7',
                sign_request_id: validSignRequestResponse.id,
            },
        })
        expect(result.id).toBe(validSignRequestResponse.id)
    })

    test('throws when no result matches the requested sign request id', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: { count: 0, results: [] },
        })

        await expect(
            getSignRequestDetail(ALGORAND_MAINNET, 'device-7', 'sr-missing'),
        ).rejects.toThrow(
            /Sign request not found in search results: sr-missing/,
        )
    })
})

describe('deleteImportInbox', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockResolvedValue({ data: '' })

        await deleteImportInbox(ALGORAND_TESTNET, 'device-1', 'MSIG_ADDR')

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_TESTNET,
            method: 'DELETE',
            url: '/v1/joint-accounts/inbox/device-import/device-1/MSIG_ADDR/',
            deviceSecret: 'ifReadable',
            responseType: 'text',
        })
    })
})

describe('getSignRequestsWithSignatures', () => {
    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockReset().mockResolvedValue({ data: [] })
        const params = {
            device_id: 'device-1',
            proposed_sign_request_ids: ['sr-1'],
        }

        await getSignRequestsWithSignatures(ALGORAND_TESTNET, params)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            url: '/v1/joint-accounts/sign-requests/with-signatures/',
            deviceSecret: 'ifReadable',
            data: params,
        })
    })
})

describe('markSignRequestsConfirmed', () => {
    test('calls queryClient with correct params', async () => {
        ;(queryClient as Mock).mockReset().mockResolvedValue({})
        const params = {
            device_id: 'device-1',
            proposed_sign_request_ids: ['sr-1'],
        }

        await markSignRequestsConfirmed(ALGORAND_TESTNET, params)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            url: '/v1/joint-accounts/sign-requests/mark-confirmed/',
            deviceSecret: 'ifReadable',
            data: params,
        })
    })
})

describe('checkIsMultisigAddress', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('returns true when the detail lookup succeeds', async () => {
        ;(queryClient as Mock).mockResolvedValue({
            data: validAccountResponse,
        })

        await expect(
            checkIsMultisigAddress(ALGORAND_MAINNET, 'MSIG_ADDR'),
        ).resolves.toBe(true)
    })

    // A plain (non-multisig) address is the common case and the backend answers
    // it with 404, so this must stay swallowed. Uses a real PeraNetworkError —
    // the shape the request layer actually throws — rather than stubbing the
    // status extraction, which is what let a rethrow ship unnoticed.
    test('returns false when the detail lookup 404s', async () => {
        ;(queryClient as Mock).mockRejectedValue(
            new PeraNetworkError('client', { status: 404 }),
        )

        await expect(
            checkIsMultisigAddress(ALGORAND_MAINNET, 'UNKNOWN'),
        ).resolves.toBe(false)
    })

    test('rethrows non-404 errors', async () => {
        const boom = new PeraNetworkError('server', { status: 500 })
        ;(queryClient as Mock).mockRejectedValue(boom)

        await expect(
            checkIsMultisigAddress(ALGORAND_MAINNET, 'ADDR'),
        ).rejects.toBe(boom)
    })
})

describe('proposeSignRequest when the reply is lost', () => {
    const PARAMS = {
        joint_account_address: 'MSIG_ADDR',
        proposer_address: 'ADDR1',
        type: 'async',
        raw_transaction_lists: [['cmF3']],
        responses: [],
    }
    const storedWith = (id: string, rawTransaction: string) => ({
        ...validSignRequestResponse,
        id,
        transaction_lists: [
            {
                id: 'list-1',
                raw_transactions: [rawTransaction],
                first_valid_block: 1,
                last_valid_block: 2,
                expected_expire_datetime: '2025-01-02T00:00:00Z',
                responses: [],
            },
        ],
    })
    const TIMEOUT = new PeraNetworkError('timeout')
    const mockQuery = queryClient as Mock

    beforeEach(() => {
        mockQuery.mockReset()
    })

    // The search endpoint refuses a call that does not name a request.
    const loseReplyWithInbox = (error: Error, inbox: unknown[]) =>
        mockQuery.mockImplementation(async ({ url }: { url: string }) => {
            if (url === '/v1/joint-accounts/sign-requests/') throw error
            if (url === '/v1/inbox/device-1/') {
                return {
                    data: {
                        joint_account_import_requests: [],
                        joint_account_sign_requests: inbox,
                        asa_inboxes: [],
                    },
                }
            }
            throw new PeraNetworkError('client', { status: 400 })
        })

    test('adopts the request the backend stored', async () => {
        loseReplyWithInbox(TIMEOUT, [
            storedWith('other', 'b3RoZXI='),
            storedWith('stored', 'cmF3'),
        ])

        const result = await proposeSignRequest(
            ALGORAND_TESTNET,
            PARAMS,
            'device-1',
        )

        expect(result.id).toBe('stored')
        expect(mockQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({
                scope: ALGORAND_TESTNET,
                data: { addresses: ['MSIG_ADDR'] },
                deviceSecret: 'ifReadable',
            }),
        )
    })

    test('does not adopt an earlier attempt that has already ended', async () => {
        loseReplyWithInbox(TIMEOUT, [
            { ...storedWith('earlier', 'cmF3'), status: 'failed' },
        ])

        await expect(
            proposeSignRequest(ALGORAND_TESTNET, PARAMS, 'device-1'),
        ).rejects.toBeInstanceOf(ProposalOutcomeUnknownError)
    })

    test.each([
        ['a timeout', TIMEOUT],
        ['a dropped connection', new PeraNetworkError('offline')],
        ['a gateway error', new PeraNetworkError('server', { status: 504 })],
    ])(
        'reports an unknown outcome after %s with no stored match',
        async (_case, error) => {
            loseReplyWithInbox(error, [])

            await expect(
                proposeSignRequest(ALGORAND_TESTNET, PARAMS, 'device-1'),
            ).rejects.toBeInstanceOf(ProposalOutcomeUnknownError)
        },
    )

    test('reports an unknown outcome when the lookup fails too', async () => {
        mockQuery.mockRejectedValue(TIMEOUT)

        await expect(
            proposeSignRequest(ALGORAND_TESTNET, PARAMS, 'device-1'),
        ).rejects.toBeInstanceOf(ProposalOutcomeUnknownError)
    })

    test('reports an unknown outcome when the backend accepted it with a reply that cannot be read', async () => {
        mockQuery.mockResolvedValue({ data: { invalid: 'data' } })

        await expect(
            proposeSignRequest(ALGORAND_TESTNET, PARAMS),
        ).rejects.toBeInstanceOf(ProposalOutcomeUnknownError)
    })

    test('keeps a refusal as it is, without looking anything up', async () => {
        const refusal = new PeraNetworkError('client', { status: 400 })
        mockQuery.mockRejectedValue(refusal)

        await expect(
            proposeSignRequest(ALGORAND_TESTNET, PARAMS, 'device-1'),
        ).rejects.toBe(refusal)
        expect(mockQuery).toHaveBeenCalledTimes(1)
    })
})
