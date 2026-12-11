/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    findSwallowedErrors,
    isExcludedNativeFile,
    maskCommentsAndStrings,
    nativeMigrationFiles,
} from '../shared/swallowed-errors.js'
import { createRunner, withScratch } from './helpers.js'

const RULE = 'lanekeep/rules/no-swallowed-native-migration-errors.ts'
const WORKSPACE = 'pnpm-workspace.yaml'
const IOS = 'apps/mobile/native-modules/migration/ios'
const ANDROID = 'apps/mobile/native-modules/migration/android/src/main/java/x'

const fixture = (name: string): string =>
    readFileSync(
        join(import.meta.dirname, 'fixtures/swallowed-errors', name),
        'utf8',
    )

const BAD_SWIFT = fixture('swallow.bad.swift')
const BAD_KOTLIN = fixture('swallow.bad.kt')

const lineKinds = (text: string, language: 'swift' | 'kotlin') =>
    findSwallowedErrors(text, language).map(({ line, kind }) => ({
        line,
        kind,
    }))

describe('findSwallowedErrors', () => {
    it('reports each Swift swallow and its kind', () => {
        expect(lineKinds(BAD_SWIFT, 'swift')).toEqual([
            { line: 4, kind: 'try-optional' },
            { line: 9, kind: 'empty-catch' },
            { line: 13, kind: 'empty-catch' },
            { line: 19, kind: 'empty-catch' },
            { line: 23, kind: 'catch-returns-empty' },
            { line: 27, kind: 'catch-returns-empty' },
            { line: 31, kind: 'catch-returns-empty' },
            { line: 36, kind: 'try-optional' },
            { line: 40, kind: 'missing-reason' },
        ])
    })

    it('reports each Kotlin swallow and its kind', () => {
        expect(lineKinds(BAD_KOTLIN, 'kotlin')).toEqual([
            { line: 4, kind: 'empty-catch' },
            { line: 8, kind: 'catch-returns-empty' },
            { line: 11, kind: 'catch-returns-empty' },
            { line: 14, kind: 'catch-returns-empty' },
            { line: 17, kind: 'or-empty-on-read' },
            { line: 19, kind: 'or-empty-on-read' },
            { line: 21, kind: 'or-empty-on-read' },
            { line: 23, kind: 'or-empty-on-read' },
            { line: 26, kind: 'missing-reason' },
        ])
    })

    it('reports nothing for Swift that handles the failure, marks it, or only mentions it', () => {
        expect(
            findSwallowedErrors(fixture('swallow.good.swift'), 'swift'),
        ).toEqual([])
    })

    it('reports nothing for Kotlin that handles the failure, marks it, or only mentions it', () => {
        expect(
            findSwallowedErrors(fixture('swallow.good.kt'), 'kotlin'),
        ).toEqual([])
    })

    it('reports a finding at the 1-based column of the pattern', () => {
        const [first] = findSwallowedErrors(BAD_SWIFT, 'swift')

        expect(first).toEqual({ line: 4, column: 17, kind: 'try-optional' })
    })

    it('does not read try? as Kotlin code or .orEmpty() as Swift code', () => {
        expect(findSwallowedErrors('val a = try? b', 'kotlin')).toEqual([])
        expect(
            findSwallowedErrors('let a = readX().orEmpty()', 'swift'),
        ).toEqual([])
    })
})

describe('findSwallowedErrors markers', () => {
    it('reads a marked line the same with CRLF endings as with LF', () => {
        const text =
            'let a = try? readX() // allow-swallow: optional\nlet b = 1\n'

        expect(findSwallowedErrors(text, 'swift')).toEqual([])
        expect(
            findSwallowedErrors(text.replace(/\n/g, '\r\n'), 'swift'),
        ).toEqual([])
    })

    it('still reports a swallow whose marker text sits inside a string literal', () => {
        const text = 'let s = "// allow-swallow: x"; let v = try? readX()\n'

        expect(findSwallowedErrors(text, 'swift')).toEqual([
            { line: 1, column: 40, kind: 'try-optional' },
        ])
    })
})

describe('maskCommentsAndStrings', () => {
    it('keeps length and newlines while blanking comments and string contents', () => {
        const text = [
            '// try? one',
            'let a = "try? two" /* try? \n three */ + #"try? "four" "#',
            'val b = """',
            'try? five',
            '"""',
            "val c = '\"'",
        ].join('\n')

        const masked = maskCommentsAndStrings(text)

        expect(masked).toHaveLength(text.length)
        expect(masked.split('\n').map(line => line.length)).toEqual(
            text.split('\n').map(line => line.length),
        )
        expect(masked).not.toContain('try?')
        expect(masked).toContain(`let a = "${' '.repeat(8)}"`)
        expect(masked).toContain("val c = ' '")
    })
})

describe('isExcludedNativeFile', () => {
    it.each([
        ['ios/KeychainFixture.swift', true],
        ['ios/FixtureCrypto.swift', true],
        ['ios/MigrationSimulator.swift', true],
        ['android/src/main/java/x/MigrationSimulator.kt', true],
        ['android/src/main/java/x/fixtures/FixturesPeraDb.kt', true],
        ['ios/__tests__/A.swift', true],
        ['ios/AccountsBuilder.swift', false],
        ['android/src/main/java/x/builder/LegacyDataBuilder.kt', false],
    ])('%s -> %s', (path, expected) => {
        expect(isExcludedNativeFile(path)).toBe(expected)
    })
})

describe('nativeMigrationFiles', () => {
    it('walks both native roots, keeping source files and dropping the excluded ones', () => {
        const tree: Record<string, string[]> = {
            [IOS]: ['A.swift', 'KeychainFixture.swift', 'Pod.podspec', 'sub/'],
            [`${IOS}/sub`]: ['B.swift'],
            'apps/mobile/native-modules/migration/android/src/main': ['java/'],
            'apps/mobile/native-modules/migration/android/src/main/java': [
                'C.kt',
                'fixtures/',
            ],
            'apps/mobile/native-modules/migration/android/src/main/java/fixtures':
                ['D.kt'],
        }

        const files = nativeMigrationFiles(dir => tree[dir])

        expect(files).toEqual([
            {
                path: 'apps/mobile/native-modules/migration/android/src/main/java/C.kt',
                language: 'kotlin',
            },
            { path: `${IOS}/A.swift`, language: 'swift' },
            { path: `${IOS}/sub/B.swift`, language: 'swift' },
        ])
    })
})

describe('pera/no-swallowed-native-migration-errors', () => {
    it('reports the in-scope native files at the fixture lines and nothing else', async () => {
        const files = {
            [WORKSPACE]: 'packages:\n  - packages/*\n',
            [`${IOS}/Bad.swift`]: BAD_SWIFT,
            [`${ANDROID}/Bad.kt`]: BAD_KOTLIN,
            [`${IOS}/KeychainFixture.swift`]: BAD_SWIFT,
            [`${IOS}/MigrationSimulator.swift`]: BAD_SWIFT,
            [`${ANDROID}/fixtures/Bad.kt`]: BAD_KOTLIN,
            'apps/mobile/native-modules/age-gate/ios/Bad.swift': BAD_SWIFT,
            'apps/mobile/native-modules/migration/android/src/test/Bad.kt':
                BAD_KOTLIN,
        }

        const found = await withScratch(files, async dir => {
            const runner = await createRunner(RULE, `${dir}/${WORKSPACE}`)
            try {
                const violations = await runner.run()
                return violations.map(
                    v => `${v.file.slice(dir.length + 1)}:${v.line}`,
                )
            } finally {
                await runner.dispose()
            }
        })

        const swiftLines = [4, 9, 13, 19, 23, 27, 31, 36, 40]
        const kotlinLines = [4, 8, 11, 14, 17, 19, 21, 23, 26]
        expect([...found].sort()).toEqual(
            [
                ...swiftLines.map(line => `${IOS}/Bad.swift:${line}`),
                ...kotlinLines.map(line => `${ANDROID}/Bad.kt:${line}`),
            ].sort(),
        )
    })
})
