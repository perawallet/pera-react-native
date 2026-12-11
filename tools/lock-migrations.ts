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

/**
 * Appends a line to migrations.lock for each migration file that has none, or
 * for each `--fixture <path>`. It never rewrites a line: a file already locked
 * under a different hash stops the run with nothing written, so running it
 * after an edit cannot launder the edit.
 *
 *   tsx tools/lock-migrations.ts [--root <dir>] [--fixture <path>...]
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
    MIGRATION_LOCK_FILE,
    appendLockLines,
    migrationFiles,
} from '../lanekeep/shared/migration-lock.js'
import type { LockCandidate } from '../lanekeep/shared/migration-lock.js'

const readText = (path: string): string | undefined => {
    try {
        return readFileSync(path, 'utf8')
    } catch {
        return undefined
    }
}

const listDir = (path: string): string[] | undefined => {
    try {
        return readdirSync(path, { withFileTypes: true }).map(entry =>
            entry.isDirectory() ? `${entry.name}/` : entry.name,
        )
    } catch {
        return undefined
    }
}

const fail = (message: string, code: number): never => {
    console.error(message)
    process.exit(code)
}

interface Options {
    root: string
    fixtures: string[]
}

const parseArgs = (argv: readonly string[]): Options => {
    let root = resolve(import.meta.dirname, '..')
    const fixtures: string[] = []
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (arg === '--root') {
            const value = argv[++i]
            if (value === undefined) fail('--root needs a directory', 2)
            root = resolve(value ?? '')
        } else if (arg === '--fixture') {
            const before = fixtures.length
            while (i + 1 < argv.length && !argv[i + 1]?.startsWith('--')) {
                fixtures.push(argv[++i] ?? '')
            }
            if (fixtures.length === before) fail('--fixture needs a path', 2)
        } else {
            fail(`unknown argument: ${arg}`, 2)
        }
    }
    return { root, fixtures }
}

const isRootRelativeFile = (root: string, path: string): boolean => {
    if (path === '' || path.startsWith('/') || /\s/.test(path)) return false
    if (path.split('/').includes('..')) return false
    try {
        return statSync(join(root, path)).isFile()
    } catch {
        return false
    }
}

const candidatesOf = ({ root, fixtures }: Options): LockCandidate[] => {
    if (fixtures.length > 0) {
        return fixtures.map(path => {
            if (!isRootRelativeFile(root, path)) {
                fail(
                    `${path} is not an existing file under ${root}, or its path has whitespace or ..`,
                    2,
                )
            }
            return {
                kind: 'fixture',
                id: path,
                content: readText(join(root, path)) ?? '',
            }
        })
    }
    return migrationFiles(dir => listDir(join(root, dir))).map(file => ({
        kind: file.mechanism,
        id: file.id,
        content: readText(join(root, file.path)) ?? '',
    }))
}

const options = parseArgs(process.argv.slice(2))
const lockPath = join(options.root, MIGRATION_LOCK_FILE)
const result = appendLockLines(readText(lockPath), candidatesOf(options))

if (!result.ok) {
    for (const key of result.changed) {
        console.error(
            `${key}: already locked with a different hash: a shipped migration never changes; revert the edit and add a new migration`,
        )
    }
    process.exit(1)
}

if (result.added.length === 0) {
    console.log(`${MIGRATION_LOCK_FILE} is up to date`)
} else {
    writeFileSync(lockPath, result.text)
    for (const key of result.added) console.log(`locked ${key}`)
}
