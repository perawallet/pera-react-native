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
import {
    BackupItemType,
    createEmptySyncState,
    type PasskeyBackupPayload,
    type SyncState,
} from '../../models'
import { collectPasskeyPayloads } from '../collectPasskeyPayloads'
import { itemContentHash } from '../itemContentHash'
import { reconcile } from '../reconcile'

const KEY = 'passkeys/A'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const passkey = {
    credentialId: 'A',
    origin: 'webauthn.io',
    publicKeySpkiDer: 'cHVi',
    createdAt: 1,
}
const prf = { scheme: 'pbkdf2-p256', userHandle: 'alice', seedAddress: 'SEED' }

type Server = { ver: number; payload: PasskeyBackupPayload; uploads: number }

const createServer = (): Server => ({
    ver: 1,
    payload: { ...passkey, updatedAt: 1 },
    uploads: 0,
})

const upload = (server: Server, content: object, now: number): number => {
    server.payload = { ...passkey, ...content, updatedAt: now }
    server.uploads += 1
    server.ver += 1
    return server.ver
}

/** This build on a device that can state the PRF inputs, or can't. */
const createDevice = (held: { prf?: PasskeyBackupPayload['prf'] }) => {
    let state: SyncState = createEmptySyncState('b')
    let seenVer = 0
    return {
        sync: (server: Server, now: number) => {
            if (server.ver !== seenVer) {
                const items = { ...state.items }
                collectPasskeyPayloads({
                    fetched: [
                        {
                            key: KEY,
                            payload: '',
                            hash: `${server.ver}`,
                            ver: server.ver,
                        },
                    ],
                    items,
                    deps: {
                        decrypt: () => JSON.stringify(server.payload),
                    } as never,
                })
                state = { ...state, items }
            }
            const payload = { ...passkey, ...held, updatedAt: 0 }
            state = reconcile(
                state,
                {
                    items: [
                        {
                            key: KEY,
                            type: BackupItemType.PASSKEY,
                            address: 'A',
                            accountType: null,
                            contentHash: itemContentHash(KEY, payload),
                            payload,
                        },
                    ],
                    skipped: 0,
                },
                now,
            )
            const tracked = state.items[KEY]!
            seenVer = tracked.isDirty ? upload(server, held, now) : server.ver
            state = {
                ...state,
                items: { [KEY]: { ...tracked, isDirty: false } },
            }
        },
    }
}

/** v8.0.1 hashes the inputs it can't send, so it answers each version that
 *  carries them with one that doesn't. */
const syncOldDevice = (server: Server, now: number) => {
    if (server.payload.prf) upload(server, {}, now)
}

describe('passkey PRF inputs across app versions', () => {
    it('sends the inputs at most once a day while an older device keeps dropping them', () => {
        const server = createServer()
        const device = createDevice({ prf })

        for (let hour = 0; hour < 48; hour += 1) {
            device.sync(server, 2 * DAY + hour * HOUR)
            syncOldDevice(server, 2 * DAY + hour * HOUR)
        }

        // Two days: one upload each a day.
        expect(server.uploads).toBe(4)
    })

    it('puts the inputs back for good once the older device is updated', () => {
        const server = createServer()
        const device = createDevice({ prf })
        const updated = createDevice({})
        device.sync(server, 2 * DAY)
        syncOldDevice(server, 2 * DAY)
        expect(server.payload.prf).toBeUndefined()

        for (let hour = 1; hour <= 72; hour += 1) {
            device.sync(server, 2 * DAY + hour * HOUR)
            updated.sync(server, 2 * DAY + hour * HOUR)
        }

        expect(server.payload.prf).toEqual(prf)
        expect(server.uploads).toBe(3)
    })

    it('settles between two devices that can both state the inputs', () => {
        const server = createServer()
        const devices = [createDevice({ prf }), createDevice({ prf })]

        for (let hour = 0; hour < 48; hour += 1) {
            for (const device of devices) device.sync(server, hour * HOUR)
        }

        expect(server.payload.prf).toEqual(prf)
        expect(server.uploads).toBe(1)
    })

    it('keeps the seed one device can name when another holds the credential without it', () => {
        const server = createServer()
        const { seedAddress: _seedAddress, ...seedless } = prf
        const devices = [createDevice({ prf: seedless }), createDevice({ prf })]

        for (let hour = 0; hour < 48; hour += 1) {
            for (const device of devices) device.sync(server, hour * HOUR)
        }

        expect(server.payload.prf).toEqual(prf)
        expect(server.uploads).toBe(2)
    })
})
