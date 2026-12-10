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

// Fails when migrations.lock loses or changes a line that <ref> has; appending
// is the only allowed edit. The lint rule `pera/shipped-migrations-unchanged`
// checks the files against the lock, so this is the half that stops the lock
// itself being rewritten to match an edited migration.
//
// Dependency-free on purpose, so a CI job needs no `pnpm install`. Lines are
// compared whole, without validating their fields, which is stricter than the
// parser in lanekeep/shared/migration-lock.ts; its shell test pins it.
//
// Usage: node tools/check-migration-lock.mjs --base <ref>
// Exit: 0 append-only, 1 a line changed or removed, 2 bad usage or unknown ref.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const LOCK_FILE = 'migrations.lock'

const git = args =>
    execFileSync('git', args, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
    })

const gitSucceeds = args => {
    try {
        git(args)
        return true
    } catch {
        return false
    }
}

// `<kind> <id> <sha256>` lines as `{ key: '<kind> <id>', line }`.
const entriesOf = text =>
    text
        .split('\n')
        .map(line => line.replace(/\r$/, ''))
        .filter(line => line.trim() !== '' && !line.startsWith('#'))
        .map(line => {
            const [kind, id] = line.split(' ')
            return { key: `${kind} ${id}`, line }
        })

const baseIndex = process.argv.indexOf('--base')
const ref = baseIndex === -1 ? undefined : process.argv[baseIndex + 1]
if (ref === undefined || ref.startsWith('--')) {
    console.error('usage: node tools/check-migration-lock.mjs --base <ref>')
    process.exit(2)
}
if (!gitSucceeds(['rev-parse', '--verify', `${ref}^{commit}`])) {
    console.error(`${ref} does not resolve to a commit`)
    process.exit(2)
}
if (!gitSucceeds(['cat-file', '-e', `${ref}:${LOCK_FILE}`])) {
    console.log(`${ref} has no ${LOCK_FILE}; nothing to keep append-only`)
    process.exit(0)
}

const baseEntries = entriesOf(git(['show', `${ref}:${LOCK_FILE}`]))
const lockPath = join(ROOT, LOCK_FILE)
const headEntries = existsSync(lockPath)
    ? entriesOf(readFileSync(lockPath, 'utf8'))
    : []
const headLines = new Set(headEntries.map(entry => entry.line))
const headKeys = new Set(headEntries.map(entry => entry.key))

const broken = baseEntries
    .filter(entry => !headLines.has(entry.line))
    .map(entry =>
        headKeys.has(entry.key)
            ? `${entry.key} (hash changed)`
            : `${entry.key} (removed)`,
    )

if (broken.length > 0) {
    for (const entry of broken) console.error(`  ${entry}`)
    console.error(
        `${LOCK_FILE} is append-only: restore these lines and make the change in a new migration.`,
    )
    process.exit(1)
}
console.log(`${LOCK_FILE} only gained lines since ${ref}`)
