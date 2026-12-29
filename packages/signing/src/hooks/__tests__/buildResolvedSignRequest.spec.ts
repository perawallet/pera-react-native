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

import { afterEach, describe, it, expect, vi } from 'vitest'
import { TEST_SIGNING_SCHEMES } from '@perawallet/wallet-core-chain-contract/testing'
import { buildResolvedSignRequest } from '../buildResolvedSignRequest'
import { registerFakeMessageSignerAdapter } from '../../__tests__/fakeMessageSignerAdapter'
import { registerFakePlannerAdapter } from '../../__tests__/fakePlannerAdapter'
import {
    SECOND_CHAIN_SCOPE,
    makeUnsignedTransaction,
} from '../../__tests__/transactions'
import { plannerChainAdapters } from '../../chain-adapter'
import type { SigningMachineContext } from '../../machine/context'
import type {
    AuthDataSignRequest,
    MessageSignRequest,
    TransactionSignRequest,
} from '../../models'
import {
    TEST_CHAIN_ID,
    algo25Account,
    ledgerAccount,
    multisigAccount,
} from '../../__tests__/accounts'

const ACCOUNT_BUILDERS = {
    algo25: algo25Account,
    hardware: ledgerAccount,
    multisig: multisigAccount,
}

const makeAccount = (
    address: string,
    type: keyof typeof ACCOUNT_BUILDERS = 'algo25',
) => ACCOUNT_BUILDERS[type](address)

const deps = { scope: { chainId: TEST_CHAIN_ID, networkId: 'mainnet' } }

describe('buildResolvedSignRequest', () => {
    afterEach(() => plannerChainAdapters.reset())

    it('returns null when context has no signerAddress (failed pre-resolution)', () => {
        const context = {
            signerAddress: null,
            request: {
                type: 'transactions',
                sourceType: 'local',
            } as TransactionSignRequest,
            allAccounts: [],
            groupSigners: null,
        } as unknown as SigningMachineContext

        const result = buildResolvedSignRequest(context)

        expect(result).toBeNull()
    })

    it('resolves a local signer for an algo25 account on a local tx', () => {
        const account = makeAccount('A123', 'algo25')
        const context = {
            signerAddress: 'A123',
            allAccounts: [account],
            groupSigners: new Map([
                [
                    'A123',
                    { custody: 'local', scheme: TEST_SIGNING_SCHEMES.ed25519 },
                ],
            ]),
            request: {
                id: 'r1',
                type: 'transactions',
                chainId: 'algorand',
                sourceType: 'local',
                transport: 'network',
                txs: [{}],
            } as TransactionSignRequest,
            signableGroups: [
                { signerAddress: 'A123', data: { type: 'transactions' } },
            ],
            deps,
        } as unknown as SigningMachineContext

        const result = buildResolvedSignRequest(context)

        expect(result).not.toBeNull()
        expect(result!.signerType).toBe('local')
        expect(result!.signerAccount).toBe(account)
        expect(result!.source).toEqual({ kind: 'local', isInteractive: false })
        expect(result!.transport).toEqual({ kind: 'network' })
        expect(result!.kind).toEqual({
            type: 'transactions',
            isMultisigCosign: false,
            cosignSignerAddress: null,
            hasMultiple: false,
        })
    })

    it('identifies multisig-cosign with cosignSignerAddress from signerOverrides', () => {
        registerFakePlannerAdapter({ chainId: SECOND_CHAIN_SCOPE.chainId })
        const account = makeAccount('A123', 'multisig')
        const context = {
            signerAddress: 'A123',
            allAccounts: [account],
            groupSigners: new Map([
                [
                    'A123',
                    {
                        custody: 'multisig',
                        scheme: TEST_SIGNING_SCHEMES.ed25519,
                    },
                ],
            ]),
            request: {
                id: 'r1',
                type: 'transactions',
                sourceType: 'multisig-cosign',
                transport: 'callback',
                signRequestId: 'sr1',
                txs: [
                    makeUnsignedTransaction('PARTICIPANT_ADDR'),
                    makeUnsignedTransaction('PARTICIPANT_ADDR'),
                ],
                chainData: {
                    algorand: {
                        signerOverrides: new Map([[0, 'PARTICIPANT_ADDR']]),
                    },
                },
            } as TransactionSignRequest,
            signableGroups: [
                { signerAddress: 'A123', data: { type: 'transactions' } },
            ],
            deps,
        } as unknown as SigningMachineContext

        const result = buildResolvedSignRequest(context)

        expect(result!.kind).toEqual({
            type: 'transactions',
            isMultisigCosign: true,
            cosignSignerAddress: 'PARTICIPANT_ADDR',
            hasMultiple: true,
        })
        expect(result!.source).toEqual({
            kind: 'multisig-cosign',
            isInteractive: true,
        })
    })

    it('parses auth-data payload once and exposes it on kind', () => {
        const account = makeAccount('A123', 'algo25')
        const authDataRequest = {
            id: 'r1',
            type: 'auth-data',
            chainId: 'algorand',
            sourceType: 'card',
            transport: 'callback',
            authData: { data: 'SGVsbG8=', signer: 'A123' },
            metadata: { scope: 1, encoding: 'base64' },
        } as unknown as AuthDataSignRequest

        const context = {
            signerAddress: 'A123',
            allAccounts: [account],
            groupSigners: new Map([
                [
                    'A123',
                    { custody: 'local', scheme: TEST_SIGNING_SCHEMES.ed25519 },
                ],
            ]),
            request: authDataRequest,
            signableGroups: [
                { signerAddress: 'A123', data: { type: 'transactions' } },
            ],
            deps,
        } as unknown as SigningMachineContext

        const result = buildResolvedSignRequest(context)

        expect(result!.kind.type).toBe('auth-data')
        if (result!.kind.type === 'auth-data') {
            expect(result!.kind.parsed).toBeDefined()
        }
    })

    it('shows an auth-data request on a chain that signs no auth data as unparseable', () => {
        registerFakeMessageSignerAdapter({ authData: null })
        const authDataRequest = {
            id: 'r1',
            type: 'auth-data',
            chainId: 'algorand',
            sourceType: 'card',
            transport: 'callback',
            authData: { data: 'SGVsbG8=', signer: 'A123' },
            metadata: { scope: 1, encoding: 'base64' },
        } as unknown as AuthDataSignRequest
        const context = {
            signerAddress: 'A123',
            allAccounts: [makeAccount('A123', 'algo25')],
            groupSigners: new Map([
                [
                    'A123',
                    { custody: 'local', scheme: TEST_SIGNING_SCHEMES.ed25519 },
                ],
            ]),
            request: authDataRequest,
            signableGroups: [
                { signerAddress: 'A123', data: { type: 'transactions' } },
            ],
            deps,
        } as unknown as SigningMachineContext

        const result = buildResolvedSignRequest(context)

        expect(result?.kind).toEqual({
            type: 'auth-data',
            parsed: {
                type: 'error',
                message: 'chain algorand has no auth-data signer',
            },
        })
    })

    it("exposes the chain's own description of a message request on kind", () => {
        const summary = {
            kind: 'text' as const,
            title: { key: 'signing.arbitrary_data_view.body' },
            preview: 'hello',
        }
        const adapter = registerFakeMessageSignerAdapter({
            describe: vi.fn(() => summary),
        })
        const message = {
            scope: { chainId: TEST_CHAIN_ID, networkId: 'mainnet' },
            method: 'plain',
            signer: 'A123',
            payload: {},
        }
        const request = {
            id: 'r1',
            type: 'message',
            sourceType: 'walletconnect',
            transport: 'callback',
            message,
        } as unknown as MessageSignRequest
        const context = {
            signerAddress: 'A123',
            allAccounts: [makeAccount('A123', 'algo25')],
            groupSigners: new Map([
                [
                    'A123',
                    { custody: 'local', scheme: TEST_SIGNING_SCHEMES.ed25519 },
                ],
            ]),
            request,
            signableGroups: [
                { signerAddress: 'A123', data: { type: 'transactions' } },
            ],
            deps,
        } as unknown as SigningMachineContext

        const result = buildResolvedSignRequest(context)

        expect(result?.kind).toEqual({ type: 'message', summary })
        expect(adapter.describe).toHaveBeenCalledWith(message)
    })
})
