/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import {
    MIGRATION_LOCK_FILE,
    lockHash,
    lockKey,
    migrationFiles,
    parseMigrationLock,
} from '../shared/migration-lock.js'
import type { LockEntry } from '../shared/migration-lock.js'
import { dirOf, join } from '../shared/workspace.js'

interface Finding {
    file: string
    line: number
    message: string
}

export default defineRule({
    id: 'pera/shipped-migrations-unchanged',
    severity: 'error',
    card: {
        message:
            'a shipped migration changed, or a migration has no line in migrations.lock',
        remediation:
            'A shipped migration never changes: revert the edit and make the change in a new migration with the next number in its folder, then run `pnpm lock:migrations`. Never edit or remove a line of migrations.lock that is on the base branch; CI accepts additions only. A line you added on this branch can be fixed or removed.',
        examples: {
            bad: "edit packages/database/src/migrations/0003_add_is_frozen.sql after 'sqlite 0003_add_is_frozen <hash>' is locked",
            good: 'add 0029_<name>.sql, then run pnpm lock:migrations',
        },
    },
    language: 'yaml',
    gates: { pathMatches: ['**/pnpm-workspace.yaml'] },
    query: '(stream) @file',
    check(ctx, m) {
        if (m.file === undefined) return
        const wsPath = ctx.filePath
        const base = dirOf(wsPath)
        const lockPath = join(base, MIGRATION_LOCK_FILE)
        const lockRaw = ctx.readFile(lockPath)
        const found: Finding[] = []
        const atFile = (path: string, message: string): void => {
            found.push({ file: join(base, path), line: 1, message })
        }
        const atLock = (line: number, message: string): void => {
            found.push({ file: lockPath, line, message })
        }

        if (lockRaw === undefined) {
            found.push({
                file: wsPath,
                line: 1,
                message: `${MIGRATION_LOCK_FILE} is missing beside pnpm-workspace.yaml; restore it from the base branch`,
            })
        } else {
            const parsed = parseMigrationLock(lockRaw)
            for (const { line } of parsed.malformed) {
                atLock(
                    line,
                    `${MIGRATION_LOCK_FILE} line is not \`<kind> <id> <sha256>\`; fix or remove the line you added (a merge conflict marker counts), since lines already on the base branch never change`,
                )
            }
            const locked = new Map<string, LockEntry>()
            for (const entry of parsed.entries) {
                const key = lockKey(entry.kind, entry.id)
                const first = locked.get(key)
                if (first !== undefined) {
                    atLock(
                        entry.line,
                        `\`${key}\` is locked twice (lines ${first.line} and ${entry.line}); remove the line you added, since lines already on the base branch never change`,
                    )
                } else {
                    locked.set(key, entry)
                }
            }

            const seen = new Map<string, string>()
            for (const file of migrationFiles(dir =>
                ctx.listDir(join(base, dir)),
            )) {
                const key = lockKey(file.mechanism, file.id)
                const other = seen.get(key)
                if (other !== undefined) {
                    atFile(
                        file.path,
                        `\`${file.path}\` and \`${other}\` both run as \`${file.id}\`; renumber the newer one`,
                    )
                    continue
                }
                seen.set(key, file.path)
                const entry = locked.get(key)
                if (entry === undefined) {
                    atFile(
                        file.path,
                        `\`${file.path}\` has no line in ${MIGRATION_LOCK_FILE}; run \`pnpm lock:migrations\``,
                    )
                    continue
                }
                const content = ctx.readFile(join(base, file.path)) ?? ''
                if (lockHash(content) !== entry.hash) {
                    atFile(
                        file.path,
                        `\`${file.path}\` is a shipped migration (\`${key}\` in ${MIGRATION_LOCK_FILE}) and its content changed; revert it and add a new migration that makes the change`,
                    )
                }
            }

            for (const [key, entry] of locked) {
                if (entry.kind === 'fixture') {
                    const content = ctx.readFile(join(base, entry.id))
                    if (content === undefined) {
                        atLock(
                            entry.line,
                            `\`${entry.id}\` is a locked released-version fixture and no longer exists; restore it`,
                        )
                    } else if (lockHash(content) !== entry.hash) {
                        atFile(
                            entry.id,
                            `\`${entry.id}\` is a released-version fixture and its content changed; revert it and capture a new fixture set instead`,
                        )
                    }
                } else if (!seen.has(key)) {
                    atLock(
                        entry.line,
                        `\`${key}\` is locked but no migration file runs under that id; a shipped migration is never deleted or renamed, so restore it`,
                    )
                }
            }
        }

        for (const finding of found) {
            // A fact's own `file` is the anchor, so the reported file travels as `path`.
            ctx.emitFact({
                kind: 'violation',
                path: finding.file,
                line: finding.line,
                column: 1,
                message: finding.message,
            })
        }
    },
    reduce(ctx) {
        for (const fact of ctx.facts('violation')) {
            ctx.report(
                {
                    file: String(fact.path),
                    line: Number(fact.line),
                    column: Number(fact.column),
                },
                String(fact.message),
            )
        }
    },
})
