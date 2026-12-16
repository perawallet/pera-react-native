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

import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Nullable, ReadResult } from '@perawallet/wallet-core-shared'
import { readBootRequest } from '../bootContract'
import type {
    InjectionKind,
    InjectionPoint,
    PointScope,
    ProbeOutput,
    ProbeRequest,
    RecordedMigrationEvent,
    StopState,
} from './contract'
import {
    isMigrationCode,
    loadMigrationScope,
    type MigrationScope,
} from './migrationScope'
import {
    callPath,
    keychainReadSite,
    KEYCHAIN_FAULT_CODES,
    writeSite,
    type WriteLocation,
} from './sites'

export interface ProbeDeps {
    repoRoot: string
    scope: MigrationScope
    stack: () => string
    /** Grows with every committed write across MMKV, Keychain and SQLite. */
    writeSerial: () => number
    captureStop: (index: number) => StopState
}

export interface Probe {
    atRead<T>(result: ReadResult<T>): ReadResult<T>
    beforeKeychainRead(service: string): void
    beforeWrite(location: WriteLocation): void
    atAwait<T>(site: string, value: T): T
    recordEvent(event: RecordedMigrationEvent): void
    close(): void
    output(): ProbeOutput
}

export const createProbe = (request: ProbeRequest, deps: ProbeDeps): Probe => {
    const points = new Map<string, InjectionPoint>()
    const events: RecordedMigrationEvent[] = []
    let isClosed = false
    let firedAtEvent: Nullable<number> = null
    let lastStopSerial = deps.writeSerial()
    let stopsTaken = 0
    let currentStop: Nullable<StopState> = null

    const hasFired = () => firedAtEvent !== null

    const hit = (
        kind: InjectionKind,
        site: string,
        callSite: ReturnType<typeof callPath>,
    ): InjectionPoint => {
        const key = `${kind}|${site}`
        const existing = points.get(key)
        if (existing !== undefined) {
            existing.occurrences += 1
            return existing
        }
        const scope: PointScope = callSite.repoFiles.some(file =>
            isMigrationCode(deps.scope, file),
        )
            ? 'migration'
            : 'boot'
        const point: InjectionPoint = {
            kind,
            site,
            scope,
            frame: callSite.frame,
            occurrences: 1,
            eventsBefore: events.length,
            stop: null,
        }
        points.set(key, point)
        return point
    }

    const fire = () => {
        firedAtEvent = events.length
    }

    const keychainError = (code: string) =>
        Object.assign(new Error('Keychain fault'), { code })

    return {
        atRead(result) {
            if (isClosed) return result
            const call = callPath(deps.stack(), deps.repoRoot)
            hit('read', call.site, call)
            const { fault } = request
            if (
                fault?.kind === 'read' &&
                fault.site === call.site &&
                !hasFired()
            ) {
                fire()
                return { status: 'failed', reason: fault.reason }
            }
            return result
        },

        beforeKeychainRead(service) {
            if (isClosed) return
            const site = keychainReadSite(service)
            hit('keychain-read', site, callPath(deps.stack(), deps.repoRoot))
            const { fault } = request
            if (fault?.kind === 'keychain-read' && fault.site === site) {
                if (!hasFired()) fire()
                throw keychainError(KEYCHAIN_FAULT_CODES[fault.reason])
            }
        },

        beforeWrite(location) {
            if (isClosed) return
            const site = writeSite(location)
            hit('write', site, callPath(deps.stack(), deps.repoRoot))
            const { fault } = request
            if (fault?.kind !== 'write' || fault.site !== site || hasFired()) {
                return
            }
            fire()
            switch (location.store) {
                case 'keychain': {
                    throw keychainError(KEYCHAIN_FAULT_CODES.locked)
                }
                case 'sqlite': {
                    throw new Error('database or disk is full')
                }
                case 'mmkv': {
                    throw new Error('MMKV write failed')
                }
            }
        },

        atAwait(site, value) {
            if (isClosed) return value
            const before = points.get(`await|${site}`)
            const point = hit(
                'await',
                site,
                callPath(deps.stack(), deps.repoRoot),
            )
            if (before === undefined && request.dumpStops) {
                const serial = deps.writeSerial()
                if (serial !== lastStopSerial) {
                    currentStop = deps.captureStop(stopsTaken++)
                    lastStopSerial = serial
                }
                point.stop = currentStop
            }
            return value
        },

        recordEvent(event) {
            if (!isClosed) events.push(event)
        },

        close() {
            isClosed = true
        },

        output() {
            return { points: [...points.values()], firedAtEvent, events }
        },
    }
}

type StandInProbeDeps = Pick<ProbeDeps, 'writeSerial'> & {
    captureStopState: (dir: string) => void
}

let standIns: Nullable<StandInProbeDeps> = null

/** The stand-ins read the boot request when they load, so only `probe.setup.ts` imports them and hands them over. */
export const bindStandIns = (bound: StandInProbeDeps): void => {
    standIns = bound
}

const repoRootOfThisFile = (): string =>
    resolve(fileURLToPath(import.meta.url), '../../../../../..')

const realProbe = (): Probe => {
    if (standIns === null) throw new Error('bindStandIns was not called')
    const bound = standIns
    const request = readBootRequest()
    const repoRoot = repoRootOfThisFile()
    return createProbe(request.probe, {
        repoRoot,
        scope: loadMigrationScope(repoRoot),
        stack: () => new Error().stack ?? '',
        writeSerial: bound.writeSerial,
        captureStop: index => {
            const dir = join(request.outDir, 'stops', String(index))
            bound.captureStopState(dir)
            return { dir }
        },
    })
}

let instance: Nullable<Probe> = null
const current = (): Probe => (instance ??= realProbe())

export const probe: Probe = {
    atRead: result => current().atRead(result),
    beforeKeychainRead: service => current().beforeKeychainRead(service),
    beforeWrite: location => current().beforeWrite(location),
    atAwait: (site, value) => current().atAwait(site, value),
    recordEvent: event => current().recordEvent(event),
    close: () => current().close(),
    output: () => current().output(),
}
