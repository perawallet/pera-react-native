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

import { describe, expect, it, vi } from 'vitest'
import type { KeyValueObservation } from '../keyValueObservation'

vi.mock('expo-file-system', () => ({
    Directory: class {},
    File: class {},
    Paths: {},
}))
vi.mock('react-native-mmkv', () => ({ createMMKV: vi.fn() }))
vi.mock('@perawallet/wallet-core-accounts', () => ({
    reconcileAccountsAndKeys: vi.fn(),
    useAccountsStore: { getState: vi.fn() },
    whenAccountsHydrationSettled: vi.fn(),
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: vi.fn(),
}))
vi.mock('../../bootstrapSteps', () => ({ runBenchBootstrap: vi.fn() }))

const { PRESERVED_DEFAULT_EVENT, findKeyValueProblems } =
    await import('../keyValueObservation')

const observation = (
    overrides: Partial<KeyValueObservation>,
): KeyValueObservation => ({
    instanceId: 'keystore',
    truncation: {
        instanceId: 'keystore',
        bytesBefore: 4096,
        usedBytes: 300,
        bytesAfter: 288,
    },
    pairsBefore: 4,
    pairsAfter: 0,
    accountsBefore: 2,
    accountsAfter: 2,
    keysBefore: 3,
    keysAfter: 0,
    preservedCopies: 0,
    events: [],
    bootstrap: 'ok',
    reconcile: { foundAccounts: 0, keylessAccounts: 2 },
    ...overrides,
})

describe('findKeyValueProblems for the keystore', () => {
    it('passes an instance that read back empty with no copy', () => {
        expect(findKeyValueProblems(observation({}))).toEqual([])
    })

    it('fails when pairs survived', () => {
        expect(findKeyValueProblems(observation({ pairsAfter: 3 }))).toEqual([
            'keystore reads back 3 pairs, the doc says empty',
        ])
    })

    it('fails when a preserved copy appeared', () => {
        expect(
            findKeyValueProblems(observation({ preservedCopies: 1 })),
        ).toEqual(['keystore left 1 preserved copies, the doc says none'])
    })

    it('fails when the file was not shortened', () => {
        const unchanged = observation({}).truncation

        expect(
            findKeyValueProblems(
                observation({
                    truncation: { ...unchanged, bytesAfter: 4096 },
                }),
            ),
        ).toEqual(['the data file was not shortened'])
    })
})

describe('findKeyValueProblems for mmkv.default', () => {
    const healthy = observation({
        instanceId: 'mmkv.default',
        truncation: {
            instanceId: 'mmkv.default',
            bytesBefore: 4096,
            usedBytes: 900,
            bytesAfter: 888,
        },
        pairsAfter: 5,
        preservedCopies: 1,
        events: [PRESERVED_DEFAULT_EVENT],
    })

    it('passes an instance that kept pairs and left a copy and an event', () => {
        expect(findKeyValueProblems(healthy)).toEqual([])
    })

    it('fails without a preserved copy', () => {
        expect(
            findKeyValueProblems({ ...healthy, preservedCopies: 0 }),
        ).toEqual(['mmkv.default left no preserved copy'])
    })

    it('fails without the deferred/corrupt event', () => {
        expect(findKeyValueProblems({ ...healthy, events: [] })).toEqual([
            'mmkv.default reported no deferred/corrupt event',
        ])
    })

    it('fails when recovery kept nothing', () => {
        expect(findKeyValueProblems({ ...healthy, pairsAfter: 0 })).toEqual([
            'mmkv.default kept no pair after recovery',
        ])
    })
})

describe('findKeyValueProblems for another instance', () => {
    it('reports an id it has no claim for', () => {
        expect(
            findKeyValueProblems(observation({ instanceId: 'other' })),
        ).toEqual(['unknown instance other'])
    })
})
