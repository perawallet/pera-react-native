/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import {
    SWALLOW_MESSAGES,
    findSwallowedErrors,
    nativeMigrationFiles,
} from '../shared/swallowed-errors.js'
import { dirOf, join } from '../shared/workspace.js'

export default defineRule({
    id: 'pera/no-swallowed-native-migration-errors',
    severity: 'error',
    card: {
        message:
            'native migration code swallows an error, so a failed read can pass for nothing there',
        remediation:
            'Return `.failed(reason)` (Kotlin `failedRead(place, e)`) or rethrow. A read that is genuinely optional takes `// allow-swallow: <why>` on the same line, with the reason spelled out.',
        examples: {
            bad: 'let blob = try? keychain.read(key)',
            good: 'try? decode(row) // allow-swallow: an unparseable row is counted in skipped',
        },
    },
    language: 'yaml',
    gates: { pathMatches: ['**/pnpm-workspace.yaml'] },
    query: '(stream) @file',
    check(ctx, m) {
        if (m.file === undefined) return
        const base = dirOf(ctx.filePath)
        for (const { path, language } of nativeMigrationFiles(dir =>
            ctx.listDir(join(base, dir)),
        )) {
            const full = join(base, path)
            const text = ctx.readFile(full)
            if (text === undefined) continue
            for (const finding of findSwallowedErrors(text, language)) {
                ctx.emitFact({
                    kind: 'violation',
                    path: full,
                    line: finding.line,
                    column: finding.column,
                    message: SWALLOW_MESSAGES[finding.kind],
                })
            }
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
