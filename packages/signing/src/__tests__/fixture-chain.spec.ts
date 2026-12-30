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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    accountsChainAdapters,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    i18nKey,
    transactionPlanners,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    fixturePlanner,
} from '@perawallet/wallet-core-chain-contract/testing'
import { fixtureAccountsAdapter } from '@perawallet/wallet-core-chain-fixture/accounts'
import { fixtureCapabilityDefaults } from '@perawallet/wallet-core-chain-fixture/capability-defaults'
import {
    FIXTURE_CHAIN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureDescriptor } from '@perawallet/wallet-core-chain-fixture/descriptor'
import {
    fixtureLocalKeySignerAdapter,
    fixturePlannerAdapter,
} from '@perawallet/wallet-core-chain-fixture/signing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    localKeySignerAdapterFor,
    localKeySignerChainAdapters,
    plannerAdapterForScope,
    plannerChainAdapters,
} from '../chain-adapter'
import { SIGNING_KEY_DOMAIN } from '../constants'
import { signPlannedGroups } from '../machine/actors/signers/signPlannedGroups'
import type { AnalyzedSignableGroup } from '../pipeline/types'

const scope = fixtureScope('testnet')
const ADDRESS = `fx${'a'.repeat(40)}`

const account: WalletAccount = {
    id: 'fixture',
    name: 'Fixture',
    custody: { kind: 'local', seed: null },
    chains: {
        [FIXTURE_CHAIN_ID]: { address: ADDRESS, keyPairId: 'fixture-key' },
    },
}

const transaction: UnsignedTransaction = {
    scope,
    payload: { signer: ADDRESS, body: 'to:someone' },
    summary: {
        kind: 'transfer',
        title: { key: i18nKey('fixture.transfer') },
        direction: 'out',
        icon: 'send',
    },
    chainData: { family: 'fixture' },
}

describe('signing for a chain of another family', () => {
    // After the setup file's own registrations, which replace the planners.
    beforeEach(() => {
        getProvider().chains.register(
            fixtureDescriptor,
            fixtureCapabilityDefaults,
        )
        addressCodecs.register(fixtureCodec)
        transactionPlanners.register(fixturePlanner)
        accountsChainAdapters.register(fixtureAccountsAdapter)
        plannerChainAdapters.register(fixturePlannerAdapter)
        localKeySignerChainAdapters.register(fixtureLocalKeySignerAdapter)
    })

    it("signs a planned transaction with the account's key", async () => {
        const sign = vi.fn(async () => new Uint8Array([0xab, 0xcd]))
        const group = {
            data: {
                type: 'transactions',
                transactions: [transaction],
                chainData: {},
            },
            source: { type: 'local' },
            signerAddress: ADDRESS,
            originalIndices: [0],
            analysis: { signableAddresses: [ADDRESS] },
        } as unknown as AnalyzedSignableGroup

        const [result] = await signPlannedGroups({
            groups: [group],
            allAccounts: [account],
            scope,
            keyStore: { sign },
        })

        const [{ payload }] = fixturePlanner.plan(transaction)
        expect(sign).toHaveBeenCalledWith(
            'fixture-key',
            payload,
            SIGNING_KEY_DOMAIN,
        )
        expect(result.signedData).toMatchObject({
            type: 'signed-transactions',
            signed: [{ scope, id: 'abcd' }],
        })
    })

    it("resolves the chain's planner and local-key signer by scope", () => {
        expect(plannerAdapterForScope(scope)).toBe(fixturePlannerAdapter)
        expect(localKeySignerAdapterFor(scope)).toBe(
            fixtureLocalKeySignerAdapter,
        )
    })
})
