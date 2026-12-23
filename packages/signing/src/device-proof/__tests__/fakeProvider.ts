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

import { createChainRegistry } from '@perawallet/wallet-core-chain-contract'

// What the specs' provider mock is made of. Imports nothing that reads the
// provider, since it is loaded from inside that mock.

// Web Locks reach over every worker of the test run, and Node can spin for ever
// when two of them ask for one name. Without them `withLock` queues in here.
Object.defineProperty(globalThis, 'navigator', { value: undefined })

type KeyRecord = { id: string; type: string; metadata: object }

const SEED: KeyRecord = {
    id: 'seed',
    type: 'seed',
    metadata: { scheme: 'algo25' },
}

export const keystore = {
    ready: Promise.resolve() as Promise<void>,
    keys: [] as KeyRecord[],
    signers: new Map<string, (data: Uint8Array) => Promise<Uint8Array>>(),
    secrets: new Map<string, Uint8Array>(),
    readFault: null as Error | null,
    /** The store under every key fails: no key signs, no secret reads or is kept. */
    storeFault: null as Error | null,
    storageFault: null as Error | null,
    /** A phone does not read the key list again, so a fault does not show there. */
    isPhone: false,
    isReplacement: false,
    beforePut: async () => undefined as void,
    beforeGet: async () => undefined as void,
    beforeRefresh: async () => undefined as void,
    signed: 0,
    remoteFlag: true,
}

export const lockedError = () =>
    Object.assign(new Error('locked'), { name: 'VaultLockedError' })

export const resetKeystore = () => {
    keystore.ready = Promise.resolve()
    keystore.keys = [SEED]
    keystore.signers.clear()
    keystore.secrets.clear()
    keystore.readFault = null
    keystore.storeFault = null
    keystore.storageFault = null
    keystore.isPhone = false
    keystore.isReplacement = false
    keystore.beforePut = async () => undefined
    keystore.beforeGet = async () => undefined
    keystore.beforeRefresh = async () => undefined
    keystore.signed = 0
    keystore.remoteFlag = true
}

export const addKey = (
    id: string,
    sign: (data: Uint8Array) => Promise<Uint8Array>,
) => {
    keystore.keys = [
        ...keystore.keys,
        { id, type: 'ed25519', metadata: { parentKeyId: SEED.id } },
    ]
    keystore.signers.set(id, sign)
}

const storage = new Map<string, string>()
const activationListeners = new Set<() => void>()

/** Remote config activates with another value, as it can after the launch. */
export const setRemoteFlag = (isOn: boolean) => {
    keystore.remoteFlag = isOn
    activationListeners.forEach(listener => listener())
}

const chains = createChainRegistry()

export const createProviderMock = () => ({
    DEVICE_SECRET_PREFIX: 'device-secret/',
    getKeystore: () => keystore,
    getKeystoreStore: () => ({
        get state() {
            return keystore
        },
        setState: () => undefined,
    }),
    isMasterKeyReadError: () => false,
    isReplacementKeystore: () => keystore.isReplacement,
    nameInKeystore: (name: string) =>
        keystore.isReplacement ? `${name}-2` : name,
    keystoreSubtle: globalThis.crypto.subtle,
    refreshKeysFromOtherWindows: async () => {
        await keystore.beforeRefresh()
        if (keystore.storeFault && !keystore.isPhone) throw keystore.storeFault
    },
    getProvider: () => ({
        chains,
        keyValueStorage: {
            getItem: (key: string) => {
                if (keystore.storageFault) throw keystore.storageFault
                return storage.get(key) ?? null
            },
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key),
        },
        deviceInfo: { getDevicePlatform: () => 'ios' },
        remoteConfig: {
            getBooleanValue: () => keystore.remoteFlag,
            addActivationListener: (listener: () => void) => {
                activationListeners.add(listener)
                return () => activationListeners.delete(listener)
            },
        },
        key: {
            store: {
                sign: async (id: string, data: Uint8Array) => {
                    keystore.signed++
                    if (keystore.storeFault) throw keystore.storeFault
                    const sign = keystore.signers.get(id)
                    if (!sign) throw new Error('no signer')
                    return sign(data)
                },
                remove: async (id: string) => {
                    keystore.secrets.delete(id)
                    keystore.keys = keystore.keys.filter(key => key.id !== id)
                },
                secrets: {
                    put: async (bytes: Uint8Array, { id }: { id: string }) => {
                        await keystore.beforePut()
                        if (keystore.storeFault) throw keystore.storeFault
                        keystore.secrets.set(id, Uint8Array.from(bytes))
                        keystore.keys = [
                            ...keystore.keys,
                            { id, type: 'secret-key', metadata: {} },
                        ]
                    },
                    get: async (id: string) => {
                        await keystore.beforeGet()
                        if (keystore.storeFault) throw keystore.storeFault
                        if (keystore.readFault) throw keystore.readFault
                        const bytes = keystore.secrets.get(id)
                        return bytes && Uint8Array.from(bytes)
                    },
                },
            },
        },
    }),
})
