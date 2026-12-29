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

import { createMMKV } from 'react-native-mmkv'
import {
    getStoreRegistry,
    setMigrationOutcomeSink,
} from '@perawallet/wallet-core-shared'
import { RNKeyValueStorageService } from '../services/key-value-storage'

const nativeIntegrity = vi.hoisted(() => ({
    current: null as {
        preserveIfDamaged: (
            id: string,
            isRemembered: boolean,
        ) => { status: string }
        forgetDamage?: (id: string) => void
        discardPreserved: (id: string) => void
    } | null,
    order: [] as string[],
}))

vi.mock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
        name === 'PeraKeyValueIntegrity' ? nativeIntegrity.current : null,
}))

vi.mock('react-native-mmkv', () => {
    const createMMKV = vi.fn(() => {
        nativeIntegrity.order.push('createMMKV')
        const store = new Map<string, string>()
        return {
            getString(key: string) {
                return store.get(key) ?? undefined
            },
            set(key: string, value: string) {
                store.set(key, String(value))
            },
            remove(key: string) {
                return store.delete(key)
            },
            getAllKeys() {
                return Array.from(store.keys())
            },
            trim: vi.fn(),
        }
    })
    return { createMMKV }
})

describe('RNKeyValueStorageService', () => {
    beforeEach(() => {
        nativeIntegrity.current = null
        nativeIntegrity.order = []
        vi.mocked(createMMKV).mockClear()
    })

    it('get/set item and JSON helpers', () => {
        const kv = new RNKeyValueStorageService()
        expect(kv.getItem('k')).toBeNull()
        kv.setItem('k', 'v')
        expect(kv.getItem('k')).toBe('v')

        kv.setJSON('obj', { a: 1 })
        const obj = kv.getJSON<{ a: number }>('obj')
        expect(obj?.a).toBe(1)

        kv.removeItem('k')
        expect(kv.getItem('k')).toBeNull()
    })

    it('should handle invalid JSON gracefully', () => {
        const kv = new RNKeyValueStorageService()

        // Set invalid JSON manually by mocking the underlying storage
        kv.mmkv.set('invalid-json', '{invalid json}')

        // getJSON should return null for invalid JSON
        const result = kv.getJSON('invalid-json')
        expect(result).toBeNull()
    })

    it('should return null for non-existent JSON keys', () => {
        const kv = new RNKeyValueStorageService()

        const result = kv.getJSON('non-existent-key')
        expect(result).toBeNull()
    })

    it('trim() compacts the underlying MMKV store', () => {
        const kv = new RNKeyValueStorageService()

        kv.trim()

        expect(kv.mmkv.trim).toHaveBeenCalledTimes(1)
    })

    describe('opening the default file', () => {
        const sink = vi.fn()
        const useNative = (status: string) => {
            nativeIntegrity.current = {
                preserveIfDamaged: vi.fn((id: string) => {
                    nativeIntegrity.order.push(`check:${id}`)
                    return { status }
                }),
                discardPreserved: vi.fn(),
            }
            return nativeIntegrity.current
        }

        beforeEach(() => {
            // Drains what earlier tests left buffered.
            setMigrationOutcomeSink(() => {})
            sink.mockClear()
            setMigrationOutcomeSink(sink)
        })

        afterEach(() => {
            setMigrationOutcomeSink(null)
        })

        it('checks the file before opening it, with recovery on', () => {
            useNative('intact')

            new RNKeyValueStorageService()

            expect(nativeIntegrity.order).toEqual([
                'check:mmkv.default',
                'createMMKV',
            ])
            expect(createMMKV).toHaveBeenCalledExactlyOnceWith({
                id: 'mmkv.default',
                recoveryStrategy: 'recover-on-error',
            })
        })

        it('reports a damaged file that was copied aside', () => {
            useNative('preserved')

            new RNKeyValueStorageService()

            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'key-value-file/mmkv.default',
                operation: 'run',
                outcome: 'deferred',
                reason: 'corrupt',
            })
        })

        it('reports a failed copy and still opens the file', () => {
            nativeIntegrity.current = {
                preserveIfDamaged: () => {
                    throw new Error('copy failed')
                },
                discardPreserved: vi.fn(),
            }

            const kv = new RNKeyValueStorageService()

            expect(kv.mmkv).toBeDefined()
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'key-value-file/mmkv.default',
                operation: 'run',
                outcome: 'failed',
                reason: 'write-failed',
            })
        })

        it.each([['intact'], ['absent'], ['an unknown status']])(
            'reports nothing for %s',
            status => {
                useNative(status)

                new RNKeyValueStorageService()

                expect(sink).not.toHaveBeenCalled()
            },
        )

        it('reports nothing when the native module is missing', () => {
            new RNKeyValueStorageService()

            expect(createMMKV).toHaveBeenCalledOnce()
            expect(sink).not.toHaveBeenCalled()
        })

        it('has the native check remember the damage until it is forgotten', () => {
            const native = {
                ...useNative('preserved'),
                forgetDamage: vi.fn(),
            }
            nativeIntegrity.current = native

            new RNKeyValueStorageService()

            expect(native.preserveIfDamaged).toHaveBeenCalledExactlyOnceWith(
                'mmkv.default',
                true,
            )
            expect(native.forgetDamage).toHaveBeenCalledExactlyOnceWith(
                'mmkv.default',
            )
        })

        it('still opens when the damage cannot be forgotten', () => {
            nativeIntegrity.current = {
                ...useNative('preserved'),
                forgetDamage: () => {
                    throw new Error('busy')
                },
            }

            expect(() => new RNKeyValueStorageService()).not.toThrow()
        })

        it('removes the preserved copies when all data is reset', () => {
            const native = useNative('intact')
            const entry = getStoreRegistry().find(
                store => store.name === 'key-value-file-preserved',
            )

            entry?.clearStorage()

            expect(native.discardPreserved).toHaveBeenCalledExactlyOnceWith(
                'mmkv.default',
            )
        })
    })
})
