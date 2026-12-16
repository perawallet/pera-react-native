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

import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readSnapshot } from '../../release-fixtures/snapshot'
import { summarizeSnapshot } from '../summary'

const SETS_ROOT = resolve(import.meta.dirname, '../../../release-fixtures')

describe('summarizeSnapshot', () => {
    const summary = summarizeSnapshot(
        readSnapshot(resolve(SETS_ROOT, 'v8.0.0/ios/mix')),
    )
    const signable = (kind: string) =>
        summary.accounts.filter(account => account.kind === kind)

    it('marks HD and algo25 accounts signable', () => {
        expect(signable('hd').map(account => account.canSign)).toEqual([true])
        expect(signable('algo25').map(account => account.canSign)).toEqual([
            true,
        ])
    })

    it('marks the joint account signable through its HD member', () => {
        expect(signable('joint').map(account => account.canSign)).toEqual([
            true,
        ])
    })

    it('does not mark Ledger or watch accounts signable', () => {
        expect(signable('ledger').map(account => account.canSign)).toEqual([
            false,
        ])
        expect(signable('watch').map(account => account.canSign)).toEqual([
            false,
        ])
    })

    it('lists the passkey record and the records holding secrets', () => {
        expect(summary.passkeyIds).toHaveLength(1)
        expect(summary.secretIds).toEqual(
            expect.arrayContaining(summary.passkeyIds),
        )
        expect(summary.accounts).toHaveLength(5)
    })

    it('holds no signable account for a watch-only set', () => {
        const watch = summarizeSnapshot(
            readSnapshot(resolve(SETS_ROOT, 'v8.0.0/ios/watch')),
        )

        expect(watch.accounts.some(account => account.canSign)).toBe(false)
        expect(watch.passkeyIds).toEqual([])
    })
})
