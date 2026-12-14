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

import { describe, it, expect, vi } from 'vitest'
import { resetSyncCursors } from '@perawallet/wallet-core-background'
import { databaseRecovery } from '../databaseRecovery'

vi.mock('@perawallet/wallet-core-background', () => ({
    resetSyncCursors: vi.fn(),
}))

describe('databaseRecovery', () => {
    describe('isRecoverable', () => {
        it('recovers a failure the migration itself raised', () => {
            const error = new Error(
                'UNIQUE constraint failed: assets_node.asset_id',
            )

            expect(databaseRecovery.isRecoverable(error)).toBe(true)
        })

        it.each([
            'database disk image is malformed',
            'database or disk is full',
        ])('does not clear the cache for "%s"', message => {
            expect(databaseRecovery.isRecoverable(new Error(message))).toBe(
                false,
            )
        })
    })

    describe('onReset', () => {
        it('resets the sync cursors so the wiped rows are fetched again', async () => {
            await databaseRecovery.onReset('0042_example')

            expect(resetSyncCursors).toHaveBeenCalledOnce()
        })
    })
})
