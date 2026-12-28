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

import { addressFromPQKey, FALCON_1024_SCHEME, generateAccount } from 'algosdk'
import { describe, expect, it } from 'vitest'
import { loseHeldKeys } from '../../__tests__/heldKeys'
import {
    hardwareAccount,
    hdAccount,
    quantumAccount,
    standaloneAccount,
    watchAccount,
} from '../../__tests__/algorandAccounts'
import { algorandLocalKeyKinds } from '../local-key-kinds'
import {
    acceptsAlgorandParticipantAddress,
    acceptsAlgorandParticipantScheme,
    canSignViaParticipants,
    signableParticipantAt,
} from '../multisig-participants'

describe('acceptsAlgorandParticipantAddress', () => {
    it('accepts the address of an Ed25519 key', () => {
        expect(
            acceptsAlgorandParticipantAddress(
                generateAccount().addr.toString(),
            ),
        ).toBe(true)
    })

    it('refuses a post-quantum address', () => {
        const { address } = addressFromPQKey(
            FALCON_1024_SCHEME,
            new Uint8Array(1793).fill(1),
        )

        expect(acceptsAlgorandParticipantAddress(address.toString())).toBe(
            false,
        )
    })

    it('refuses a malformed address', () => {
        expect(acceptsAlgorandParticipantAddress('NOT_AN_ADDRESS')).toBe(false)
    })
})

describe('signableParticipantAt', () => {
    it('skips a participant whose key is gone from this device', () => {
        const lost = hdAccount('A')
        loseHeldKeys()

        expect(signableParticipantAt('A', [lost])).toBeUndefined()
        expect(canSignViaParticipants(['A', 'B'], [lost])).toBe(false)
        expect(
            canSignViaParticipants(['A', 'B'], [lost, hardwareAccount('B')]),
        ).toBe(true)
    })

    it('keeps a participant that only lost its key on another chain', () => {
        const held = hdAccount('A')
        const participant = {
            ...held,
            chains: {
                ...held.chains,
                ethereum: { address: '0x1', keyPairId: 'kp-lost' },
            },
        }

        expect(signableParticipantAt('A', [participant])).toBe(participant)
    })

    it('returns a held local-key or hardware participant', () => {
        const local = hdAccount('A')
        const ledger = hardwareAccount('B')

        expect(signableParticipantAt('A', [local, ledger])).toBe(local)
        expect(signableParticipantAt('B', [local, ledger])).toBe(ledger)
    })

    it('skips a watch participant even when it delegates to a held key', () => {
        expect(
            signableParticipantAt('W', [
                hdAccount('A'),
                watchAccount('W', { authorityAddress: 'A' }),
            ]),
        ).toBeUndefined()
    })

    it("skips a quantum participant, whose key a slot can't verify", () => {
        expect(
            signableParticipantAt('Q', [quantumAccount('Q')]),
        ).toBeUndefined()
    })

    it('admits a local key exactly when its kind signs a scheme a slot accepts', () => {
        const accountOfSeed = {
            bip39: hdAccount('K'),
            quantum: quantumAccount('K'),
        } as const
        for (const kind of algorandLocalKeyKinds) {
            const account =
                kind.seed === null
                    ? standaloneAccount('K')
                    : accountOfSeed[kind.seed]

            expect(signableParticipantAt('K', [account]) === account).toBe(
                acceptsAlgorandParticipantScheme(kind.signingScheme),
            )
        }
    })

    it('returns nothing for an address the wallet does not hold', () => {
        expect(signableParticipantAt('X', [hdAccount('A')])).toBeUndefined()
    })
})

describe('canSignViaParticipants', () => {
    it('needs one signable participant', () => {
        expect(
            canSignViaParticipants(
                ['Q', 'A'],
                [quantumAccount('Q'), hdAccount('A')],
            ),
        ).toBe(true)
        expect(
            canSignViaParticipants(
                ['Q', 'W'],
                [quantumAccount('Q'), watchAccount('W')],
            ),
        ).toBe(false)
    })
})
