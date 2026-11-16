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
    useAccountChainStateStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type {
    MultisigSignRequest,
    SignerResponse,
} from '@perawallet/wallet-core-multisig'
import {
    registerAlgorandAccountsAdapter,
    registerAlgorandMultisigAdapter,
} from '@test-utils/algorandAccountsAdapter'
import { ETHEREUM_CHAIN_ID } from '@test-utils/chain-fixtures'

vi.mock(import('@perawallet/wallet-core-accounts'), async importOriginal => ({
    ...(await importOriginal()),
}))

import { localCosignersOf } from '../localCosignersOf'

const algo25 = (address: string): WalletAccount => ({
    id: `algo25-${address}`,
    name: address,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const ledger = (address: string): WalletAccount => ({
    id: `ledger-${address}`,
    name: address,
    custody: {
        kind: 'hardware',
        device: {
            manufacturer: 'ledger',
            deviceId: 'dev-1',
            deviceName: 'Ledger Nano X',
            transportType: 'ble',
        },
        accountIndex: 0,
    },
    chains: { algorand: { address } },
})

const signRequestOf = (
    participantAddresses: string[],
    responses: SignerResponse[] = [],
): MultisigSignRequest => ({
    id: 'sr-1',
    status: 'pending',
    type: 'async',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    expectedExpireDatetime: new Date('2026-01-01T01:00:00Z'),
    failReasonDisplay: null,
    proposerAddress: null,
    multisigAccount: {
        customId: 'm-1',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        address: 'MULTISIG',
        version: 1,
        threshold: 2,
        participantAddresses,
    },
    transactionLists: [
        {
            id: 'tl-1',
            rawTransactions: ['raw-tx-1'],
            firstValidBlock: 1,
            lastValidBlock: 1000,
            expectedExpireDatetime: new Date('2026-01-01T01:00:00Z'),
            responses,
        },
    ],
})

describe('localCosignersOf', () => {
    beforeEach(() => {
        useAccountChainStateStore.getState().resetState()
        registerAlgorandAccountsAdapter()
        registerAlgorandMultisigAdapter()
    })

    it('splits the unsigned local participants on the chain of a held participant', () => {
        const a = algo25('A')

        const result = localCosignersOf(
            signRequestOf(['A', 'L', 'X']),
            [a, ledger('L')],
            ETHEREUM_CHAIN_ID,
        )

        expect(result).toEqual({
            chainId: 'algorand',
            localKey: [a],
            hasHardware: true,
        })
    })

    it('leaves out a participant that already responded', () => {
        const result = localCosignersOf(
            signRequestOf(['A', 'B'], [{ address: 'A', response: 'signed' }]),
            [algo25('A')],
            'algorand',
        )

        expect(result).toEqual({
            chainId: 'algorand',
            localKey: [],
            hasHardware: false,
        })
    })

    it('falls back to the given chain when no held account names one', () => {
        const result = localCosignersOf(
            signRequestOf(['A', 'B']),
            [],
            ETHEREUM_CHAIN_ID,
        )

        expect(result.chainId).toBe(ETHEREUM_CHAIN_ID)
        expect(result.localKey).toEqual([])
    })
})
