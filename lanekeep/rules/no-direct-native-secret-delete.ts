/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import { nativeMigrationFiles } from '../shared/native-migration-source.js'
import {
    NATIVE_DELETE_MESSAGES,
    findNativeSecretDeletes,
} from '../shared/native-secret-deletes.js'
import { dirOf, join } from '../shared/workspace.js'

export default defineRule({
    id: 'pera/no-direct-native-secret-delete',
    severity: 'error',
    card: {
        message:
            'native migration code deletes secret material outside the wiper the verified-delete gate drives',
        remediation:
            'Delete only inside `LegacyDataWiper`, through an entry point whose first parameter is `proved: Int`, called from `LegacyMigrationModule` with `proved`.',
        examples: {
            bad: 'SecItemDelete(query as CFDictionary) // in AccountsBuilder.swift',
            good: 'try LegacyDataWiper().wipeMigrated(proved: proved, secrets: secrets, storeLocations: locations)',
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
            const fileName = path.slice(path.lastIndexOf('/') + 1)
            for (const finding of findNativeSecretDeletes(
                text,
                language,
                fileName,
            )) {
                ctx.emitFact({
                    kind: 'violation',
                    path: full,
                    line: finding.line,
                    column: finding.column,
                    message: NATIVE_DELETE_MESSAGES[finding.kind],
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
