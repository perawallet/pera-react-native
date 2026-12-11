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

import { beforeEach, describe, it, expect, vi } from 'vitest'
import type { MigrationService } from '@perawallet/wallet-extension-platform'
import { runMigration, type MigrationRunResult } from '../runMigration'
import { runMigrationSingleFlight } from '../runMigrationSingleFlight'
import type { MigrationRunOptions } from '../types'

vi.mock('../runMigration', () => ({ runMigration: vi.fn() }))

const migration = {} as MigrationService
const options = {} as MigrationRunOptions
const result = { completed: true } as MigrationRunResult

const deferred = () => {
    let settle = (_: MigrationRunResult) => {}
    let fail = (_: unknown) => {}
    const promise = new Promise<MigrationRunResult>((resolve, reject) => {
        settle = resolve
        fail = reject
    })
    return { promise, settle, fail }
}

describe('runMigrationSingleFlight', () => {
    beforeEach(() => {
        vi.mocked(runMigration).mockReset()
    })

    it('joins a run that is still in flight instead of starting a second one', async () => {
        const run = deferred()
        vi.mocked(runMigration).mockReturnValueOnce(run.promise)

        const first = runMigrationSingleFlight(migration, options)
        const second = runMigrationSingleFlight(migration, options)
        run.settle(result)

        await expect(first).resolves.toBe(result)
        await expect(second).resolves.toBe(result)
        expect(runMigration).toHaveBeenCalledTimes(1)
    })

    it('starts a new run once the previous one settled', async () => {
        vi.mocked(runMigration).mockResolvedValue(result)

        await runMigrationSingleFlight(migration, options)
        await runMigrationSingleFlight(migration, options)

        expect(runMigration).toHaveBeenCalledTimes(2)
    })

    it('starts a new run after the previous one rejected', async () => {
        const run = deferred()
        vi.mocked(runMigration).mockReturnValueOnce(run.promise)
        const first = runMigrationSingleFlight(migration, options)
        run.fail(new Error('boom'))
        await expect(first).rejects.toThrow('boom')

        vi.mocked(runMigration).mockResolvedValueOnce(result)
        await expect(
            runMigrationSingleFlight(migration, options),
        ).resolves.toBe(result)

        expect(runMigration).toHaveBeenCalledTimes(2)
    })
})
