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

import { Decimal } from 'decimal.js'
import {
    CHAIN_CAPABILITIES,
    i18nKey,
    type ChainCapabilities,
    type NetworkId,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    addressCodecContractTests,
    descriptorContractTests,
    fixtureCodec,
    fixtureDerivation,
    fixturePlanner,
    fixtureReviewer,
    keyDerivationContractTests,
    readFixtureSigned,
    TEST_SIGNING_SCHEMES,
    transactionPlannerContractTests,
    transactionReviewerContractTests,
    type FixturePayload,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID, fixtureScope } from '../chain'
import { fixtureCapabilityDefaults } from '../capability-defaults'
import { fixtureDescriptor } from '../descriptor'

const SIGNER = `fx${'ab'.repeat(20)}`
const STRANGER = `fx${'cd'.repeat(20)}`
const COSIGNERS = [`fx${'12'.repeat(20)}`, `fx${'34'.repeat(20)}`]

const transaction = (
    payload: unknown,
    networkId: NetworkId = 'mainnet',
): UnsignedTransaction => ({
    scope: fixtureScope(networkId),
    payload,
    summary: {
        kind: 'transfer',
        title: { key: i18nKey('errors.general.title') },
        direction: 'out',
        icon: 'send',
    },
    chainData: { family: 'fixture' },
})

const payment = (body: string, signer = SIGNER): UnsignedTransaction =>
    transaction({ signer, body } satisfies FixturePayload)

descriptorContractTests(fixtureDescriptor, fixtureCapabilityDefaults)

addressCodecContractTests(() => fixtureCodec, {
    publicKey: new Uint8Array(32).fill(0xab),
    deriveOpts: {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId: 'testnet',
    },
    equivalentSpellings: [`tfx${'ab'.repeat(20)}`, `TFX${'AB'.repeat(20)}`],
    lookAlikePair: [
        `tfxcdcd${'00'.repeat(16)}cdcd`,
        `tfxcdcd${'11'.repeat(16)}cdcd`,
    ],
    nearMissPair: [
        `tfxcdcd${'00'.repeat(16)}cdcd`,
        `tfxcde${'0'.repeat(33)}edcd`,
    ],
    invalid: [`fx${'ab'.repeat(19)}`, `fx${'zz'.repeat(20)}`, 'not-an-address'],
    malformed: [`fx${'ab'.repeat(19)}`, `fx${'zz'.repeat(20)}`],
    partial: ['fxabcdef12'],
    notAddressShaped: ['alice', 'alice.fx', 'not-an-address'],
    foreignUri: `otherchain:fx${'ab'.repeat(20)}`,
    paymentUriOpts: {
        amount: new Decimal('1.5'),
        assetRef: { chainId: FIXTURE_CHAIN_ID, assetId: 'token-1' },
        label: 'rent',
        note: 'march',
    },
    networkIds: fixtureDescriptor.networks.map(({ id }) => id),
})

describe('fixture address prefixes', () => {
    it('rejects a testnet address on mainnet', () => {
        const address = fixtureCodec.fromPublicKey(new Uint8Array(32), {
            scheme: TEST_SIGNING_SCHEMES.ed25519,
            networkId: 'testnet',
        })

        expect(fixtureCodec.isValid(address, 'testnet')).toBe(true)
        expect(fixtureCodec.isValid(address, 'mainnet')).toBe(false)
    })
})

keyDerivationContractTests(() => fixtureDerivation, {
    codec: fixtureCodec,
    deriveOpts: {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId: 'testnet',
    },
    unsupportedOpts: {
        scheme: TEST_SIGNING_SCHEMES.postQuantum,
        networkId: 'testnet',
    },
    rawKey: new Uint8Array(32).fill(7),
})

transactionPlannerContractTests(() => fixturePlanner, {
    transaction: payment('pay 5'),
    otherTransaction: payment('pay 6'),
    malformedTransaction: transaction({ signer: SIGNER }),
    // Mixes in the signer, so no two slots hold the same bytes.
    sign: async request =>
        request.payload.map(
            (byte, i) =>
                byte ^ request.signer.charCodeAt(i % request.signer.length),
        ),
    stranger: STRANGER,
    partialSigning: {
        transaction: transaction({
            signer: SIGNER,
            cosigners: COSIGNERS,
            body: 'pay 5',
        } satisfies FixturePayload),
        receive: signed => transaction(readFixtureSigned(signed)),
        signaturesIn: signed =>
            readFixtureSigned(signed).signatures.map(
                signature => signature && new Uint8Array(signature),
            ),
    },
})

const NO_CAPABILITIES = Object.fromEntries(
    CHAIN_CAPABILITIES.map(capability => [capability, false]),
) as ChainCapabilities

transactionReviewerContractTests(() => fixtureReviewer, {
    context: {
        scope: fixtureScope(),
        heldAddresses: [SIGNER],
        isWalletBuilt: false,
        capabilities: NO_CAPABILITIES,
    },
    signer: SIGNER,
    plainGroup: [payment('pay 5'), payment('pay 6')],
    riskyGroup: [payment('call approve')],
    foreignGroup: [payment('call approve', STRANGER)],
    opaqueGroup: [payment('call approve')],
    opaqueAutoApproves: false,
    wrongNetworkGroup: [
        transaction({ signer: SIGNER, body: 'pay 5' }, 'testnet'),
    ],
})
