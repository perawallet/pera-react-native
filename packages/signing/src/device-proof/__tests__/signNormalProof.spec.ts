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
    algorandDescriptor,
    algorandDeviceAdapter,
    ed25519FromSeed,
    hdKeyFromSeed,
    verifyEd25519,
} from '@perawallet/wallet-core-chain-algorand/testing'
import {
    checksumAddress,
    evmDeviceChains,
} from '@perawallet/wallet-core-chain-ethereum/testing'
import { deviceChainAdapters } from '@perawallet/wallet-core-device'
import { KeyAccessError, KeyNotFoundError } from '@perawallet/wallet-core-kms'
import { decodeFromBase64 } from '@perawallet/wallet-core-shared'
// The key store's own secp256k1 code, which no package exports.
import { secp256k1Binding } from '../../../../../extensions/provider/src/keystore/shims/secp256k1/binding'
import type { ProvableKey } from '../listProvableKeys'
import { normalProofMessage } from '../message'
import { signNormalProof } from '../signNormalProof'
import vectors from './proof-vectors.json'

type FakeKeystore = {
    ready: Promise<void>
    keys: object[]
    sign: (id: string, data: Uint8Array) => Promise<Uint8Array>
}

const keystore = vi.hoisted((): FakeKeystore => ({
    ready: Promise.resolve(),
    keys: [],
    sign: async () => new Uint8Array(),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystore: () => keystore,
    getKeystoreStore: () => ({ state: keystore }),
    getProvider: () => ({
        key: { store: { sign: keystore.sign } },
        keyValueStorage: {
            getItem: () => null,
            setItem: () => undefined,
            removeItem: () => undefined,
        },
    }),
}))

const [algorandVector, , evmVector] = vectors
const evmChainId = evmDeviceChains[0].descriptor.id

const algorandKey: ProvableKey = {
    chain: 'algorand',
    address: algorandVector.fields.address,
    chainId: algorandDescriptor.id,
    keyPairId: 'algo25-key',
}
const evmKey: ProvableKey = {
    chain: 'evm',
    address: evmVector.fields.address,
    chainId: evmChainId,
    keyPairId: 'evm-key',
}

const seed = (id: string, scheme: string) => ({
    id,
    type: 'seed',
    metadata: { scheme },
})

describe('signNormalProof', () => {
    beforeEach(async () => {
        const algo25 = ed25519FromSeed(new Uint8Array(32).fill(1))
        const signers: Record<string, FakeKeystore['sign']> = {
            'algo25-key': (_id, data) => algo25.sign(data),
            'evm-key': async (_id, digest) =>
                secp256k1Binding.signDigest(new Uint8Array(32).fill(2), digest),
        }
        keystore.ready = Promise.resolve()
        keystore.keys = [
            seed('algo25-seed', 'algo25'),
            {
                id: 'algo25-key',
                type: 'ed25519',
                metadata: { parentKeyId: 'algo25-seed' },
            },
            // An imported key has no parent seed.
            { id: 'evm-key', type: 'secp256k1', metadata: {} },
        ]
        keystore.sign = (id, data) => signers[id](id, data)

        deviceChainAdapters.reset()
        deviceChainAdapters.register(algorandDeviceAdapter)
        for (const { device } of evmDeviceChains) {
            deviceChainAdapters.register(device)
        }
    })

    it.each([
        ['algorand', algorandKey, algorandVector],
        ['evm', evmKey, evmVector],
    ])(
        'gives the signature the server accepts for %s',
        async (_, key, vector) => {
            expect(await signNormalProof(key, vector.fields)).toBe(
                vector.signature,
            )
        },
    )

    it('signs a checksummed address in lowercase', async () => {
        const address = checksumAddress(
            evmVector.fields.address as `0x${string}`,
        )
        expect(address).not.toBe(evmVector.fields.address)

        expect(
            await signNormalProof(
                { ...evmKey, address },
                { ...evmVector.fields, address },
            ),
        ).toBe(evmVector.signature)
    })

    it('gives an HD signature that verifies over the message alone', async () => {
        const hd = await hdKeyFromSeed(new Uint8Array(64).fill(7))
        keystore.keys = [
            seed('hd-seed', 'bip39'),
            {
                id: 'hd-key',
                type: 'hd-derived-ed25519',
                metadata: { parentKeyId: 'hd-seed' },
            },
        ]
        keystore.sign = (_id, data) => hd.sign(data)

        const signature = await signNormalProof(
            { ...algorandKey, keyPairId: 'hd-key' },
            algorandVector.fields,
        )

        expect(signature).toMatch(/^[A-Za-z0-9+/]{86}==$/)
        expect(
            verifyEd25519(
                normalProofMessage(algorandVector.fields),
                decodeFromBase64(signature),
                hd.publicKey,
            ),
        ).toBe(true)
    })

    it.each([algorandKey, evmKey])(
        'rejects with the fault of a locked vault ($chain)',
        async key => {
            const locked = new Error('Vault is locked')
            keystore.sign = async () => {
                throw locked
            }

            await expect(
                signNormalProof(key, algorandVector.fields),
            ).rejects.toBe(locked)
        },
    )

    it('rejects when the key store cannot open, and signs nothing', async () => {
        const fault = new Error('not hydrated')
        keystore.ready = Promise.reject(fault)
        keystore.sign = vi.fn()

        await expect(
            signNormalProof(algorandKey, algorandVector.fields),
        ).rejects.toBe(fault)
        expect(keystore.sign).not.toHaveBeenCalled()
    })

    it('waits for a key store that is still opening', async () => {
        const { keys } = keystore
        keystore.keys = []
        keystore.ready = Promise.resolve().then(() => {
            keystore.keys = keys
        })

        expect(await signNormalProof(algorandKey, algorandVector.fields)).toBe(
            algorandVector.signature,
        )
    })

    it('rejects for a key the key store does not hold or may not use', async () => {
        const { keys } = keystore
        keystore.keys = []
        await expect(
            signNormalProof(algorandKey, algorandVector.fields),
        ).rejects.toBeInstanceOf(KeyNotFoundError)

        keystore.keys = keys.map(key => ({
            ...key,
            metadata: {
                ...(key as { metadata: object }).metadata,
                pera: { acl: [{ domains: ['other'], permissions: [] }] },
            },
        }))
        await expect(
            signNormalProof(algorandKey, algorandVector.fields),
        ).rejects.toBeInstanceOf(KeyAccessError)
    })

    it('signs nothing for a nonce that would add a line', async () => {
        keystore.sign = vi.fn()

        await expect(
            signNormalProof(algorandKey, {
                ...algorandVector.fields,
                nonce: `${algorandVector.fields.nonce}\nx`,
            }),
        ).rejects.toThrow('nonce')
        expect(keystore.sign).not.toHaveBeenCalled()
    })
})
