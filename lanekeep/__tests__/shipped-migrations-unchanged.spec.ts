/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { LOCK_HEADER, lockHash } from '../shared/migration-lock.js'
import { REPO_ROOT, createRunner, withScratch } from './helpers.js'

const execFileAsync = promisify(execFile)

const RULE = 'lanekeep/rules/shipped-migrations-unchanged.ts'
const WORKSPACE = 'pnpm-workspace.yaml'
const LOCK = 'migrations.lock'
const SQL = 'packages/database/src/migrations'
const PREFLIGHT = 'extensions/provider/src/keystore/migrations/preflight'
const REPAIRS = 'extensions/provider/src/keystore/migrations/repairs'
const FIXTURE = 'fixtures/store-v1.json'
const TSX = join(REPO_ROOT, 'node_modules/.bin/tsx')
const LOCK_SCRIPT = join(REPO_ROOT, 'tools/lock-migrations.ts')

type Found = [file: string, line: number, message: string][]

const licence = (year: string): string =>
    `/*\n Copyright ${year} Pera Wallet, LDA\n Licensed under the Apache License, Version 2.0 (the "License");\n limitations under the License\n */\n\n`

const SQL_0 = 'CREATE TABLE `a` (`id` text NOT NULL);\n'
const SQL_1 = 'ALTER TABLE `a` ADD `b` text;\n'
const PRE_1 = `${licence('2022-2026')}export const preflightOne = 1\n`
const REPAIR_1 = `${licence('2022-2026')}export const repairOne = 1\n`
const FIXTURE_CONTENT = '{"version":1}\n'

const locked = (kind: string, id: string, content: string): string =>
    `${kind} ${id} ${lockHash(content)}`

const lockOf = (lines: string[]): string =>
    `${LOCK_HEADER}${lines.join('\n')}\n`

const lineOf = (lock: string, text: string): number => {
    const at = lock.split('\n').indexOf(text)
    if (at === -1) throw new Error(`no lock line ${text}`)
    return at + 1
}

const goodFiles = (): Record<string, string> => ({
    [WORKSPACE]: 'packages:\n  - packages/*\n',
    [`${SQL}/0000_initial.sql`]: SQL_0,
    [`${SQL}/0001_second.sql`]: SQL_1,
    [`${SQL}/index.ts`]: 'export const registry = {}\n',
    [`${PREFLIGHT}/0001-first.ts`]: PRE_1,
    [`${PREFLIGHT}/index.ts`]: 'export const steps = []\n',
    [`${REPAIRS}/0001-first.ts`]: REPAIR_1,
    [FIXTURE]: FIXTURE_CONTENT,
    [LOCK]: lockOf([
        locked('sqlite', '0000_initial', SQL_0),
        locked('sqlite', '0001_second', SQL_1),
        locked('keystore', 'keystore-preflight/1', PRE_1),
        locked('keystore', 'keystore-repairs/1', REPAIR_1),
        locked('fixture', FIXTURE, FIXTURE_CONTENT),
    ]),
})

const sorted = (found: Found): Found =>
    [...found].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1])

const check = (files: Record<string, string>): Promise<Found> =>
    withScratch(files, async dir => {
        const runner = await createRunner(RULE, `${dir}/${WORKSPACE}`)
        try {
            const violations = await runner.run()
            return violations.map(v => [
                v.file.slice(dir.length + 1),
                v.line,
                v.message,
            ])
        } finally {
            await runner.dispose()
        }
    })

const runLockScript = async (
    root: string,
    ...args: string[]
): Promise<{ code: number; output: string }> => {
    try {
        const { stdout } = await execFileAsync(TSX, [
            LOCK_SCRIPT,
            '--root',
            join(REPO_ROOT, root),
            ...args,
        ])
        return { code: 0, output: stdout }
    } catch (error) {
        const failed = error as {
            code?: number
            stdout?: string
            stderr?: string
        }
        return {
            code: failed.code ?? -1,
            output: `${failed.stdout ?? ''}${failed.stderr ?? ''}`,
        }
    }
}

describe('pera/shipped-migrations-unchanged', () => {
    it('reports nothing for a tree whose every migration and fixture is locked at its current content', async () => {
        const found = await check(goodFiles())

        expect(found).toEqual([])
    })

    it('reports each way the lock and the files can disagree', async () => {
        const editedSql = `${SQL_0}ALTER TABLE \`a\` ADD \`c\` text;\n`
        const editedRepair = REPAIR_1.replace('repairOne = 1', 'repairOne = 2')
        const editedFixture = '{"version":2}\n'
        const lockLines = [
            locked('sqlite', '0000_initial', SQL_0),
            locked('keystore', 'keystore-preflight/1', PRE_1),
            locked('keystore', 'keystore-repairs/1', REPAIR_1),
            locked('sqlite', '0002_gone', 'CREATE TABLE `gone`;\n'),
            locked('fixture', FIXTURE, FIXTURE_CONTENT),
            'sqlite 0003_broken nothex',
            locked('sqlite', '0000_initial', SQL_0),
        ]
        const lock = lockOf(lockLines)

        const found = await check({
            [WORKSPACE]: 'packages:\n  - packages/*\n',
            [`${SQL}/0000_initial.sql`]: editedSql,
            [`${SQL}/0001_second.sql`]: SQL_1,
            [`${PREFLIGHT}/0001-first.ts`]: PRE_1,
            [`${PREFLIGHT}/0001-other.ts`]: `${licence('2022-2026')}export const other = 1\n`,
            [`${REPAIRS}/0001-first.ts`]: editedRepair,
            [FIXTURE]: editedFixture,
            [LOCK]: lock,
        })

        expect(sorted(found)).toEqual(
            sorted([
                [
                    `${SQL}/0000_initial.sql`,
                    1,
                    `\`${SQL}/0000_initial.sql\` is a shipped migration (\`sqlite 0000_initial\` in migrations.lock) and its content changed; revert it and add a new migration that makes the change`,
                ],
                [
                    `${REPAIRS}/0001-first.ts`,
                    1,
                    `\`${REPAIRS}/0001-first.ts\` is a shipped migration (\`keystore keystore-repairs/1\` in migrations.lock) and its content changed; revert it and add a new migration that makes the change`,
                ],
                [
                    `${SQL}/0001_second.sql`,
                    1,
                    `\`${SQL}/0001_second.sql\` has no line in migrations.lock; run \`pnpm lock:migrations\``,
                ],
                [
                    `${PREFLIGHT}/0001-other.ts`,
                    1,
                    `\`${PREFLIGHT}/0001-other.ts\` and \`${PREFLIGHT}/0001-first.ts\` both run as \`keystore-preflight/1\`; renumber the newer one`,
                ],
                [
                    LOCK,
                    lineOf(lock, lockLines[3] ?? ''),
                    '`sqlite 0002_gone` is locked but no migration file runs under that id; a shipped migration is never deleted or renamed, so restore it',
                ],
                [
                    FIXTURE,
                    1,
                    `\`${FIXTURE}\` is a released-version fixture and its content changed; revert it and capture a new fixture set instead`,
                ],
                [
                    LOCK,
                    lineOf(lock, 'sqlite 0003_broken nothex'),
                    'migrations.lock line is not `<kind> <id> <sha256>`; fix or remove the line you added (a merge conflict marker counts), since lines already on the base branch never change',
                ],
                [
                    LOCK,
                    lock.split('\n').lastIndexOf(lockLines[0] ?? '') + 1,
                    `\`sqlite 0000_initial\` is locked twice (lines ${lock.split('\n').indexOf(lockLines[0] ?? '') + 1} and ${lock.split('\n').lastIndexOf(lockLines[0] ?? '') + 1}); remove the line you added, since lines already on the base branch never change`,
                ],
            ]),
        )
    })

    it('reports a deleted fixture on its lock line', async () => {
        const files = goodFiles()
        delete files[FIXTURE]

        const found = await check(files)

        expect(found).toEqual([
            [
                LOCK,
                lineOf(
                    files[LOCK] ?? '',
                    locked('fixture', FIXTURE, FIXTURE_CONTENT),
                ),
                `\`${FIXTURE}\` is a locked released-version fixture and no longer exists; restore it`,
            ],
        ])
    })

    it('reports a renamed migration as a deleted id plus an unlocked file', async () => {
        const files = goodFiles()
        delete files[`${SQL}/0001_second.sql`]
        files[`${SQL}/0001_renamed.sql`] = SQL_1

        const found = await check(files)

        expect(sorted(found)).toEqual(
            sorted([
                [
                    LOCK,
                    lineOf(
                        files[LOCK] ?? '',
                        locked('sqlite', '0001_second', SQL_1),
                    ),
                    '`sqlite 0001_second` is locked but no migration file runs under that id; a shipped migration is never deleted or renamed, so restore it',
                ],
                [
                    `${SQL}/0001_renamed.sql`,
                    1,
                    `\`${SQL}/0001_renamed.sql\` has no line in migrations.lock; run \`pnpm lock:migrations\``,
                ],
            ]),
        )
    })

    it('reports nothing for a licence-year change on a locked keystore file', async () => {
        const files = goodFiles()
        files[`${REPAIRS}/0001-first.ts`] = REPAIR_1.replace(
            '2022-2026',
            '2022-2027',
        )

        const found = await check(files)

        expect(found).toEqual([])
    })

    it('reports nothing for a CRLF checkout of locked files', async () => {
        const files = goodFiles()
        files[`${SQL}/0000_initial.sql`] = SQL_0.replace(/\n/g, '\r\n')
        files[`${PREFLIGHT}/0001-first.ts`] = PRE_1.replace(/\n/g, '\r\n')

        const found = await check(files)

        expect(found).toEqual([])
    })

    it('reports a single finding on pnpm-workspace.yaml when the lock is missing', async () => {
        const files = goodFiles()
        delete files[LOCK]

        const found = await check(files)

        expect(found).toEqual([
            [
                WORKSPACE,
                1,
                'migrations.lock is missing beside pnpm-workspace.yaml; restore it from the base branch',
            ],
        ])
    })

    it('sees a migration added after a first run on a warm cache', async () => {
        await withScratch(goodFiles(), async dir => {
            const runner = await createRunner(RULE, `${dir}/${WORKSPACE}`)
            try {
                const first = await runner.run()
                await writeFile(
                    join(REPO_ROOT, dir, SQL, '0002_third.sql'),
                    'CREATE TABLE `c`;\n',
                )

                const second = await runner.run()

                expect(first).toEqual([])
                expect(second.map(v => v.message)).toEqual([
                    `\`${SQL}/0002_third.sql\` has no line in migrations.lock; run \`pnpm lock:migrations\``,
                ])
            } finally {
                await runner.dispose()
            }
        })
    })

    it('fails an unlocked migration until pnpm lock:migrations adds it, and the script refuses an edit', async () => {
        await withScratch(goodFiles(), async dir => {
            const root = join(REPO_ROOT, dir)
            const added = join(root, SQL, '0002_third.sql')
            await writeFile(added, 'CREATE TABLE `c`;\n')
            const runner = await createRunner(RULE, `${dir}/${WORKSPACE}`)
            try {
                const before = await runner.run()
                const locking = await runLockScript(dir)
                const after = await runner.run()

                expect(before).toHaveLength(1)
                expect(locking).toEqual({
                    code: 0,
                    output: 'locked sqlite 0002_third\n',
                })
                expect(after).toEqual([])

                const lockBefore = await readFile(join(root, LOCK), 'utf8')
                await writeFile(added, 'CREATE TABLE `c` (`id` text);\n')
                const relocking = await runLockScript(dir)

                expect(relocking.code).toBe(1)
                expect(relocking.output).toContain('sqlite 0002_third')
                expect(await readFile(join(root, LOCK), 'utf8')).toBe(
                    lockBefore,
                )
            } finally {
                await runner.dispose()
            }
        })
    })

    it('locks a fixture when the script is given its path', async () => {
        const files = goodFiles()
        files['fixtures/store-v2.json'] = '{"version":2}\n'

        await withScratch(files, async dir => {
            const locking = await runLockScript(
                dir,
                '--fixture',
                'fixtures/store-v2.json',
            )

            expect(locking).toEqual({
                code: 0,
                output: 'locked fixture fixtures/store-v2.json\n',
            })
            const lock = await readFile(join(REPO_ROOT, dir, LOCK), 'utf8')
            expect(lock).toContain(
                locked('fixture', 'fixtures/store-v2.json', '{"version":2}\n'),
            )
        })
    })

    it('refuses a fixture path that is missing, escapes the root or has no value, and writes nothing', async () => {
        const files = goodFiles()
        files['fixtures/ok.json'] = '{}\n'

        await withScratch(files, async dir => {
            const lockBefore = await readFile(
                join(REPO_ROOT, dir, LOCK),
                'utf8',
            )

            const missing = await runLockScript(dir, '--fixture', 'nope.json')
            const escaping = await runLockScript(
                dir,
                '--fixture',
                '../outside.json',
            )
            const spaced = await runLockScript(dir, '--fixture', 'a b.json')
            const empty = await runLockScript(dir, '--fixture')

            expect([
                missing.code,
                escaping.code,
                spaced.code,
                empty.code,
            ]).toEqual([2, 2, 2, 2])
            expect(await readFile(join(REPO_ROOT, dir, LOCK), 'utf8')).toBe(
                lockBefore,
            )
        })
    })
})
