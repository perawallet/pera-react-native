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

import { describe, expect, it } from 'vitest'
import { generateKey } from 'falcon-1024'
import nacl from 'tweetnacl'
import type { KeystoreEntry } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { deriveQuantumAddress } from '../../blockchain'
import { algorandAddressCodec } from '../address-codec'
import { hdDerivedKeyId } from '../hd-derivation'
import { recoverAlgorandKeyRecord } from '../recover-key-record'
import { ALGORAND_ED25519_SCHEME } from '../../signing-schemes'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as ChainScope
const ED_KEY = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(1)).publicKey
const FALCON_KEY = generateKey(new Uint8Array(48).fill(4)).publicKey
const DERIVATION_TYPE = 9

const seed = (id: string, scheme: string) =>
    ({
        id,
        type: 'seed',
        metadata: { scheme },
    }) as unknown as KeystoreEntry

const key = (
    id: string,
    type: string,
    publicKey: Uint8Array,
    metadata: Record<string, unknown> = {},
) => ({ id, type, publicKey, metadata }) as unknown as KeystoreEntry

const addressOf = (publicKey: Uint8Array) =>
    algorandAddressCodec.fromPublicKey(publicKey, {
        scheme: ALGORAND_ED25519_SCHEME,
        networkId: 'mainnet',
    })

describe('recoverAlgorandKeyRecord', () => {
    it('rebuilds an HD account from the child at its position', () => {
        const hdSeed = seed('seed-1', 'bip39')
        const child = key(
            hdDerivedKeyId('seed-1', 2, 3, DERIVATION_TYPE),
            'hd-derived-ed25519',
            ED_KEY,
            { parentKeyId: 'seed-1', account: 2, index: 3 },
        )

        expect(recoverAlgorandKeyRecord(child, [hdSeed, child], SCOPE)).toEqual(
            {
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 2, keyIndex: 3 },
                },
                entry: { address: addressOf(ED_KEY), keyPairId: child.id },
            },
        )
    })

    it('leaves an HD child whose id is not the one its position gives', () => {
        const hdSeed = seed('seed-1', 'bip39')
        const child = key('seed-1-other', 'hd-derived-ed25519', ED_KEY, {
            parentKeyId: 'seed-1',
            account: 0,
            index: 0,
        })

        expect(
            recoverAlgorandKeyRecord(child, [hdSeed, child], SCOPE),
        ).toBeUndefined()
    })

    it('leaves an HD child whose seed is not in the keystore', () => {
        const child = key(
            hdDerivedKeyId('gone', 0, 0, DERIVATION_TYPE),
            'hd-derived-ed25519',
            ED_KEY,
            { parentKeyId: 'gone', account: 0, index: 0 },
        )

        expect(recoverAlgorandKeyRecord(child, [child], SCOPE)).toBeUndefined()
    })

    it('rebuilds an algo25 account from its sign key', () => {
        const algo25 = seed('seed-2', 'algo25')
        const child = key('seed-2-ed25519', 'ed25519', ED_KEY, {
            parentKeyId: 'seed-2',
        })

        expect(recoverAlgorandKeyRecord(child, [algo25, child], SCOPE)).toEqual(
            {
                custody: { kind: 'local', seed: null },
                entry: { address: addressOf(ED_KEY), keyPairId: child.id },
            },
        )
    })

    it('rebuilds an imported raw key that has no parent', () => {
        const raw = key('algorand-raw-abc', 'ed25519', ED_KEY)

        expect(recoverAlgorandKeyRecord(raw, [raw], SCOPE)?.custody).toEqual({
            kind: 'local',
            seed: null,
        })
    })

    it('leaves a parentless ed25519 key without the import id prefix', () => {
        const stranger = key('someone-elses-key', 'ed25519', ED_KEY)

        expect(
            recoverAlgorandKeyRecord(stranger, [stranger], SCOPE),
        ).toBeUndefined()
    })

    it.each([
        ['legacy', 'seed-3-quantum'],
        ['canonical', 'seed-3-quantum-pqk1'],
    ])('rebuilds a quantum account from its %s signing key', (_, id) => {
        const quantum = seed('seed-3', 'quantum')
        const child = key(id, 'falcon-1024', FALCON_KEY, {
            parentKeyId: 'seed-3',
        })

        const recovered = recoverAlgorandKeyRecord(
            child,
            [quantum, child],
            SCOPE,
        )

        expect(recovered?.custody).toEqual({ kind: 'local', seed: 'quantum' })
        expect(recovered?.entry.address).toBe(deriveQuantumAddress(FALCON_KEY))
        expect(recovered?.entry.native).toBeDefined()
    })

    it('leaves a key whose public key cannot be turned into an address', () => {
        const hdSeed = seed('seed-1', 'bip39')
        const child = key(
            hdDerivedKeyId('seed-1', 0, 0, DERIVATION_TYPE),
            'hd-derived-ed25519',
            new Uint8Array(3),
            { parentKeyId: 'seed-1', account: 0, index: 0 },
        )

        expect(
            recoverAlgorandKeyRecord(child, [hdSeed, child], SCOPE),
        ).toBeUndefined()
    })
})
