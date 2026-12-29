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
    BackupItemStatus,
    BackupItemType,
    createEmptySyncState,
    type SyncItemState,
    type SyncState,
} from '../../models'
import { mergeSyncState } from '../mergeSyncState'

const item = (overrides: Partial<SyncItemState> = {}): SyncItemState => ({
    type: BackupItemType.ACCOUNT,
    status: BackupItemStatus.ACTIVE,
    knownVer: 1,
    baseVer: 1,
    isDirty: false,
    lastRemoteHash: 'r1',
    localContentHash: 'h1',
    ...overrides,
})
const stateOf = (
    items: Record<string, SyncItemState>,
    overrides: Partial<SyncState> = {},
): SyncState => ({ ...createEmptySyncState('b'), items, ...overrides })

const base = stateOf({ X: item() })
const synced = { knownVer: 2, baseVer: 2, lastRemoteHash: 'r2' }

describe('mergeSyncState', () => {
    it.each([
        ['a hold', { pendingImport: true }],
        ['a delete waiting for a retry', { pendingDelete: true }],
        ['a finished delete', { status: BackupItemStatus.IGNORED }],
    ])(
        'keeps %s another page saved, on an item this run left alone or synced',
        (_name, choice) => {
            const stored = stateOf({ X: item(choice) })

            for (const ours of [{}, synced]) {
                const merged = mergeSyncState({
                    base,
                    stored,
                    next: stateOf({ X: item(ours) }),
                })
                expect(merged?.items.X).toEqual(item({ ...ours, ...choice }))
            }
        },
    )

    it('keeps a choice made in this page over a sync in the other', () => {
        const merged = mergeSyncState({
            base,
            stored: stateOf({ X: item(synced) }),
            next: stateOf({ X: item({ pendingDelete: true }) }),
        })

        expect(merged?.items.X).toEqual(
            item({ ...synced, pendingDelete: true }),
        )
    })

    it('lets go of a hold the other page cleared', () => {
        const held = stateOf({ X: item({ pendingImport: true }) })

        const merged = mergeSyncState({
            base: held,
            stored: stateOf({ X: item({ pendingImport: false }) }),
            next: held,
        })

        expect(merged?.items.X.pendingImport).toBe(false)
    })

    it.each([
        ['drops', synced, false],
        ['keeps', {}, true],
    ])(
        '%s the note of an import over a watch account, by the version kept',
        (_name, ours, isKept) => {
            const merged = mergeSyncState({
                base,
                stored: stateOf({
                    X: item({ isDirty: true, isImportedOverWatch: true }),
                }),
                next: stateOf({ X: item({ localContentHash: 'h2', ...ours }) }),
            })

            expect(merged?.items.X.isImportedOverWatch === true).toBe(isKept)
        },
    )

    it('takes items the other page added or forgot, and the later cursor', () => {
        const merged = mergeSyncState({
            base,
            stored: stateOf({ Y: item() }, { lastSyncedSeq: 9 }),
            next: stateOf({ X: item(), Z: item() }, { lastSyncedSeq: 5 }),
        })

        expect(Object.keys(merged?.items ?? {}).sort()).toEqual(['Y', 'Z'])
        expect(merged?.lastSyncedSeq).toBe(9)
    })

    it('saves nothing once the other page turned the backup off or replaced it', () => {
        const next = stateOf({ X: item() })

        expect(mergeSyncState({ base, stored: null, next })).toBeNull()
        expect(
            mergeSyncState({ base, stored: createEmptySyncState('new'), next }),
        ).toBeNull()
    })

    it('saves a first sync, which had nothing stored', () => {
        const next = stateOf({ X: item() })

        expect(mergeSyncState({ base: null, stored: null, next })).toBe(next)
    })
})
