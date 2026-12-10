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

import { describe, expect, test, vi } from 'vitest'
import {
    quarantineKeyFor,
    snapshotKeyFor,
    type QuarantinableStorage,
} from '@perawallet/wallet-core-shared'
import { readFoundAccountNames } from '../foundAccountNames'

const STORE = 'accounts-store'
const STORE_VERSION = 7

const blobOf = (
    accounts: { id: string; name: string; keyPairId: string }[],
    manualAccountOrder: string[] = [],
) =>
    JSON.stringify({
        version: STORE_VERSION,
        state: {
            accounts: accounts.map(({ id, name, keyPairId }) => ({
                id,
                name,
                custody: { kind: 'local', seed: null },
                chains: { algorand: { address: `ADDR-${id}`, keyPairId } },
            })),
            manualAccountOrder,
        },
    })

const quarantineOf = (...entries: { raw: string; at: number }[]) =>
    JSON.stringify(
        entries.map(({ raw, at }) => ({
            reason: 'unreadable',
            storedVersion: STORE_VERSION,
            codeVersion: STORE_VERSION,
            quarantinedAt: at,
            raw,
        })),
    )

const snapshotOf = (raw: string) =>
    JSON.stringify({ takenAt: 1, entries: { [STORE]: raw } })

const storageOf = (items: Record<string, string>) => {
    const held = new Map(Object.entries(items))
    const storage = {
        getItem: vi.fn((key: string) => held.get(key) ?? null),
        setItem: vi.fn(),
        removeItem: vi.fn(),
    } satisfies QuarantinableStorage
    return storage
}

describe('readFoundAccountNames', () => {
    test('reads names, order and chains from a quarantined blob', () => {
        const storage = storageOf({
            [quarantineKeyFor(STORE)]: quarantineOf({
                at: 10,
                raw: blobOf(
                    [
                        { id: 'a', name: 'Savings', keyPairId: 'key-a' },
                        { id: 'b', name: 'Daily', keyPairId: 'key-b' },
                    ],
                    ['b', 'a'],
                ),
            }),
        })

        const names = readFoundAccountNames(storage)

        expect(names.get('key-a')).toEqual({
            name: 'Savings',
            position: 1,
            chainIds: ['algorand'],
        })
        expect(names.get('key-b')?.position).toBe(0)
    })

    test('skips a malformed quarantine entry and still reads the others', () => {
        const entries: unknown[] = [
            null,
            { quarantinedAt: 'soon' },
            {
                quarantinedAt: 3,
                raw: blobOf([{ id: 'a', name: 'Kept', keyPairId: 'key-a' }]),
            },
        ]
        const storage = storageOf({
            [quarantineKeyFor(STORE)]: JSON.stringify(entries),
        })

        expect(readFoundAccountNames(storage).get('key-a')?.name).toBe('Kept')
    })

    test('prefers the newest quarantined blob for a key both name', () => {
        const storage = storageOf({
            [quarantineKeyFor(STORE)]: quarantineOf(
                {
                    at: 1,
                    raw: blobOf([{ id: 'a', name: 'Old', keyPairId: 'key-a' }]),
                },
                {
                    at: 2,
                    raw: blobOf([{ id: 'a', name: 'New', keyPairId: 'key-a' }]),
                },
            ),
        })

        expect(readFoundAccountNames(storage).get('key-a')?.name).toBe('New')
    })

    test('falls back to the pre-migration snapshot for keys the quarantine lacks', () => {
        const storage = storageOf({
            [quarantineKeyFor(STORE)]: quarantineOf({
                at: 1,
                raw: blobOf([
                    { id: 'a', name: 'Quarantined', keyPairId: 'key-a' },
                ]),
            }),
            [snapshotKeyFor(STORE)]: snapshotOf(
                blobOf([
                    { id: 'a', name: 'Snapshot A', keyPairId: 'key-a' },
                    { id: 'b', name: 'Snapshot B', keyPairId: 'key-b' },
                ]),
            ),
        })

        const names = readFoundAccountNames(storage)

        expect(names.get('key-a')?.name).toBe('Quarantined')
        expect(names.get('key-b')?.name).toBe('Snapshot B')
    })

    test('names nothing from a blob it cannot decode', () => {
        const storage = storageOf({
            [quarantineKeyFor(STORE)]: quarantineOf({
                at: 1,
                raw: '{not json',
            }),
        })

        expect(readFoundAccountNames(storage).size).toBe(0)
    })

    test('names nothing when storage cannot be read', () => {
        const storage = storageOf({})
        storage.getItem.mockImplementation(() => {
            throw new Error('unavailable')
        })

        expect(readFoundAccountNames(storage).size).toBe(0)
    })

    test('never writes to storage', () => {
        const storage = storageOf({
            [quarantineKeyFor(STORE)]: quarantineOf({
                at: 1,
                raw: blobOf([{ id: 'a', name: 'Savings', keyPairId: 'key-a' }]),
            }),
            [snapshotKeyFor(STORE)]: snapshotOf(
                blobOf([{ id: 'b', name: 'Daily', keyPairId: 'key-b' }]),
            ),
        })

        readFoundAccountNames(storage)

        expect(storage.setItem).not.toHaveBeenCalled()
        expect(storage.removeItem).not.toHaveBeenCalled()
    })
})
