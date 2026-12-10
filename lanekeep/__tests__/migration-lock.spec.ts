/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { describe, expect, it } from 'vitest'
import {
    LOCK_HEADER,
    appendLockLines,
    lockHash,
    lockKey,
    migrationFiles,
    parseMigrationLock,
} from '../shared/migration-lock.js'

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

const licence = (year: string): string =>
    `/*\n Copyright ${year} Pera Wallet, LDA\n Licensed under the Apache License, Version 2.0 (the "License");\n limitations under the License\n */`

describe('lockHash', () => {
    const body = "export const step = 'one'\n"

    it('is equal across a licence-year change', () => {
        const before = lockHash(`${licence('2022-2025')}\n\n${body}`)
        const after = lockHash(`${licence('2022-2026')}\n\n${body}`)

        expect(after).toBe(before)
    })

    it('is equal across a short-form licence header and none at all', () => {
        const short = `/*\n * Copyright (c) Pera Wallet. All rights reserved.\n */\n\n${body}`

        expect(lockHash(short)).toBe(lockHash(body))
    })

    it('reads CRLF as LF', () => {
        const unix = `${licence('2022-2026')}\n\n${body}`

        expect(lockHash(unix.replace(/\n/g, '\r\n'))).toBe(lockHash(unix))
    })

    it('differs when a byte of the body changes', () => {
        const base = `${licence('2022-2026')}\n\n${body}`

        expect(lockHash(base.replace('one', 'two'))).not.toBe(lockHash(base))
    })

    it('differs when a comment inside the body changes', () => {
        const base = `${licence('2022-2026')}\n\n${body}// keep\n`

        expect(lockHash(base.replace('keep', 'drop'))).not.toBe(lockHash(base))
    })

    it('keeps a leading comment that is not a licence', () => {
        const noted = `/* the step */\n${body}`

        expect(lockHash(noted)).not.toBe(lockHash(body))
    })

    it('does not strip a licence word that sits after the first comment', () => {
        const text = `/* a step */\n/* licence */\n${body}`

        expect(lockHash(text)).not.toBe(lockHash(`/* a step */\n${body}`))
    })
})

describe('parseMigrationLock', () => {
    it('numbers entries by line, skipping comments and blank lines', () => {
        const raw = `# header\n\nsqlite 0000_initial ${HASH_A}\nkeystore keystore-repairs/7 ${HASH_B}\nfixture a/b.json ${HASH_A}\n`

        const parsed = parseMigrationLock(raw)

        expect(parsed.malformed).toEqual([])
        expect(parsed.entries).toEqual([
            { kind: 'sqlite', id: '0000_initial', hash: HASH_A, line: 3 },
            {
                kind: 'keystore',
                id: 'keystore-repairs/7',
                hash: HASH_B,
                line: 4,
            },
            { kind: 'fixture', id: 'a/b.json', hash: HASH_A, line: 5 },
        ])
    })

    it.each([
        ['too few fields', `sqlite ${HASH_A}`],
        ['too many fields', `sqlite 0000_initial ${HASH_A} extra`],
        ['an unknown kind', `store 0000_initial ${HASH_A}`],
        ['a short hash', 'sqlite 0000_initial abc123'],
        ['an upper-case hash', `sqlite 0000_initial ${'A'.repeat(64)}`],
        ['a doubled space', `sqlite  0000_initial ${HASH_A}`],
    ])('reports %s as malformed', (_, line) => {
        const parsed = parseMigrationLock(`# top\n${line}\n`)

        expect(parsed.entries).toEqual([])
        expect(parsed.malformed).toEqual([{ line: 2, text: line }])
    })
})

describe('migrationFiles', () => {
    const tree: Record<string, string[]> = {
        'packages/database/src/migrations': [
            '0001_second.sql',
            '0000_initial.sql',
            'index.ts',
            'sql.d.ts',
            '__tests__/',
        ],
        'extensions/provider/src/keystore/migrations/preflight': [
            '0001-retire-hd-root-shadow.ts',
            'index.ts',
            '__tests__/',
        ],
        'extensions/provider/src/keystore/migrations/repairs': [
            '0007-relink-hd-entropy-by-derivation.ts',
            'index.ts',
            '__tests__/',
        ],
    }

    it('maps each migration file to its mechanism and id, ignoring registries and tests', () => {
        const files = migrationFiles(dir => tree[dir])

        expect(files.map(f => [f.mechanism, f.id, f.path].join(' | '))).toEqual(
            [
                'sqlite | 0000_initial | packages/database/src/migrations/0000_initial.sql',
                'sqlite | 0001_second | packages/database/src/migrations/0001_second.sql',
                'keystore | keystore-preflight/1 | extensions/provider/src/keystore/migrations/preflight/0001-retire-hd-root-shadow.ts',
                'keystore | keystore-repairs/7 | extensions/provider/src/keystore/migrations/repairs/0007-relink-hd-entropy-by-derivation.ts',
            ],
        )
    })

    it('yields nothing for a missing folder', () => {
        expect(migrationFiles(() => undefined)).toEqual([])
    })
})

describe('appendLockLines', () => {
    const initial = {
        kind: 'sqlite',
        id: '0000_initial',
        content: 'CREATE TABLE a;\n',
    } as const
    const second = {
        kind: 'sqlite',
        id: '0001_second',
        content: 'CREATE TABLE b;\n',
    } as const

    it('starts a new lock from the header', () => {
        const result = appendLockLines(undefined, [initial])

        expect(result).toEqual({
            ok: true,
            text: `${LOCK_HEADER}sqlite 0000_initial ${lockHash(initial.content)}\n`,
            added: [lockKey('sqlite', '0000_initial')],
        })
    })

    it('appends only the candidates that have no line, keeping the existing bytes', () => {
        const existing = `${LOCK_HEADER}# note\nsqlite 0000_initial ${lockHash(initial.content)}\n`

        const result = appendLockLines(existing, [initial, second])

        expect(result).toEqual({
            ok: true,
            text: `${existing}sqlite 0001_second ${lockHash(second.content)}\n`,
            added: ['sqlite 0001_second'],
        })
    })

    it('adds a newline before appending to a lock that lacks one', () => {
        const existing = `sqlite 0000_initial ${lockHash(initial.content)}`

        const result = appendLockLines(existing, [second])

        expect(result).toEqual({
            ok: true,
            text: `${existing}\nsqlite 0001_second ${lockHash(second.content)}\n`,
            added: ['sqlite 0001_second'],
        })
    })

    it('is a no-op when every candidate is locked with the same hash', () => {
        const existing = `sqlite 0000_initial ${lockHash(initial.content)}\n`

        const result = appendLockLines(existing, [initial])

        expect(result).toEqual({ ok: true, text: existing, added: [] })
    })

    it('refuses everything when a candidate is locked under a different hash', () => {
        const existing = `sqlite 0000_initial ${lockHash(initial.content)}\n`
        const edited = { ...initial, content: 'CREATE TABLE a (id text);\n' }

        const result = appendLockLines(existing, [edited, second])

        expect(result).toEqual({
            ok: false,
            changed: ['sqlite 0000_initial'],
        })
    })

    it('locks a fixture under its path', () => {
        const fixture = {
            kind: 'fixture',
            id: 'fixtures/v1.json',
            content: '{}\n',
        } as const

        const result = appendLockLines(undefined, [fixture])

        expect(result).toMatchObject({
            ok: true,
            added: ['fixture fixtures/v1.json'],
        })
    })
})
