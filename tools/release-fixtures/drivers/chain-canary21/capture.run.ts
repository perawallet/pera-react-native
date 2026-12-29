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

// Runs inside the release tag: boots the app's own bootstrap, creates the
// scenario's accounts and writes what the stand-ins recorded. A seeded run
// creates none: it records what this release makes of an older one's state.

import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { initRuntime } from '../../src/bootstrap/preReact'
import { useAppBootstrap } from '../../src/useAppBootstrap'
import {
    RUN_DATABASE_FILE,
    RUN_OUTPUT_FILE,
    readCaptureRequest,
} from '../contract'
import type { RunOutput } from '../contract'
import { requestsInFlight, unhandledRequests } from './capture.setup'
import { captureWrapper, createScenarioAccounts } from './scenarioAccounts'
import { changeCount, closeAllDatabases } from './standIns/expoSqlite'
import { recordedOutput, writeCount } from './standIns/recorder'

const POLL_MS = 50

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

/**
 * Waits until no request is in flight and nothing was written to MMKV, the
 * Keychain or SQLite for `quietMs`. Timed by `performance.now()` because the
 * run's `Date` is frozen.
 */
export const settle = async ({
    quietMs,
    timeoutMs,
}: {
    quietMs: number
    timeoutMs: number
}): Promise<void> => {
    const startedAt = performance.now()
    let lastActivity = performance.now()
    let lastWrites = writeCount() + changeCount()
    while (performance.now() - startedAt < timeoutMs) {
        await sleep(POLL_MS)
        const writes = writeCount() + changeCount()
        if (writes !== lastWrites || requestsInFlight() > 0) {
            lastWrites = writes
            lastActivity = performance.now()
        } else if (performance.now() - lastActivity >= quietMs) {
            return
        }
    }
    throw new Error(`the run did not settle within ${timeoutMs} ms`)
}

it('captures the scenario', async () => {
    const request = readCaptureRequest()

    initRuntime()
    const { result } = renderHook(() => useAppBootstrap(), {
        wrapper: captureWrapper,
    })
    await waitFor(
        () => {
            if (result.current.initError !== null) {
                throw new Error(`bootstrap failed: ${result.current.initError}`)
            }
            if (!result.current.bootstrapped)
                throw new Error('not bootstrapped')
        },
        { timeout: 60_000, interval: POLL_MS },
    )

    if (request.seedDir === undefined) await createScenarioAccounts(request)
    await settle({ quietMs: 500, timeoutMs: 120_000 })
    closeAllDatabases()

    mkdirSync(request.outDir, { recursive: true })
    const output: RunOutput = { ...recordedOutput(), unhandledRequests }
    writeFileSync(
        join(request.outDir, RUN_OUTPUT_FILE),
        `${JSON.stringify(output)}\n`,
    )
    copyFileSync(
        join(request.outDir, 'sqlite', 'pera.db'),
        join(request.outDir, RUN_DATABASE_FILE),
    )
})
