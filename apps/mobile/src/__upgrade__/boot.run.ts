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

// One boot: the app's own bootstrap over the seeded stand-ins. It dumps what
// the app stored, then signs, so signing never counts as a boot change.

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { toError, type Nullable } from '@perawallet/wallet-core-shared'
import { initRuntime } from '../bootstrap/preReact'
import { useAppBootstrap } from '../useAppBootstrap'
import { writeSnapshot } from '../../../../tools/release-fixtures/snapshot'
import {
    BOOT_OUTPUT_FILE,
    BOOT_STATE_DIR,
    readBootRequest,
    type BootOutput,
    type SignCheck,
} from './bootContract'
import { probe } from './faults/probe'
import { runLegacyImport } from './legacyImport'
import { replayWrapper, runSignChecks } from './signing'
import { statementCount } from './standIns/expoSqlite'
import { writeSerial as keychainSerial } from './standIns/keychain'
import { isPera6Set } from './standIns/legacyMigration'
import { writeSerial as mmkvSerial } from './standIns/mmkv'
import { dumpSnapshot } from './standIns/snapshot'
import { requestsInFlight } from './upgrade.setup'

const POLL_MS = 50

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

const activity = (): number =>
    keychainSerial() + mmkvSerial() + statementCount()

// Timed by `performance.now()` because the run's `Date` is frozen.
const settle = async ({
    quietMs,
    timeoutMs,
}: {
    quietMs: number
    timeoutMs: number
}): Promise<void> => {
    const startedAt = performance.now()
    let lastActivity = performance.now()
    let last = activity()
    while (performance.now() - startedAt < timeoutMs) {
        await sleep(POLL_MS)
        const now = activity()
        if (now !== last || requestsInFlight() > 0) {
            last = now
            lastActivity = performance.now()
        } else if (performance.now() - lastActivity >= quietMs) return
    }
    throw new Error(`the boot did not settle within ${timeoutMs} ms`)
}

it('boots the current app from the seeded state', async () => {
    const request = readBootRequest()
    let initError: Nullable<string> = null
    let signed: SignCheck[] = []

    try {
        initRuntime()
        const { result } = renderHook(() => useAppBootstrap(), {
            wrapper: replayWrapper,
        })
        await waitFor(
            () => {
                if (result.current.initError !== null) {
                    initError = String(result.current.initError)
                    return
                }
                if (!result.current.bootstrapped) {
                    throw new Error('not bootstrapped')
                }
            },
            { timeout: 60_000, interval: POLL_MS },
        )
        if (initError === null && isPera6Set()) await runLegacyImport()
        await settle({ quietMs: 500, timeoutMs: 120_000 })
    } catch (error) {
        initError ??= toError(error).message
    } finally {
        probe.close()
        const state = dumpSnapshot()
        mkdirSync(request.outDir, { recursive: true })
        writeSnapshot(join(request.outDir, BOOT_STATE_DIR), state)
    }

    if (initError === null) {
        signed = await runSignChecks(
            request.signers,
            useAccountsStore.getState().accounts,
        )
    } else {
        signed = request.signers.map(target => ({
            target,
            outcome: 'failed' as const,
            reason: initError,
        }))
    }

    const output: BootOutput = {
        initError,
        events: probe.output().events,
        signed,
        probe: probe.output(),
    }
    writeFileSync(
        join(request.outDir, BOOT_OUTPUT_FILE),
        `${JSON.stringify(output)}\n`,
    )
    expect(true).toBe(true)
})
