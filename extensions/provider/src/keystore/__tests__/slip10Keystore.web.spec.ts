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
import { IDBFactory } from 'fake-indexeddb'
import { Store } from '@tanstack/store'
import Hook from 'before-after-hook'
import nacl from 'tweetnacl'
import { base58 } from '@scure/base'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { mnemonicToEntropy } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import {
    InvalidKeyDataError,
    type DeriveOptions,
    type KeyStoreState,
} from '@algorandfoundation/keystore-core'
import { createKmsCore } from '../../../../../packages/kms/src/core/createKmsCore'

// Stands in for a driver that fails before it takes over the bytes, as the
// native one does when the master key can't be read.
const failingPut = vi.hoisted(
    (): { handed?: Uint8Array; isFailing: boolean } => ({ isFailing: false }),
)

vi.mock('@algorandfoundation/keystore-web', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@algorandfoundation/keystore-web')
        >()
    return {
        ...original,
        createIndexedDBDriver: (
            ...args: Parameters<typeof original.createIndexedDBDriver>
        ) => {
            const driver = original.createIndexedDBDriver(...args)
            const put: typeof driver.put = async (id, material) => {
                if (failingPut.isFailing && material.kind === 'bytes') {
                    failingPut.handed = material.bytes
                    throw new Error('master key unavailable')
                }
                return driver.put(id, material)
            }
            return { ...driver, put }
        },
    }
})
import { createPeraKeystore } from '../createKeystore.web'
import { setEngineKeySource } from '../engineKeySource'
import { slip10Ed25519Binding } from '../shims/slip10/binding'

const SESSION_KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const DOMAIN = 'pera.accounts'
const SEED_ID = 'seed-1'
const SLIP10_PATH = "m/44'/501'/0'/0'"

const ABANDON_ABOUT = `${'abandon '.repeat(11)}about`
// The XHD extended root of ABANDON_ABOUT, as the wallet stores it: the engine
// can't import a BIP39 phrase as one.
const XHD_ROOT =
    'e8a1f91ab6d985ca08a2765b5cf7ca52dd2b52074b724ded4e3bf4c5666357597f14a3ce5b84ad6aad6927cfda78440c3bf51bf311211abbe536dfdab386884fafc204ddd8bd969a2da6da09bf24bdebf1e4d0ccaa40672d13bcc8f58c2f3209'
// ABANDON_ABOUT's Algorand address at m/44'/283'/0'/0/0, `ACJDJWM7…`.
const ALGORAND_PUBLIC_KEY =
    '009234d99f3598a4962ecbf5595b217f4ab9498c616ebeb1ebcc22f81411a295'

const freshKeystore = async () => {
    const store = new Store<KeyStoreState>({ keys: [], status: 'idle' })
    const keystore = createPeraKeystore({
        store,
        hooks: new Hook.Collection(),
    })
    await keystore.ready
    const core = createKmsCore({
        keyStore: () => keystore,
        keys: () => store.state.keys,
    })
    return { keystore, store, core }
}

type Keystore = Awaited<ReturnType<typeof freshKeystore>>['keystore']

const storeEntropy = (keystore: Keystore, phrase = ABANDON_ABOUT) =>
    keystore.secrets!.put(mnemonicToEntropy(phrase, wordlist), {
        id: `${SEED_ID}-entropy`,
        metadata: { parentKeyId: SEED_ID, entropyKey: true },
    })

const storeWallet = async (keystore: Keystore) => {
    await keystore.import(
        {
            id: SEED_ID,
            type: 'hd-root-key',
            algorithm: 'raw',
            extractable: true,
            keyUsages: ['deriveKey', 'deriveBits'],
            privateKey: hexToBytes(XHD_ROOT),
            metadata: { scheme: 'bip39' },
        },
        'raw',
    )
    await storeEntropy(keystore)
}

const slip10Options = (id: string): DeriveOptions => ({
    algorithm: 'EdDSA',
    curve: 'ed25519',
    mode: 'slip10',
    id,
    metadata: { parentKeyId: SEED_ID },
})

const SLIP10 = {
    curve: 'ed25519',
    algorithm: 'eddsa',
    derivation: 'slip10',
}

describe('SLIP-10 ed25519 through the patched engine and the provider shim', () => {
    beforeEach(() => {
        globalThis.indexedDB = new IDBFactory()
        setEngineKeySource(async () => Uint8Array.from(SESSION_KEY))
        failingPut.isFailing = false
        failingPut.handed = undefined
    })

    it('derives and signs both an XHD and a SLIP-10 key from one stored wallet', async () => {
        const { keystore, core } = await freshKeystore()
        await storeWallet(keystore)
        const payload = new TextEncoder().encode('payload')

        const algorand = await core.deriveFromSeed(
            SEED_ID,
            {
                scheme: {
                    curve: 'ed25519',
                    algorithm: 'eddsa',
                    derivation: 'bip32-ed25519',
                },
                path: "m/44'/283'/0'/0/0",
                id: 'seed-1-xhd',
                params: { mode: 'peikert' },
            },
            DOMAIN,
        )
        const slip10 = await core.deriveFromSeed(
            SEED_ID,
            { scheme: SLIP10, path: SLIP10_PATH, id: 'seed-1-slip10' },
            DOMAIN,
        )

        expect(bytesToHex(algorand.publicKey)).toBe(ALGORAND_PUBLIC_KEY)
        expect(base58.encode(slip10.publicKey)).toBe(
            'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
        )
        for (const { keyPairId, publicKey } of [algorand, slip10]) {
            const signature = await core.sign(keyPairId, payload, DOMAIN)
            expect(
                nacl.sign.detached.verify(
                    Uint8Array.from(payload),
                    Uint8Array.from(signature),
                    publicKey,
                ),
            ).toBe(true)
        }
    })

    // Keystone firmware, Ledger's `abandonseed.ts`, `qntx/kobe` and the Solana
    // cookbook publish these.
    it.each([
        [
            ABANDON_ABOUT,
            SLIP10_PATH,
            'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk',
        ],
        [
            ABANDON_ABOUT,
            "m/44'/501'/0'",
            'GjJyeC1r2RgkuoCWMyPYkCWSGSGLcz266EaAkLA27AhL',
        ],
        [
            `${'abandon '.repeat(23)}art`,
            SLIP10_PATH,
            '3Cy3YNTFywCmxoxt8n7UH6hg6dLo5uACowX3CFceaSnx',
        ],
        [
            'neither lonely flavor argue grass remind eye tag avocado spot unusual intact',
            SLIP10_PATH,
            '5vftMkHL72JaJG6ExQfGAsT2uGVHpRR7oTNUPMs68Y2N',
        ],
    ])(
        'gives the address other wallets show for "%s" at %s',
        async (phrase, path, address) => {
            const { keystore, store } = await freshKeystore()
            await storeEntropy(keystore, phrase)

            const id = await keystore.deriveFromSeed!(
                `${SEED_ID}-entropy`,
                path,
                slip10Options('sol-0'),
            )

            const entry = store.state.keys.find(k => k.id === id)!
            expect(base58.encode(entry.publicKey!)).toBe(address)
        },
    )

    it('seals the child under the seed, never exports it and keeps no copy', async () => {
        const { keystore, store } = await freshKeystore()
        await storeEntropy(keystore)
        const children: Uint8Array[] = []
        const derive = slip10Ed25519Binding.deriveChildPrivateKey
        const spy = vi
            .spyOn(slip10Ed25519Binding, 'deriveChildPrivateKey')
            .mockImplementation((seed, path) => {
                const key = derive(seed, path)
                children.push(key)
                return key
            })

        let id: string
        try {
            id = await keystore.deriveFromSeed!(
                `${SEED_ID}-entropy`,
                SLIP10_PATH,
                slip10Options('sol-0'),
            )
        } finally {
            spy.mockRestore()
        }

        const entry = store.state.keys.find(k => k.id === id)!
        expect(entry.type).toBe('hd-derived-slip10-ed25519')
        expect(entry.format).toBe('pkcs8')
        expect(entry.extractable).toBe(false)
        expect(entry.metadata?.parentKeyId).toBe(SEED_ID)
        expect(entry.metadata?.path).toBe(SLIP10_PATH)
        expect(await keystore.export(id)).not.toHaveProperty('privateKey')
        expect(children).toHaveLength(1)
        expect(children[0].every(byte => byte === 0)).toBe(true)
    })

    it('wipes the copy of the child it could not seal', async () => {
        const { keystore, store } = await freshKeystore()
        await storeEntropy(keystore)
        failingPut.isFailing = true

        await expect(
            keystore.deriveFromSeed!(
                `${SEED_ID}-entropy`,
                SLIP10_PATH,
                slip10Options('sol-0'),
            ),
        ).rejects.toThrow('master key unavailable')

        // A 16-byte PKCS#8 prefix and the 32-byte key.
        expect(failingPut.handed).toHaveLength(48)
        expect(failingPut.handed!.every(byte => byte === 0)).toBe(true)
        expect(store.state.keys.map(k => k.id)).not.toContain('sol-0')
    })

    it.each([
        ['the XHD root', SEED_ID, SLIP10_PATH],
        ['an Algo25 seed', 'algo25-seed', SLIP10_PATH],
        ['a passphrase-protected seed', 'protected-seed', SLIP10_PATH],
        ['a non-hardened path', `${SEED_ID}-entropy`, "m/44'/501'/0'/0"],
    ])('refuses %s and stores nothing', async (_label, parentId, path) => {
        const { keystore, store } = await freshKeystore()
        await storeWallet(keystore)
        for (const [id, metadata] of [
            ['algo25-seed', { scheme: 'algo25' }],
            ['protected-seed', { scheme: 'bip39', protected: true }],
        ] as const) {
            await keystore.import(
                {
                    id,
                    type: 'seed',
                    algorithm: 'raw',
                    extractable: false,
                    keyUsages: ['deriveKey', 'deriveBits'],
                    privateKey: new Uint8Array(32).fill(1),
                    metadata,
                },
                'raw',
            )
        }
        const before = store.state.keys.map(k => k.id)

        await expect(
            keystore.deriveFromSeed!(parentId, path, slip10Options('sol-0')),
        ).rejects.toBeInstanceOf(InvalidKeyDataError)
        expect(store.state.keys.map(k => k.id)).toEqual(before)
    })
})
