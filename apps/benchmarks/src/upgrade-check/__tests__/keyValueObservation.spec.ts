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

const { preservedFileEvent, findKeyValueProblems } =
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
    pairsAfter: 3,
    accountsBefore: 2,
    accountsAfter: 2,
    keysBefore: 3,
    keysAfter: 2,
    preservedCopies: 1,
    events: [preservedFileEvent('keystore')],
    bootstrap: 'ok',
    reconcile: { foundAccounts: 0, keylessAccounts: 2 },
    ...overrides,
})

describe.each(['keystore', 'mmkv.default'])(
    'findKeyValueProblems for %s',
    instanceId => {
        const healthy = observation({
            instanceId,
            events: [preservedFileEvent(instanceId)],
        })

        it('passes when only the torn record is missing', () => {
            expect(findKeyValueProblems(healthy)).toEqual([])
        })

        it('fails when more than the torn record is missing', () => {
            expect(
                findKeyValueProblems({
                    ...healthy,
                    pairsAfter: 2,
                    keysAfter: 1,
                }),
            ).toEqual([
                `${instanceId} read back 2 of 4 pairs`,
                '1 of 3 keys came back',
            ])
        })

        it('fails without a preserved copy', () => {
            expect(
                findKeyValueProblems({ ...healthy, preservedCopies: 0 }),
            ).toEqual([`${instanceId} left no preserved copy`])
        })

        it('fails without the deferred/corrupt event', () => {
            expect(findKeyValueProblems({ ...healthy, events: [] })).toEqual([
                `${instanceId} reported no deferred/corrupt event`,
            ])
        })

        it('fails when the file was not shortened', () => {
            expect(
                findKeyValueProblems({
                    ...healthy,
                    truncation: { ...healthy.truncation, bytesAfter: 4096 },
                }),
            ).toEqual(['the data file was not shortened'])
        })
    },
)

describe('findKeyValueProblems for another instance', () => {
    it('reports an id it has no claim for', () => {
        expect(
            findKeyValueProblems(observation({ instanceId: 'other' })),
        ).toEqual(['unknown instance other'])
    })
})
