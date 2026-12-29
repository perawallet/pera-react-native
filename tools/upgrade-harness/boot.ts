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

// Everything one boot needs, shared by the replay and the fault runs so neither imports the other.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    BOOT_OUTPUT_FILE,
    BOOT_REQUEST_ENV,
    BOOT_STATE_DIR,
} from '../../apps/mobile/src/__upgrade__/bootContract.js'
import type {
    BootOutput,
    BootRequest,
    SignTarget,
} from '../../apps/mobile/src/__upgrade__/bootContract.js'
import type { FaultReadReason } from '../../apps/mobile/src/__upgrade__/faults/contract.js'
import type {
    BrokenMigrationName,
    KnownBugName,
    SourcePatchName,
} from '../../apps/mobile/src/__upgrade__/faults/knownBugs.js'
import { readSnapshot } from '../release-fixtures/snapshot.js'
import type { BootResult } from './invariants.js'
import type { UpgradeFixtureSet } from './sets.js'
import type { UpgradeSummary } from './summary.js'

const MOBILE_ROOT = join(resolve(import.meta.dirname, '../..'), 'apps/mobile')
const STDERR_TAIL_CHARS = 2048

export interface ReplayOptions {
    setsRoots: string[]
    setFilter: Nullable<string>
    concurrency: number
    faults: boolean
    readReasons: FaultReadReason[]
    knownBug: Nullable<KnownBugName>
    breakName: Nullable<BrokenMigrationName>
    pointFilter: Nullable<string>
    reportPath: Nullable<string>
}

/** What every boot of one invocation shares. */
export interface RunContext {
    workDir: string
    clockEpochMs: number
}

const tail = (text: string): string => text.slice(-STDERR_TAIL_CHARS)

/** One vitest process; its output is whatever it wrote into `request.outDir`. */
export const runBoot = async (request: BootRequest): Promise<BootResult> => {
    mkdirSync(request.outDir, { recursive: true })
    const requestPath = join(request.outDir, 'request.json')
    writeFileSync(requestPath, JSON.stringify(request))
    const stderr: string[] = []
    const code = await new Promise<number | null>(resolveExit => {
        const child = spawn(
            'pnpm',
            ['exec', 'vitest', 'run', '--config', 'vitest.upgrade.config.ts'],
            {
                cwd: MOBILE_ROOT,
                env: { ...process.env, [BOOT_REQUEST_ENV]: requestPath },
            },
        )
        child.stdout.on('data', (chunk: Buffer) =>
            stderr.push(chunk.toString()),
        )
        child.stderr.on('data', (chunk: Buffer) =>
            stderr.push(chunk.toString()),
        )
        child.on('close', resolveExit)
    })
    const outputPath = join(request.outDir, BOOT_OUTPUT_FILE)
    const statePath = join(request.outDir, BOOT_STATE_DIR)
    const output: BootOutput = existsSync(outputPath)
        ? (JSON.parse(readFileSync(outputPath, 'utf8')) as BootOutput)
        : {
              initError: `the boot process exited with ${code}: ${tail(stderr.join(''))}`,
              events: [],
              signed: [],
              probe: { points: [], firedAtEvent: null, events: [] },
          }
    const state = readSnapshot(
        existsSync(statePath) ? statePath : (request.seedDir ?? request.setDir),
    )
    return { request, state, output }
}

export const signersOf = (summary: UpgradeSummary): SignTarget[] => [
    ...summary.accounts
        .filter(account => account.canSign)
        .map(account => ({
            subject: 'account' as const,
            address: account.address,
            kind: account.kind,
        })),
    ...summary.passkeyIds.map(credentialId => ({
        subject: 'passkey' as const,
        credentialId,
    })),
]

export const bootRequestFor = (input: {
    set: UpgradeFixtureSet
    context: RunContext
    name: string
    seedDir: Nullable<string>
    signers: SignTarget[]
    probe: BootRequest['probe']
    patch: Nullable<SourcePatchName>
}): BootRequest => ({
    setId: input.set.id,
    platform: input.set.platform,
    setDir: input.set.dir,
    seedDir: input.seedDir,
    outDir: join(
        input.context.workDir,
        input.set.id.replaceAll('/', '_'),
        input.name,
    ),
    signers: input.signers,
    probe: input.probe,
    clockEpochMs: input.context.clockEpochMs,
    patch: input.patch,
})

export const mapWithConcurrency = async <T, R>(
    items: readonly T[],
    limit: number,
    run: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
    const results: R[] = new Array<R>(items.length)
    let next = 0
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const index = next++
            results[index] = await run(items[index] as T, index)
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, worker),
    )
    return results
}
