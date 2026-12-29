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
import type { Key } from '@algorandfoundation/keystore-core'

const { platformMock, storageMock, writeSplitMock } = vi.hoisted(() => ({
    platformMock: { OS: 'android' as 'android' | 'ios' },
    storageMock: { set: vi.fn(), getString: vi.fn() },
    writeSplitMock: vi.fn(
        async (_masterKey: Uint8Array, _id: string, _record: unknown) =>
            undefined,
    ),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        deviceInfo: { getDevicePlatform: () => platformMock.OS },
    }),
    keystoreSubtle: {},
    PASSKEY_MAIN_KEY_SCHEME: 'pbkdf2-p256',
    writePasskeyCredential: writeSplitMock,
}))

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    readMasterKey: async () => new Uint8Array(32).fill(7),
    storage: storageMock,
    METADATA_PREFIX: 'k/',
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    handOffSecret: <T>(secret: T): T => secret,
    zeroBytes: (...buffers: Array<Uint8Array | null | undefined>) => {
        for (const buf of buffers) buf?.fill(0)
    },
}))

import {
    derivePasskeyCredential,
    derivePasskeyMainKey,
} from '../../crypto/derivePasskeyCredential'
import { passkeyBackupInputs } from '../../models/passkeyBackup'
import { PASSKEY_NO_PRF_SCHEME } from '../../models/passkeyPrf'
import { openNativeProviderRecord } from '../nativeProviderRecord'
import { writeNativePasskeyEntry } from '../writeNativePasskeyEntry'

const subtle = globalThis.crypto.subtle
const ENTROPY = new Uint8Array(32).fill(9)
const SEED_KEY_ID = 'seed-1'

const lastWrittenKey = async (): Promise<Key> => {
    if (platformMock.OS === 'android') {
        return writeSplitMock.mock.calls.at(-1)![2] as Key
    }
    const record = (await openNativeProviderRecord(
        subtle,
        new Uint8Array(32).fill(7),
        storageMock.set.mock.calls.at(-1)![1] as string,
    )) as Record<string, unknown>
    return {
        ...record,
        publicKey: Uint8Array.from(record.publicKey as number[]),
    } as unknown as Key
}

describe('backing up a passkey that was restored from its seed', () => {
    beforeEach(() => {
        storageMock.set.mockClear()
        writeSplitMock.mockClear()
    })

    it.each(['android', 'ios'] as const)(
        'on %s, still proves it from the seed though it has no PRF root',
        async os => {
            platformMock.OS = os
            const derived = await derivePasskeyCredential({
                mainKey: await derivePasskeyMainKey(ENTROPY, subtle),
                origin: 'webauthn.io',
                identity: 'alice',
                counter: 2,
            })
            await writeNativePasskeyEntry(
                {
                    credentialId: derived.credentialId,
                    origin: 'webauthn.io',
                    userId: 'YWxpY2U=',
                    identity: 'alice',
                    counter: 2,
                    publicKeySpkiDer: derived.publicKeySpkiDer,
                    privateKey: Uint8Array.from(derived.privateKey),
                    derivationKeyId: `${SEED_KEY_ID}-passkey-main`,
                    prf: null,
                },
                subtle,
            )

            const key = await lastWrittenKey()
            const inputs = await passkeyBackupInputs(
                key,
                async id => (id === SEED_KEY_ID ? ENTROPY : null),
                subtle,
            )

            expect(key.metadata).toMatchObject({
                scheme: PASSKEY_NO_PRF_SCHEME,
            })
            expect(key.metadata).not.toHaveProperty('parentKeyId')
            expect(inputs).toMatchObject({
                credentialId: derived.credentialId,
                seedKeyId: SEED_KEY_ID,
                identity: 'alice',
                counter: 2,
            })
            expect(inputs!.privateKey).toEqual(derived.privateKey)
        },
    )
})
