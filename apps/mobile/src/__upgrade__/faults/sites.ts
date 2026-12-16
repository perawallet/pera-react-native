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

// Shared by the boot (inside vitest) and the orchestrator, so it imports only
// node built-ins.

import { fileURLToPath } from 'node:url'
import { relative, sep } from 'node:path'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { FaultReadReason } from './contract'

export type WriteLocation =
    | { store: 'mmkv'; instance: string; key: string; op: 'set' | 'remove' }
    | { store: 'keychain'; service: string; op: 'set' | 'reset' }
    | { store: 'sqlite'; file: string; statement: string }

/** Codes `keychainFault.ts` maps to the reason. */
export const KEYCHAIN_FAULT_CODES: Record<FaultReadReason, string> = {
    locked: '-25308',
    unavailable: '-34018',
    corrupt: '-26275',
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
// No `/` or `-`: a path or a package name never reads as a key.
const LONG_RUN = /[A-Za-z0-9+=]{40,}/g

/** Replaces the parts of a key that differ per fixture or per run with `<id>`. */
export const keyShape = (key: string): string =>
    key.replace(UUID, '<id>').replace(LONG_RUN, '<id>')

export const writeSite = (location: WriteLocation): string => {
    switch (location.store) {
        case 'mmkv': {
            return `mmkv/${location.instance}/${keyShape(location.key)}:${location.op}`
        }
        case 'keychain': {
            return `keychain/${keyShape(location.service)}:${location.op}`
        }
        case 'sqlite': {
            return `sqlite/${location.file}/${location.statement}`
        }
    }
}

export const keychainReadSite = (service: string): string =>
    `keychain/${keyShape(service)}:read`

const NAME =
    String.raw`("[^"]+"|` + '`[^`]+`' + String.raw`|\[[^\]]+\]|[\w$.]+)`
const IF_EXISTS = String.raw`(?:IF\s+(?:NOT\s+)?EXISTS\s+)?`
const STATEMENTS: [string, RegExp][] = [
    [
        'INSERT',
        new RegExp(String.raw`^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+${NAME}`, 'i'),
    ],
    ['UPDATE', new RegExp(String.raw`^UPDATE\s+(?:OR\s+\w+\s+)?${NAME}`, 'i')],
    ['DELETE', new RegExp(String.raw`^DELETE\s+FROM\s+${NAME}`, 'i')],
    ['REPLACE', new RegExp(String.raw`^REPLACE\s+INTO\s+${NAME}`, 'i')],
    [
        'CREATE',
        new RegExp(
            String.raw`^CREATE\s+(?:(?:UNIQUE|TEMP|TEMPORARY|VIRTUAL)\s+)*(?:TABLE|INDEX|VIEW|TRIGGER)\s+${IF_EXISTS}${NAME}`,
            'i',
        ),
    ],
    [
        'DROP',
        new RegExp(
            String.raw`^DROP\s+(?:TABLE|INDEX|VIEW|TRIGGER)\s+${IF_EXISTS}${NAME}`,
            'i',
        ),
    ],
    ['ALTER', new RegExp(String.raw`^ALTER\s+TABLE\s+${NAME}`, 'i')],
]

const withoutLeadingComments = (sql: string): string => {
    let rest = sql.trimStart()
    for (;;) {
        if (rest.startsWith('--')) {
            const end = rest.indexOf('\n')
            rest = end === -1 ? '' : rest.slice(end + 1).trimStart()
        } else if (rest.startsWith('/*')) {
            const end = rest.indexOf('*/')
            rest = end === -1 ? '' : rest.slice(end + 2).trimStart()
        } else {
            return rest
        }
    }
}

/** `<VERB> <object>` of the first statement when it writes; null otherwise. */
export const sqlStatementShape = (sql: string): Nullable<string> => {
    const first = withoutLeadingComments(sql)
    for (const [verb, pattern] of STATEMENTS) {
        const match = pattern.exec(first)
        if (match !== null) {
            return `${verb} ${match[1]!.replace(/^["`[]|["`\]]$/g, '')}`
        }
    }
    return null
}

const FRAME = /^\s*at (?:async )?(?:(.*?) \()?(.+?):(\d+):\d+\)?\s*$/
// The probe and the kit's read constructors sit between the migration and the call that matters.
const SKIPPED = [
    'apps/mobile/src/__upgrade__/',
    'packages/shared/src/migration/',
]

const toRepoPath = (file: string, repoRoot: string): Nullable<string> => {
    const clean = (
        file.startsWith('file://') ? fileURLToPath(file) : file
    ).replace(/\?.*$/, '')
    const repoPath = relative(repoRoot, clean).split(sep).join('/')
    if (repoPath.startsWith('..') || repoPath === clean) return null
    if (repoPath.split('/').includes('node_modules')) return null
    if (SKIPPED.some(prefix => repoPath.startsWith(prefix))) return null
    return repoPath
}

/** The innermost three repo frames of a V8 stack, the innermost as `frame`, and every repo file on it. */
export const callPath = (
    stack: string,
    repoRoot: string,
): { site: string; frame: string; repoFiles: string[] } => {
    const frames: { path: string; line: string; name: string }[] = []
    for (const line of stack.split('\n')) {
        const match = FRAME.exec(line)
        if (match === null) continue
        const repoPath = toRepoPath(match[2]!, repoRoot)
        if (repoPath === null) continue
        frames.push({
            path: repoPath,
            line: match[3]!,
            name: match[1] ?? '<anonymous>',
        })
    }
    if (frames.length === 0)
        return { site: 'unknown', frame: 'unknown', repoFiles: [] }
    const [innermost] = frames
    return {
        site: frames
            .slice(0, 3)
            .map(frame => `${frame.path}:${frame.line}`)
            .join(' < '),
        frame: `${innermost!.path}:${innermost!.line} (${innermost!.name})`,
        repoFiles: [...new Set(frames.map(frame => frame.path))],
    }
}
