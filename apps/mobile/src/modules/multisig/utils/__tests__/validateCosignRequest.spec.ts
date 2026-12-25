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

// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    authorityOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type {
    MultisigSignRequest,
    MultisigSignRequestValidation,
} from '@perawallet/wallet-core-multisig'
import { validateCosignRequest } from '../validateCosignRequest'

const mocks = vi.hoisted(() => ({ validateSignRequest: vi.fn() }))

// The chain adapter owns the derive and sender checks; this spec covers what
// it is given and which verdicts refuse.
vi.mock(import('@perawallet/wallet-core-multisig'), async importOriginal => ({
    ...(await importOriginal()),
    multisigAdapterFor: () =>
        ({
            validateSignRequest: mocks.validateSignRequest,
        }) as never,
}))

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const signRequest = {
    id: 'sr-1',
    multisigAccount: { address: 'MULTISIG' },
} as MultisigSignRequest

const local = (address: string): WalletAccount => ({
    id: `local-${address}`,
    name: address,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

describe('validateCosignRequest', () => {
    beforeEach(() => {
        mocks.validateSignRequest.mockReset()
        mocks.validateSignRequest.mockReturnValue({ kind: 'valid' })
        vi.mocked(authorityOf).mockReset()
        vi.mocked(authorityOf).mockReturnValue(null)
    })

    it('authorizes the joint account and the local accounts rekeyed to it', () => {
        vi.mocked(authorityOf).mockImplementation(account =>
            account.chains.algorand?.address === 'REKEYED' ? 'MULTISIG' : null,
        )

        validateCosignRequest(
            signRequest,
            [local('REKEYED'), local('OTHER')],
            SCOPE,
        )

        expect(mocks.validateSignRequest).toHaveBeenCalledWith(
            signRequest,
            new Set(['MULTISIG', 'REKEYED']),
        )
    })

    it.each<MultisigSignRequestValidation>([
        { kind: 'address-mismatch' },
        { kind: 'no-transactions' },
        { kind: 'unauthorized-sender', txIndex: 0 },
    ])('refuses a $kind verdict', verdict => {
        mocks.validateSignRequest.mockReturnValue(verdict)

        expect(() => validateCosignRequest(signRequest, [], SCOPE)).toThrow(
            /Sign request sr-1/,
        )
    })

    it('refuses a verdict it does not know', () => {
        mocks.validateSignRequest.mockReturnValue({ kind: 'not-yet-invented' })

        expect(() => validateCosignRequest(signRequest, [], SCOPE)).toThrow(
            /Sign request sr-1/,
        )
    })
})
