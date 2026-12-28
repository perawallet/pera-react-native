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

import { beforeEach, describe, it, expect } from 'vitest'
import { seedAuthority } from '../../__tests__/registerAlgorandAccounts'
import {
    chainAccountOf,
    useAccountChainStateStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { SignableGroup } from '../../pipeline/types'
import { buildGroupSignerMap } from '../actions'
import {
    TEST_CHAIN_ID,
    algo25Account,
    ledgerAccount,
    multisigAccount,
    quantumAccount,
    watchAccount,
} from '../../__tests__/accounts'
import { TEST_SIGNING_SCHEMES } from '@perawallet/wallet-core-chain-contract/testing'

const PARTICIPANT = 'PARTICIPANT'
const AUTH = 'AUTH'

const LOCAL = { custody: 'local', scheme: TEST_SIGNING_SCHEMES.ed25519 }
const FALCON = { custody: 'local', scheme: TEST_SIGNING_SCHEMES.postQuantum }
const HARDWARE = { custody: 'hardware', scheme: TEST_SIGNING_SCHEMES.ed25519 }
const MULTISIG = { custody: 'multisig', scheme: TEST_SIGNING_SCHEMES.ed25519 }

beforeEach(() => {
    useAccountChainStateStore.getState().resetState()
})

const withAuthority = (
    account: WalletAccount,
    authority?: string,
): WalletAccount => {
    if (authority) {
        seedAuthority(
            chainAccountOf(account, TEST_CHAIN_ID)?.address as string,
            authority,
        )
    }
    return account
}

const algo25 = (address: string, authority?: string): WalletAccount =>
    withAuthority(
        algo25Account(address, { keyPairId: `kp-${address}` }),
        authority,
    )

const hardware = (address: string, authority?: string): WalletAccount =>
    withAuthority(
        ledgerAccount(address, 0, {
            deviceId: 'dev-1',
            deviceName: 'Ledger Nano X',
        }),
        authority,
    )

const watch = (address: string, authority?: string): WalletAccount =>
    withAuthority(watchAccount(address), authority)

const multisig = (address: string, addresses: string[] = []): WalletAccount =>
    multisigAccount(address, { threshold: 1, addresses, version: 1 })

const quantum = (address: string, authority?: string): WalletAccount =>
    withAuthority(
        quantumAccount(address, { keyPairId: `kp-${address}` }),
        authority,
    )

const buildGroup = (
    overrides: Partial<SignableGroup> & Pick<SignableGroup, 'source'>,
): SignableGroup => ({
    data: {
        type: 'transactions',
        transactions: [],
        chainData: { algorand: { indicesToSign: [] } },
    },
    signerAddress: PARTICIPANT,
    ...overrides,
})

describe('buildGroupSignerMap', () => {
    describe('multisig-cosign groups (rekey MUST be bypassed)', () => {
        it('classifies a local-key participant rekeyed to hardware as local custody (uses participant own type)', () => {
            const participant = algo25(PARTICIPANT, AUTH)
            const auth = hardware(AUTH)
            const group = buildGroup({
                source: {
                    type: 'multisig-cosign',
                    signRequestId: 'sr-1',
                },
            })

            const map = buildGroupSignerMap(
                [group],
                [participant, auth],
                'algorand',
            )

            expect(map.get(PARTICIPANT)).toEqual(LOCAL)
        })

        it('classifies a hardware participant rekeyed to local-key as hardware (uses participant own type)', () => {
            const participant = hardware(PARTICIPANT, AUTH)
            const auth = algo25(AUTH)
            const group = buildGroup({
                source: {
                    type: 'multisig-cosign',
                    signRequestId: 'sr-1',
                },
            })

            const map = buildGroupSignerMap(
                [group],
                [participant, auth],
                'algorand',
            )

            expect(map.get(PARTICIPANT)).toEqual(HARDWARE)
        })

        it('classifies a non-rekeyed local-key participant as local custody', () => {
            const participant = algo25(PARTICIPANT)
            const group = buildGroup({
                source: {
                    type: 'multisig-cosign',
                    signRequestId: 'sr-1',
                },
            })

            const map = buildGroupSignerMap([group], [participant], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(LOCAL)
        })

        it('classifies a non-rekeyed hardware participant as hardware', () => {
            const participant = hardware(PARTICIPANT)
            const group = buildGroup({
                source: {
                    type: 'multisig-cosign',
                    signRequestId: 'sr-1',
                },
            })

            const map = buildGroupSignerMap([group], [participant], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(HARDWARE)
        })

        it('throws when a watch-account participant has no own signing capability (rekey is not consulted)', () => {
            const participant = watch(PARTICIPANT, AUTH)
            const auth = algo25(AUTH)
            const group = buildGroup({
                source: {
                    type: 'multisig-cosign',
                    signRequestId: 'sr-1',
                },
            })

            expect(() =>
                buildGroupSignerMap([group], [participant, auth], 'algorand'),
            ).toThrow(/No signing capability/)
        })
    })

    describe('non-cosign groups (rekey rule still applies)', () => {
        it('classifies a local-key sender rekeyed to hardware as hardware (auth-account rule)', () => {
            const sender = algo25(PARTICIPANT, AUTH)
            const auth = hardware(AUTH)
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(HARDWARE)
        })

        it('classifies a hardware sender rekeyed to local-key as local custody (auth-account rule)', () => {
            const sender = hardware(PARTICIPANT, AUTH)
            const auth = algo25(AUTH)
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(LOCAL)
        })

        it('classifies a multisig sender rekeyed to another multisig as multisig', () => {
            const sender = multisig(PARTICIPANT, ['P1', 'P2'])
            seedAuthority(PARTICIPANT, AUTH)
            const auth = multisig(AUTH, ['P1', 'P2'])
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(MULTISIG)
        })

        it('classifies a local-key sender rekeyed to a multisig auth as multisig (auth-account rule)', () => {
            // Reachable via external rekey or watch-import of an account
            // rekeyed on-chain to a Pera-held multisig — the auth's template
            // authorizes the transaction, so it routes to the propose path.
            const sender = algo25(PARTICIPANT, AUTH)
            const auth = multisig(AUTH, ['P1', 'P2'])
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(MULTISIG)
        })

        it('classifies a watch sender rekeyed to a multisig auth as multisig', () => {
            const sender = watch(PARTICIPANT, AUTH)
            const auth = multisig(AUTH, ['P1', 'P2'])
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(MULTISIG)
        })

        it('classifies a multisig sender externally rekeyed to a local-key auth as local custody (auth-account rule)', () => {
            // msig → standard is unreachable through the in-app rekey UI but
            // can exist on-chain — the auth key signs, so route to it instead
            // of failing with NoLocalParticipantsError.
            const sender = multisig(PARTICIPANT, ['P1', 'P2'])
            seedAuthority(PARTICIPANT, AUTH)
            const auth = algo25(AUTH)
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(LOCAL)
        })
    })

    describe('quantum classification', () => {
        it('resolves a quantum account to local custody with the Falcon scheme', () => {
            // Same custody as algo25/HD, so the same actor; only the scheme
            // differs, which is why no quantum machine state exists.
            const sender = quantum(PARTICIPANT)
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(FALCON)
        })

        it("resolves a local-key sender rekeyed to a quantum auth account to the auth's Falcon scheme", () => {
            const sender = algo25(PARTICIPANT, AUTH)
            const auth = quantum(AUTH)
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(FALCON)
        })

        it("resolves a quantum sender rekeyed to a local-key auth to the auth's Ed25519 scheme", () => {
            const sender = quantum(PARTICIPANT, AUTH)
            const auth = algo25(AUTH)
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender, auth], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(LOCAL)
        })

        it('still classifies a multisig with quantum participants as multisig', () => {
            // A quantum key can never satisfy a multisig slot (slots verify
            // Ed25519 only), so a multisig account must always route to the
            // multisig strategy regardless of its participants' types.
            const sender = multisig(PARTICIPANT, ['Q1', 'Q2'])
            const group = buildGroup({ source: { type: 'local' } })

            const map = buildGroupSignerMap([group], [sender], 'algorand')

            expect(map.get(PARTICIPANT)).toEqual(MULTISIG)
        })
    })

    describe('mixed batches', () => {
        it('classifies cosign and non-cosign groups independently in one call', () => {
            const cosignParticipant = algo25('A', 'A_AUTH')
            const cosignAuth = hardware('A_AUTH')
            const localSender = algo25('B', 'B_AUTH')
            const localAuth = hardware('B_AUTH')

            const cosignGroup = buildGroup({
                signerAddress: 'A',
                source: {
                    type: 'multisig-cosign',
                    signRequestId: 'sr-1',
                },
            })
            const localGroup = buildGroup({
                signerAddress: 'B',
                source: { type: 'local' },
            })

            const map = buildGroupSignerMap(
                [cosignGroup, localGroup],
                [cosignParticipant, cosignAuth, localSender, localAuth],
                'algorand',
            )

            // Same underlying account type, different sources → different
            // classification.
            expect(map.get('A')).toEqual(LOCAL) // participant own type
            expect(map.get('B')).toEqual(HARDWARE) // auth account's type
        })

        it('does not duplicate classification work when multiple groups share a signerAddress', () => {
            const participant = algo25(PARTICIPANT)
            const groupA = buildGroup({
                source: { type: 'multisig-cosign', signRequestId: 'sr-1' },
            })
            const groupB = buildGroup({
                source: { type: 'multisig-cosign', signRequestId: 'sr-1' },
            })

            const map = buildGroupSignerMap(
                [groupA, groupB],
                [participant],
                'algorand',
            )

            expect(map.size).toBe(1)
            expect(map.get(PARTICIPANT)).toEqual(LOCAL)
        })
    })

    describe('error paths', () => {
        it('throws CannotSignError when signerAddress is not in allAccounts', () => {
            // Direct call to buildGroupSignerMap with a group whose
            // signerAddress is not in the wallet — verifies the explicit
            // "signer account not found in wallet" branch (the resolveInitialContext
            // path silently skips unknown signers before reaching here).
            const group = buildGroup({
                signerAddress: 'STRANGER',
                source: { type: 'local' },
            })

            expect(() => buildGroupSignerMap([group], [], 'algorand')).toThrow(
                /signer account not found/,
            )
        })
    })
})
