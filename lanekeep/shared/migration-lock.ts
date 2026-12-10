/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { sha256Hex } from './sha256.js'

// Rules run inside lanekeep's own runtime, so nothing here imports node:*; the
// lock script and the rule share this one module and cannot disagree on a hash.

export const MIGRATION_LOCK_FILE = 'migrations.lock'

export const LOCK_HEADER = `# Content hashes of every shipped migration and released-version fixture.
#
#   <mechanism> <migrationId> <sha256>     mechanism: sqlite | keystore
#   fixture <path> <sha256>
#
# Append-only. Add lines with \`pnpm lock:migrations\`; never edit or remove one.
`

export type LockKind = 'sqlite' | 'keystore' | 'fixture'

const LOCK_KINDS: readonly string[] = ['sqlite', 'keystore', 'fixture']

export interface LockEntry {
    readonly kind: LockKind
    readonly id: string
    readonly hash: string
    /** 1-based line in migrations.lock. */
    readonly line: number
}

export interface MalformedLockLine {
    readonly line: number
    readonly text: string
}

export interface ParsedLock {
    readonly entries: readonly LockEntry[]
    readonly malformed: readonly MalformedLockLine[]
}

const HASH = /^[0-9a-f]{64}$/

export const parseMigrationLock = (raw: string): ParsedLock => {
    const entries: LockEntry[] = []
    const malformed: MalformedLockLine[] = []
    const lines = raw.split('\n')
    for (let i = 0; i < lines.length; i++) {
        const text = (lines[i] ?? '').replace(/\r$/, '')
        if (text.trim() === '' || text.startsWith('#')) continue
        const fields = text.split(' ')
        const [kind, id, hash] = fields
        if (
            fields.length !== 3 ||
            kind === undefined ||
            !LOCK_KINDS.includes(kind) ||
            id === undefined ||
            id === '' ||
            hash === undefined ||
            !HASH.test(hash)
        ) {
            malformed.push({ line: i + 1, text })
            continue
        }
        entries.push({ kind: kind as LockKind, id, hash, line: i + 1 })
    }
    return { entries, malformed }
}

export const lockKey = (kind: LockKind, id: string): string => `${kind} ${id}`

const LICENCE_COMMENT = /copyright|licen[cs]e/i

/**
 * SHA-256 of a file's text with CRLF read as LF and a leading licence block
 * comment dropped. The year bump `pnpm lint:fix` applies to every header must
 * not read as an edit to a shipped migration.
 */
export const lockHash = (content: string): string => {
    let text = content.replace(/\r\n/g, '\n')
    if (text.startsWith('/*')) {
        const end = text.indexOf('*/')
        if (end !== -1 && LICENCE_COMMENT.test(text.slice(0, end))) {
            text = text.slice(end + 2).replace(/^(?:[ \t]*\n)+/, '')
        }
    }
    return sha256Hex(text)
}

export interface LockedMigrationDir {
    readonly mechanism: 'sqlite' | 'keystore'
    readonly dir: string
    idOf(fileName: string): string | undefined
}

const keystoreStep =
    (folder: string) =>
    (fileName: string): string | undefined => {
        const number = /^(\d{4})-.+\.ts$/.exec(fileName)?.[1]
        return number === undefined
            ? undefined
            : `keystore-${folder}/${Number(number)}`
    }

export const LOCKED_MIGRATION_DIRS: readonly LockedMigrationDir[] = [
    {
        mechanism: 'sqlite',
        dir: 'packages/database/src/migrations',
        idOf: fileName => /^(\d{4}_.+)\.sql$/.exec(fileName)?.[1],
    },
    {
        mechanism: 'keystore',
        dir: 'extensions/provider/src/keystore/migrations/preflight',
        idOf: keystoreStep('preflight'),
    },
    {
        mechanism: 'keystore',
        dir: 'extensions/provider/src/keystore/migrations/repairs',
        idOf: keystoreStep('repairs'),
    },
]

export interface MigrationFile {
    readonly mechanism: 'sqlite' | 'keystore'
    readonly id: string
    /** Relative to the directory that holds migrations.lock. */
    readonly path: string
}

export const migrationFiles = (
    listDir: (dir: string) => readonly string[] | undefined,
): MigrationFile[] => {
    const found: MigrationFile[] = []
    for (const { mechanism, dir, idOf } of LOCKED_MIGRATION_DIRS) {
        const names = [...(listDir(dir) ?? [])]
            // listDir marks a directory with a trailing slash.
            .filter(name => !name.endsWith('/'))
            .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        for (const name of names) {
            const id = idOf(name)
            if (id !== undefined) {
                found.push({ mechanism, id, path: `${dir}/${name}` })
            }
        }
    }
    return found
}

export interface LockCandidate {
    readonly kind: LockKind
    readonly id: string
    readonly content: string
}

export type LockAppend =
    | {
          readonly ok: true
          readonly text: string
          readonly added: readonly string[]
      }
    | { readonly ok: false; readonly changed: readonly string[] }

/**
 * The lock text with a line appended for each candidate not yet locked. A
 * candidate locked under a different hash refuses the whole append, so
 * re-running the script after an edit cannot re-lock the edit.
 */
export const appendLockLines = (
    raw: string | undefined,
    candidates: readonly LockCandidate[],
): LockAppend => {
    const base = raw ?? LOCK_HEADER
    const locked = new Map<string, string>()
    for (const entry of parseMigrationLock(base).entries) {
        const key = lockKey(entry.kind, entry.id)
        if (!locked.has(key)) locked.set(key, entry.hash)
    }
    const added: string[] = []
    const lines: string[] = []
    const changed: string[] = []
    for (const { kind, id, content } of candidates) {
        const key = lockKey(kind, id)
        const hash = lockHash(content)
        const existing = locked.get(key)
        if (existing === undefined) {
            locked.set(key, hash)
            added.push(key)
            lines.push(`${key} ${hash}`)
        } else if (existing !== hash && !added.includes(key)) {
            changed.push(key)
        }
    }
    if (changed.length > 0) return { ok: false, changed }
    if (lines.length === 0) return { ok: true, text: base, added }
    const separator = base === '' || base.endsWith('\n') ? '' : '\n'
    return {
        ok: true,
        text: `${base}${separator}${lines.join('\n')}\n`,
        added,
    }
}
