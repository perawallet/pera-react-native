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
import { hexToBytes } from 'viem'
import type { KeystoreEntry } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { ethereumHdKeyId, ethereumHdPath } from '../hd-derivation'
import { recoverEthereumKeyRecord } from '../recover-key-record'

const SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as ChainScope
const HARDHAT_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const HARDHAT_PUBLIC_KEY = hexToBytes(
    '0x048318535b54105d4a7aae60c08fc45f9687181b4fdfc625bd1a753fa7397fed753547f11ca8696646f2f3acb08e31016afac23e630c5d11f59f61fef57b0d2aa5',
)

const seed = (id: string, scheme: string, type = 'hd-root-key') =>
    ({
        id,
        type,
        metadata: { scheme },
    }) as unknown as KeystoreEntry

const key = (
    id: string,
    type: string,
    metadata: Record<string, unknown> = {},
    publicKey: Uint8Array = HARDHAT_PUBLIC_KEY,
) => ({ id, type, publicKey, metadata }) as unknown as KeystoreEntry

const derived = (parentId: string, account: number, keyIndex: number) =>
    key(ethereumHdKeyId(parentId, account, keyIndex), 'hd-derived-secp256k1', {
        parentKeyId: parentId,
        path: ethereumHdPath(account, keyIndex),
    })

describe('recoverEthereumKeyRecord', () => {
    it('rebuilds an HD account from the child at its path', () => {
        const hdSeed = seed('seed-1', 'bip39')
        const child = derived('seed-1', 1, 4)

        expect(recoverEthereumKeyRecord(child, [hdSeed, child], SCOPE)).toEqual(
            {
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 1, keyIndex: 4 },
                },
                entry: { address: HARDHAT_ADDRESS, keyPairId: child.id },
            },
        )
    })

    it('rebuilds an HD account whose root is stored as a plain seed', () => {
        const hdSeed = seed('seed-1', 'bip39', 'seed')
        const child = derived('seed-1', 0, 0)

        expect(
            recoverEthereumKeyRecord(child, [hdSeed, child], SCOPE),
        ).toMatchObject({
            custody: { seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
        })
    })

    it('leaves a child whose parent is not a wallet root', () => {
        const notARoot = key('seed-1', 'hd-derived-secp256k1', {
            scheme: 'bip39',
        })
        const child = derived('seed-1', 0, 0)

        expect(
            recoverEthereumKeyRecord(child, [notARoot, child], SCOPE),
        ).toBeUndefined()
    })

    it('leaves a child whose id is not the one its path gives', () => {
        const hdSeed = seed('seed-1', 'bip39')
        const child = key('seed-1-eth-acc0-idx9', 'hd-derived-secp256k1', {
            parentKeyId: 'seed-1',
            path: ethereumHdPath(0, 0),
        })

        expect(
            recoverEthereumKeyRecord(child, [hdSeed, child], SCOPE),
        ).toBeUndefined()
    })

    it('leaves a child whose path is not an Ethereum path', () => {
        const hdSeed = seed('seed-1', 'bip39')
        const child = key(
            ethereumHdKeyId('seed-1', 0, 0),
            'hd-derived-secp256k1',
            {
                parentKeyId: 'seed-1',
                path: "m/44'/283'/0'/0/0",
            },
        )

        expect(
            recoverEthereumKeyRecord(child, [hdSeed, child], SCOPE),
        ).toBeUndefined()
    })

    it('leaves a child whose seed is not a bip39 seed', () => {
        const algo25 = seed('seed-1', 'algo25')
        const child = derived('seed-1', 0, 0)

        expect(
            recoverEthereumKeyRecord(child, [algo25, child], SCOPE),
        ).toBeUndefined()
    })

    it('rebuilds an imported key that has no parent', () => {
        const raw = key('ethereum-raw-abc', 'secp256k1')

        expect(recoverEthereumKeyRecord(raw, [raw], SCOPE)).toEqual({
            custody: { kind: 'local', seed: null },
            entry: { address: HARDHAT_ADDRESS, keyPairId: raw.id },
        })
    })

    it('leaves an imported key without the import id prefix', () => {
        const stranger = key('someone-elses-key', 'secp256k1')

        expect(
            recoverEthereumKeyRecord(stranger, [stranger], SCOPE),
        ).toBeUndefined()
    })

    it('leaves a key whose public key is not an uncompressed secp256k1 key', () => {
        const raw = key('ethereum-raw-abc', 'secp256k1', {}, new Uint8Array(32))

        expect(recoverEthereumKeyRecord(raw, [raw], SCOPE)).toBeUndefined()
    })

    it('leaves keys of other types alone', () => {
        const ed = key('ethereum-raw-abc', 'ed25519')

        expect(recoverEthereumKeyRecord(ed, [ed], SCOPE)).toBeUndefined()
    })
})
