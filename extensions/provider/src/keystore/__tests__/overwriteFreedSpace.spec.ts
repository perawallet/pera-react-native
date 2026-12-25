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
    overwriteFreedSpace,
    type FreedSpaceStore,
} from '../overwriteFreedSpace'

const PAGE = 16_384

/**
 * MMKV's file handling: every write appends, a write that doesn't fit moves
 * the live records to the front and grows the file, and `trim` skips a
 * one-page file and never clears what is behind the live records.
 */
const mmkvFile = () => {
    let file = '.'.repeat(PAGE)
    let size = 0
    const live = new Map<string, string>()

    const writeAt = (at: number, text: string) => {
        file = file.slice(0, at) + text + file.slice(at + text.length)
    }
    const writeBack = () => {
        const records = [...live].map(([key, value]) => key + value).join('')
        writeAt(0, records)
        size = records.length
    }
    const append = (text: string) => {
        if (size + text.length >= file.length) {
            writeBack()
            while (size + text.length >= file.length) {
                file += '.'.repeat(file.length)
            }
        }
        writeAt(size, text)
        size += text.length
    }

    const store: FreedSpaceStore = {
        get size() {
            return size
        },
        set: (key, value) => {
            append(key + value)
            live.set(key, value)
        },
        remove: key => {
            if (live.delete(key)) append(key)
        },
        trim: () => {
            if (file.length <= PAGE) return
            writeBack()
            while (file.length > PAGE && file.length > size * 2) {
                file = file.slice(0, file.length / 2)
            }
        },
    }
    return { store, live, bytes: () => file }
}

describe('overwriteFreedSpace', () => {
    it.each([
        ['a one-page file', 200],
        ['a larger file', 30_000],
    ])('leaves only live records in %s', (_name, recordLength) => {
        const { store, live, bytes } = mmkvFile()
        store.set('kept-1', 'a'.repeat(recordLength))
        store.set('kept-2', 'b'.repeat(recordLength))
        store.set('removed', 'REMOVED-VALUE')
        store.remove('removed')
        store.trim()
        expect(bytes().includes('REMOVED-VALUE')).toBe(true)

        overwriteFreedSpace(store)

        expect(bytes().includes('REMOVED-VALUE')).toBe(false)
        expect([...live.keys()]).toEqual(['kept-1', 'kept-2'])
    })

    it('removes the filler when the write fails', () => {
        const { store, live } = mmkvFile()
        store.set('kept', 'a')
        const failing = {
            ...store,
            size: store.size,
            set: (key: string, value: string) => {
                store.set(key, value)
                throw new Error('disk full')
            },
        }

        expect(() => overwriteFreedSpace(failing)).toThrow('disk full')

        expect([...live.keys()]).toEqual(['kept'])
    })
})
