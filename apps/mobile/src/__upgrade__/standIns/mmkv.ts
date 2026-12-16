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

import type { Optional } from '@perawallet/wallet-core-shared'
import type { MmkvValue } from '../../../../../tools/release-fixtures/drivers/contract'
import { standInHooks } from './hooks'
import { seedSnapshot } from './seed'

type Stored = string | number | boolean | Uint8Array
type Listener = (key: string) => void

const DEFAULT_ID = 'mmkv.default'

const fromRecorded = (value: MmkvValue): Stored =>
    typeof value === 'object'
        ? new Uint8Array(Buffer.from(value.$base64, 'base64'))
        : value

const toRecorded = (value: Stored): MmkvValue =>
    value instanceof Uint8Array
        ? { $base64: Buffer.from(value).toString('base64') }
        : value

// One keyspace per instance id, as in real MMKV: two instances with the same id
// see each other's writes, and different ids never do.
const instances = new Map<string, Map<string, Stored>>()
for (const [id, entries] of Object.entries(seedSnapshot().mmkv)) {
    instances.set(
        id,
        new Map(
            Object.entries(entries).map(([key, value]) => [
                key,
                fromRecorded(value),
            ]),
        ),
    )
}
const listeners = new Map<string, Set<Listener>>()
let serial = 0

/** Grows with every committed write, so a stop is only taken after a change. */
export const writeSerial = (): number => serial

export const mmkvState = (): Record<string, Record<string, MmkvValue>> => {
    const state: Record<string, Record<string, MmkvValue>> = {}
    for (const [id, entries] of instances) {
        state[id] = Object.fromEntries(
            Array.from(entries, ([key, value]) => [key, toRecorded(value)]),
        )
    }
    return state
}

const toStored = (value: unknown): Stored => {
    if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    ) {
        return value
    }
    if (value instanceof ArrayBuffer) {
        return new Uint8Array(value.slice(0))
    }
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(
            value.buffer.slice(
                value.byteOffset,
                value.byteOffset + value.byteLength,
            ),
        )
    }
    throw new Error(`MMKV cannot store a ${typeof value}`)
}

export const createMMKV = (config?: { id?: string; mode?: string }) => {
    const id = config?.id ?? DEFAULT_ID
    let store = instances.get(id)
    if (store === undefined) {
        store = new Map()
        instances.set(id, store)
    }
    const entries = store
    const subscribers = listeners.get(id) ?? new Set<Listener>()
    listeners.set(id, subscribers)

    const changed = (key: string): void => {
        for (const listener of subscribers) listener(key)
    }
    const read = <T extends Stored>(key: string, type: string): Optional<T> => {
        const value = entries.get(key)
        // eslint-disable-next-line valid-typeof
        return typeof value === type ? (value as T) : undefined
    }
    const remove = (key: string): boolean => {
        if (!entries.has(key)) return false
        standInHooks.beforeWrite({
            store: 'mmkv',
            instance: id,
            key,
            op: 'remove',
        })
        entries.delete(key)
        serial += 1
        changed(key)
        return true
    }

    return {
        id,
        set(key: string, value: unknown): void {
            const stored = toStored(value)
            standInHooks.beforeWrite({
                store: 'mmkv',
                instance: id,
                key,
                op: 'set',
            })
            entries.set(key, stored)
            serial += 1
            changed(key)
        },
        getString: (key: string) => read<string>(key, 'string'),
        getNumber: (key: string) => read<number>(key, 'number'),
        getBoolean: (key: string) => read<boolean>(key, 'boolean'),
        getBuffer(key: string): Optional<ArrayBuffer> {
            const value = entries.get(key)
            return value instanceof Uint8Array
                ? (value.slice().buffer as ArrayBuffer)
                : undefined
        },
        contains: (key: string) => entries.has(key),
        remove,
        delete: remove,
        getAllKeys: () => Array.from(entries.keys()),
        clearAll(): void {
            for (const key of Array.from(entries.keys())) remove(key)
        },
        trim(): void {},
        addOnValueChangedListener(listener: Listener) {
            subscribers.add(listener)
            return { remove: () => subscribers.delete(listener) }
        },
    }
}
