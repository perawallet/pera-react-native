/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    maskCommentsAndStrings,
    nativeMigrationFiles,
} from '../shared/native-migration-source.js'
import {
    NATIVE_DELETE_ALLOWLIST,
    enclosingFunctionName,
    findNativeSecretDeletes,
} from '../shared/native-secret-deletes.js'
import { REPO_ROOT, createRunner, withScratch } from './helpers.js'

const RULE = 'lanekeep/rules/no-direct-native-secret-delete.ts'
const WORKSPACE = 'pnpm-workspace.yaml'
const IOS = 'apps/mobile/native-modules/migration/ios'
const ANDROID = 'apps/mobile/native-modules/migration/android/src/main/java/x'

const ANDROID_REAL =
    'apps/mobile/native-modules/migration/android/src/main/java/com/algorand/perarn/migration'

const fixture = (name: string): string =>
    readFileSync(
        join(import.meta.dirname, 'fixtures/native-secret-delete', name),
        'utf8',
    )

const BAD_SWIFT = fixture('secret-delete.bad.swift')
const BAD_KOTLIN = fixture('secret-delete.bad.kt')

const swift = (text: string, fileName: string) =>
    findNativeSecretDeletes(text, 'swift', fileName).map(({ line, kind }) => ({
        line,
        kind,
    }))
const kotlin = (text: string, fileName: string) =>
    findNativeSecretDeletes(text, 'kotlin', fileName).map(({ line, kind }) => ({
        line,
        kind,
    }))

describe('findNativeSecretDeletes in a builder or reader', () => {
    it('reports each Swift delete, wiper use and unproven wipe with its kind', () => {
        expect(swift(BAD_SWIFT, 'AccountsBuilder.swift')).toEqual([
            { line: 6, kind: 'keychain-delete' },
            { line: 10, kind: 'file-removal' },
            { line: 14, kind: 'file-removal' },
            { line: 18, kind: 'wiper-outside-bridge' },
            { line: 22, kind: 'wipe-without-proof' },
            { line: 26, kind: 'wipe-without-proof' },
        ])
    })

    it('reports each Kotlin delete, wiper use and unproven wipe with its kind', () => {
        expect(kotlin(BAD_KOTLIN, 'AccountsReader.kt')).toEqual([
            { line: 8, kind: 'keystore-entry-delete' },
            { line: 12, kind: 'database-delete' },
            { line: 13, kind: 'database-delete' },
            { line: 14, kind: 'database-delete' },
            { line: 18, kind: 'shared-prefs-delete' },
            { line: 20, kind: 'shared-prefs-delete' },
            { line: 23, kind: 'shared-prefs-delete' },
            { line: 24, kind: 'shared-prefs-delete' },
            { line: 27, kind: 'shared-prefs-delete' },
            { line: 32, kind: 'wiper-outside-bridge' },
            { line: 32, kind: 'wipe-without-proof' },
            { line: 36, kind: 'wipe-without-proof' },
        ])
    })

    it('reports nothing for Swift that only mentions the calls or passes the proof', () => {
        expect(
            swift(fixture('secret-delete.good.swift'), 'AccountsBuilder.swift'),
        ).toEqual([])
    })

    it('reports nothing for Kotlin that only mentions the calls, writes settings or passes the proof', () => {
        expect(
            kotlin(fixture('secret-delete.good.kt'), 'AccountsReader.kt'),
        ).toEqual([])
    })

    it('reports a finding at the 1-based column of the pattern', () => {
        const [first] = findNativeSecretDeletes(
            BAD_SWIFT,
            'swift',
            'AccountsBuilder.swift',
        )

        expect(first).toEqual({
            line: 6,
            column: 9,
            kind: 'keychain-delete',
        })
    })

    it('reads CRLF source at the same lines as LF', () => {
        expect(
            swift(BAD_SWIFT.replace(/\n/g, '\r\n'), 'AccountsBuilder.swift'),
        ).toEqual(swift(BAD_SWIFT, 'AccountsBuilder.swift'))
        expect(
            kotlin(BAD_KOTLIN.replace(/\n/g, '\r\n'), 'AccountsReader.kt'),
        ).toEqual(kotlin(BAD_KOTLIN, 'AccountsReader.kt'))
    })

    it('does not read Swift patterns in Kotlin or the reverse', () => {
        expect(kotlin('SecItemDelete(query)\n', 'A.kt')).toEqual([])
        expect(swift('keyStore.deleteEntry(alias)\n', 'A.swift')).toEqual([])
    })
})

describe('findNativeSecretDeletes in the wiper', () => {
    it('requires proved first on every non-private entry point but forceClear', () => {
        const text = [
            'final class LegacyDataWiper {',
            '    func forceClear() { SecItemDelete(query) }',
            '    func wipeAll(secrets: Set<LegacySecretRef>) {}',
            '    private func helper() { SecItemDelete(query) }',
            '    func wipeMigrated(',
            '        proved: Int,',
            '        secrets: Set<LegacySecretRef>',
            '    ) throws {}',
            '    func wipeOrphanedSecrets(_ proved: Int) {}',
            '    func late(secrets: Int, proved: Int) {}',
            '}',
        ].join('\n')

        expect(swift(text, 'LegacyDataWiper.swift')).toEqual([
            { line: 3, kind: 'entry-without-proof' },
            { line: 10, kind: 'entry-without-proof' },
        ])
    })

    it('applies the same rule to the Kotlin wiper, with receivers and visibility modifiers', () => {
        const text = [
            'internal class LegacyDataWiper(private val context: Context) {',
            '    fun forceClear() { keyStore.deleteEntry("a") }',
            '    fun wipeAll(secrets: Set<LegacySecretRef>) {}',
            '    private fun helper() { context.deleteDatabase("a") }',
            '    fun wipeMigrated(proved: Int, secrets: Set<LegacySecretRef>) {',
            '        fun local(secrets: Int) {}',
            '    }',
            '    internal fun Context.dropAll(secrets: Int) {}',
            '}',
        ].join('\n')

        expect(kotlin(text, 'LegacyDataWiper.kt')).toEqual([
            { line: 3, kind: 'entry-without-proof' },
            { line: 8, kind: 'entry-without-proof' },
        ])
    })

    it('requires proved on members of a Kotlin companion object or nested type', () => {
        const text = [
            'internal class LegacyDataWiper(private val context: Context) {',
            '    companion object {',
            '        fun nuke(context: Context) { context.deleteDatabase("x") }',
            '        fun wipeMigrated(proved: Int) {}',
            '    }',
            '    object Nested {',
            '        fun clearAll() {}',
            '    }',
            '}',
        ].join('\n')

        expect(kotlin(text, 'LegacyDataWiper.kt')).toEqual([
            { line: 3, kind: 'entry-without-proof' },
            { line: 7, kind: 'entry-without-proof' },
        ])
    })

    it('requires proved on members of a Swift nested type', () => {
        const text = [
            'final class LegacyDataWiper {',
            '    enum Nested {',
            '        static func nuke() { SecItemDelete(query) }',
            '        static func wipeMigrated(proved: Int) {}',
            '    }',
            '}',
        ].join('\n')

        expect(swift(text, 'LegacyDataWiper.swift')).toEqual([
            { line: 3, kind: 'entry-without-proof' },
        ])
    })

    it('flags a delete that runs outside any function body, such as on construction', () => {
        const swiftText = [
            'final class LegacyDataWiper {',
            '    init() { SecItemDelete(query) }',
            '    var nuke: Bool { SecItemDelete(query) == 0 }',
            '    let sweep: () -> Void = { SecItemDelete(query) }',
            '    func forceClear() { SecItemDelete(query) }',
            '}',
        ].join('\n')
        const kotlinText = [
            'internal class LegacyDataWiper(private val context: Context) {',
            '    init { context.deleteDatabase("x") }',
            '    private val sweep = { keyStore.deleteEntry("a") }',
            '    fun forceClear() { context.deleteDatabase("x") }',
            '}',
        ].join('\n')

        expect(swift(swiftText, 'LegacyDataWiper.swift')).toEqual([
            { line: 2, kind: 'keychain-delete' },
            { line: 3, kind: 'keychain-delete' },
            { line: 4, kind: 'keychain-delete' },
        ])
        expect(kotlin(kotlinText, 'LegacyDataWiper.kt')).toEqual([
            { line: 2, kind: 'database-delete' },
            { line: 3, kind: 'keystore-entry-delete' },
        ])
    })

    it('does not read a Kotlin function named deleteDatabase as a delete', () => {
        const text = [
            'internal class LegacyDataWiper(private val context: Context) {',
            '    private fun deleteDatabase(name: String) {',
            '        context.deleteDatabase(name)',
            '    }',
            '}',
        ].join('\n')

        expect(kotlin(text, 'LegacyDataWiper.kt')).toEqual([])
    })

    it('counts a Kotlin expression-bodied function as a function body, up to the next member', () => {
        const text = [
            'internal class LegacyDataWiper(private val context: Context) {',
            '    private fun drop(name: String): Boolean =',
            '        try {',
            '            context.deleteDatabase(name)',
            '        } catch (t: Throwable) {',
            '            false',
            '        }',
            '    init { context.deleteDatabase("x") }',
            '}',
        ].join('\n')

        expect(kotlin(text, 'LegacyDataWiper.kt')).toEqual([
            { line: 8, kind: 'database-delete' },
        ])
    })
})

describe('findNativeSecretDeletes in the bridge', () => {
    it('requires proved first on a new wiper entry, not only the known names', () => {
        const swiftText = [
            'try LegacyDataWiper().wipeEverything(proved: 0)',
            'try LegacyDataWiper().wipeEverything(proved: proved)',
            'try LegacyDataWiper()',
            '    .wipeEverything(secrets: [])',
        ].join('\n')
        const kotlinText = [
            'LegacyDataWiper(context).wipeEverything(0)',
            'LegacyDataWiper(context).wipeEverything(proved)',
            'LegacyDataWiper(context).forceClear()',
        ].join('\n')

        expect(swift(swiftText, 'LegacyMigrationModule.swift')).toEqual([
            { line: 1, kind: 'wipe-without-proof' },
            { line: 4, kind: 'wipe-without-proof' },
        ])
        expect(kotlin(kotlinText, 'LegacyMigrationModule.kt')).toEqual([
            { line: 1, kind: 'wipe-without-proof' },
        ])
    })

    it('accepts LegacyDataWiper there, and only with proved as the first argument', () => {
        const text = [
            'AsyncFunction("wipe") { (proved: Int, secrets: [Ref]) throws in',
            '    try LegacyDataWiper().wipeMigrated(secrets: secrets)',
            '    try LegacyDataWiper().wipeMigrated(',
            '        proved: 0,',
            '        secrets: []',
            '    )',
            '    try LegacyDataWiper().wipeMigrated(',
            '        proved: proved,',
            '        secrets: secrets',
            '    )',
            '    LegacyDataWiper().forceClear()',
            '}',
        ].join('\n')

        expect(swift(text, 'LegacyMigrationModule.swift')).toEqual([
            { line: 2, kind: 'wipe-without-proof' },
            { line: 3, kind: 'wipe-without-proof' },
        ])
    })

    it('accepts the Kotlin forms with proved first, positional or named', () => {
        const text = [
            'LegacyDataWiper(context).wipeMigrated(proved, secrets)',
            'LegacyDataWiper(context).wipeMigrated(proved = proved, secrets = secrets)',
            'LegacyDataWiper(context).wipeMigrated(secrets.size, secrets)',
            'LegacyDataWiper(context).forceClear()',
        ].join('\n')

        expect(kotlin(text, 'LegacyMigrationModule.kt')).toEqual([
            { line: 3, kind: 'wipe-without-proof' },
        ])
    })
})

describe('NATIVE_DELETE_ALLOWLIST', () => {
    it('names the keychain probe and each simulator delete site, each with its reason', () => {
        const simulatorOnly = expect.stringContaining(
            'refuse the production app',
        )

        expect(NATIVE_DELETE_ALLOWLIST).toEqual([
            {
                file: 'LegacyKeychainAccessGroup.swift',
                function: 'defaultAccessGroup',
                reason: expect.stringContaining('probe'),
            },
            {
                file: 'MigrationSimulator.swift',
                function: 'deleteStoreFiles',
                reason: simulatorOnly,
            },
            {
                file: 'KeychainFixture.swift',
                function: 'delete',
                reason: simulatorOnly,
            },
            {
                file: 'KeychainFixture.swift',
                function: 'write',
                reason: simulatorOnly,
            },
            {
                file: 'AesKeystoreEncryptor.kt',
                function: 'deleteKey',
                reason: simulatorOnly,
            },
            {
                file: 'FixturesSharedPrefs.kt',
                function: 'applyAuthState',
                reason: simulatorOnly,
            },
        ])
    })

    it('lets a simulator site delete only in its named function', () => {
        const swiftText = [
            'enum KeychainFixture {',
            '    private static func delete(service: String) {',
            '        SecItemDelete(query as CFDictionary)',
            '    }',
            '    static func generate() {',
            '        SecItemDelete(query as CFDictionary)',
            '    }',
            '}',
        ].join('\n')
        const kotlinText = [
            'internal class AesKeystoreEncryptor {',
            '    fun deleteKey() {',
            '        keyStore.deleteEntry(KEY_ALIAS)',
            '    }',
            '    fun rotate() {',
            '        keyStore.deleteEntry(KEY_ALIAS)',
            '    }',
            '}',
        ].join('\n')

        expect(swift(swiftText, 'KeychainFixture.swift')).toEqual([
            { line: 6, kind: 'keychain-delete' },
        ])
        expect(kotlin(kotlinText, 'AesKeystoreEncryptor.kt')).toEqual([
            { line: 6, kind: 'keystore-entry-delete' },
        ])
        expect(kotlin(kotlinText, 'AesKeystoreDecryptor.kt')).toEqual([
            { line: 3, kind: 'keystore-entry-delete' },
            { line: 6, kind: 'keystore-entry-delete' },
        ])
    })

    it('lets the probe delete its own item and flags the same call anywhere else', () => {
        const text = [
            'enum LegacyKeychainAccessGroup {',
            '    static func resolve() -> String? {',
            '        SecItemDelete(probe as CFDictionary)',
            '        return defaultAccessGroup()',
            '    }',
            '    private static func defaultAccessGroup() -> String? {',
            '        SecItemDelete(probe as CFDictionary)',
            '        defer { SecItemDelete(probe as CFDictionary) }',
            '        return nil',
            '    }',
            '}',
        ].join('\n')

        expect(swift(text, 'LegacyKeychainAccessGroup.swift')).toEqual([
            { line: 3, kind: 'keychain-delete' },
        ])
        expect(swift(text, 'OtherGroup.swift')).toEqual([
            { line: 3, kind: 'keychain-delete' },
            { line: 7, kind: 'keychain-delete' },
            { line: 8, kind: 'keychain-delete' },
        ])
    })
})

describe('enclosingFunctionName', () => {
    const text = [
        'class A {',
        '    func outer() {',
        '        func inner() {',
        '            mark()',
        '        }',
        '        other()',
        '    }',
        '}',
    ].join('\n')

    it('names the innermost function whose body holds the index', () => {
        expect(enclosingFunctionName(text, text.indexOf('mark'), 'swift')).toBe(
            'inner',
        )
        expect(
            enclosingFunctionName(text, text.indexOf('other'), 'swift'),
        ).toBe('outer')
        expect(enclosingFunctionName(text, 0, 'swift')).toBeUndefined()
    })

    it('names a Kotlin function with a receiver and generics', () => {
        const kt = 'fun <T> Context.drop(x: T) {\n    mark()\n}\n'

        expect(enclosingFunctionName(kt, kt.indexOf('mark'), 'kotlin')).toBe(
            'drop',
        )
    })
})

describe('maskCommentsAndStrings', () => {
    it('keeps length and newlines while blanking comments and string contents', () => {
        const text = [
            '// SecItemDelete one',
            'let a = "SecItemDelete two" /* SecItemDelete \n three */ + #"SecItemDelete "four" "#',
            'val b = """',
            'SecItemDelete five',
            '"""',
        ].join('\n')

        const masked = maskCommentsAndStrings(text)

        expect(masked).toHaveLength(text.length)
        expect(masked.split('\n').map(line => line.length)).toEqual(
            text.split('\n').map(line => line.length),
        )
        expect(masked).not.toContain('SecItemDelete')
    })

    it('blanks a nested block comment through its outer close', () => {
        const masked = maskCommentsAndStrings('/* a /* b */ c */ keep /* d */')

        expect(masked).toBe(`${' '.repeat(17)} keep ${' '.repeat(7)}`)
    })
})

describe('nativeMigrationFiles', () => {
    it('walks both native roots whole, fixtures and simulators included, keeping only source files', () => {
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
            {
                path: 'apps/mobile/native-modules/migration/android/src/main/java/fixtures/D.kt',
                language: 'kotlin',
            },
            { path: `${IOS}/A.swift`, language: 'swift' },
            { path: `${IOS}/KeychainFixture.swift`, language: 'swift' },
            { path: `${IOS}/sub/B.swift`, language: 'swift' },
        ])
    })
})

describe('pera/no-direct-native-secret-delete', () => {
    it('reports every shipped native file, fixtures and simulators included, and nothing outside the roots', async () => {
        const files = {
            [WORKSPACE]: 'packages:\n  - packages/*\n',
            [`${IOS}/AccountsBuilder.swift`]: BAD_SWIFT,
            [`${ANDROID}/AccountsReader.kt`]: BAD_KOTLIN,
            [`${IOS}/KeychainFixture.swift`]: BAD_SWIFT,
            [`${IOS}/MigrationSimulator.swift`]: BAD_SWIFT,
            [`${ANDROID}/fixtures/AccountsReader.kt`]: BAD_KOTLIN,
            'apps/mobile/native-modules/age-gate/ios/Other.swift': BAD_SWIFT,
            'apps/mobile/native-modules/migration/android/src/test/Other.kt':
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

        const swiftLines = [6, 10, 14, 18, 22, 26]
        const kotlinLines = [8, 12, 13, 14, 18, 20, 23, 24, 27, 32, 32, 36]
        const swiftFiles = [
            'AccountsBuilder.swift',
            'KeychainFixture.swift',
            'MigrationSimulator.swift',
        ]
        const kotlinFiles = ['AccountsReader.kt', 'fixtures/AccountsReader.kt']
        expect([...found].sort()).toEqual(
            [
                ...swiftFiles.flatMap(file =>
                    swiftLines.map(line => `${IOS}/${file}:${line}`),
                ),
                ...kotlinFiles.flatMap(file =>
                    kotlinLines.map(line => `${ANDROID}/${file}:${line}`),
                ),
            ].sort(),
        )
    })

    it('finds nothing in the real native migration code', () => {
        const listDir = (dir: string): string[] | undefined => {
            try {
                return readdirSync(join(REPO_ROOT, dir), {
                    withFileTypes: true,
                }).map(entry =>
                    entry.isDirectory() ? `${entry.name}/` : entry.name,
                )
            } catch {
                return undefined
            }
        }

        const files = nativeMigrationFiles(listDir)
        const found = files.flatMap(({ path, language }) =>
            findNativeSecretDeletes(
                readFileSync(join(REPO_ROOT, path), 'utf8'),
                language,
                path.slice(path.lastIndexOf('/') + 1),
            ).map(finding => `${path}:${finding.line}:${finding.kind}`),
        )

        expect(files.map(file => file.path)).toEqual(
            expect.arrayContaining([
                `${IOS}/LegacyDataWiper.swift`,
                `${IOS}/LegacyMigrationModule.swift`,
                `${IOS}/LegacyKeychainAccessGroup.swift`,
                `${ANDROID_REAL}/tools/LegacyDataWiper.kt`,
                `${ANDROID_REAL}/bridge/LegacyMigrationModule.kt`,
                `${IOS}/MigrationSimulator.swift`,
                `${IOS}/KeychainFixture.swift`,
                `${ANDROID_REAL}/fixtures/MigrationSimulator.kt`,
                `${ANDROID_REAL}/fixtures/AesKeystoreEncryptor.kt`,
                `${ANDROID_REAL}/fixtures/FixturesSharedPrefs.kt`,
            ]),
        )
        expect(found).toEqual([])
    })
})
