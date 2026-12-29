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

// Decides whether the commits since <ref> need the upgrade harness: they touch
// migration code, a persisted store, the keystore, the kit or the harness.
// stdout is one `affected=true|false` line, the form $GITHUB_OUTPUT takes.
//
// The migration scope is read from the `.oxlintrc.json` overrides the fault
// injection reads (apps/mobile/src/__upgrade__/faults/migrationScope.ts), so
// the two cannot drift. Their excludeFiles are ignored: a spec or fixture in
// scope changes what the harness checks too.
//
// Dependency-free, so a CI job can call it before `pnpm install`.
//
// Usage: node tools/upgrade-harness/affected.mjs --base <ref>
// Exit: 0 decided, 2 bad usage, unknown ref or no migration scope found.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const OUTCOME_LOGS_RULE = 'pera/no-outcome-logs-in-migrations'
const RUNNERS_RULE = 'pera/migration-runners-report'

// Code the harness runs or reads that the lint scope leaves out.
const HARNESS_PATHS = [
    'release-fixtures/**',
    'tools/upgrade-harness/**',
    'tools/release-fixtures/**',
    'apps/mobile/src/__upgrade__/**',
    'apps/mobile/vitest.upgrade.config.ts',
    'apps/mobile/vitest.{shared,aliases,realm-setup}.ts',
    'apps/mobile/src/bootstrap/**',
    'apps/mobile/src/useAppBootstrap.ts',
    'packages/accounts/src/store/backfillAccountRecords.ts',
    // The boot drives the Pera 6 import and wipe through these hooks.
    'apps/mobile/src/modules/migration/**',
    'apps/mobile/src/providers/QueryProvider*',
    'apps/mobile/src/test-utils/platform-driver-test*',
    'apps/mobile/src/test-utils/msw-server*',
    'apps/mobile/src/test-utils/mocks/{animation-gesture,dom-style,expo,firebase,navigation,pw-icon,react-native,react-native-apis,rneui,third-party-ui}.ts',
    // The boot's platform driver opens the database and reads stored blobs through these.
    'extensions/platform-react-native/src/services/database.ts',
    'extensions/platform-react-native/src/services/key-value-storage.ts',
    'migrations.lock',
    'packages/shared/src/migration/**',
    'packages/shared/src/utils/guarded-persist*.ts',
    'extensions/provider/src/keystore/**',
    'extensions/platform/src/reporting/**',
    'packages/database/src/**',
    '**/__fixtures__/**',
    // A catalog bump of zustand, drizzle or the keystore libraries changes migration behaviour.
    'pnpm-workspace.yaml',
    // The harness boots the patched keystore libraries, and editing a patch leaves the catalog alone.
    'patches/**',
]

// A persisted store can live anywhere; this call is what makes it one.
const PERSISTED_STORE_MARKER = 'guardedPersist('

const fail = message => {
    console.error(message)
    process.exit(2)
}

const git = args =>
    execFileSync('git', args, {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
    })

// oxlint's config is JSONC; a comment marker inside a string is not a comment.
// A copy of stripJsonc in migrationScope.ts, which this file can't import.
const stripJsonc = source => {
    let out = ''
    let index = 0
    while (index < source.length) {
        const char = source[index]
        const next = source[index + 1]
        if (char === '"') {
            let end = index + 1
            while (end < source.length && source[end] !== '"') {
                end += source[end] === '\\' ? 2 : 1
            }
            out += source.slice(index, end + 1)
            index = end + 1
        } else if (char === '/' && next === '/') {
            while (index < source.length && source[index] !== '\n') index++
        } else if (char === '/' && next === '*') {
            const end = source.indexOf('*/', index + 2)
            index = end === -1 ? source.length : end + 2
        } else {
            out += char
            index++
        }
    }
    return out.replace(/,(\s*[\]}])/g, '$1')
}

const escapeRegExp = text => text.replace(/[.+^$()|[\]\\]/g, '\\$&')

// Covers the glob syntax .oxlintrc.json uses: `**`, `*`, `?` and `{a,b}`.
const globToRegExp = glob => {
    let source = ''
    for (let i = 0; i < glob.length; i++) {
        const char = glob[i]
        if (char === '*' && glob[i + 1] === '*') {
            const slash = glob[i + 2] === '/'
            source += slash ? '(?:.*/)?' : '.*'
            i += slash ? 2 : 1
        } else if (char === '*') {
            source += '[^/]*'
        } else if (char === '?') {
            source += '[^/]'
        } else if (char === '{') {
            const end = glob.indexOf('}', i)
            const options = glob.slice(i + 1, end).split(',')
            source += `(?:${options.map(escapeRegExp).join('|')})`
            i = end
        } else {
            source += escapeRegExp(char)
        }
    }
    return new RegExp(`^${source}$`)
}

// Same selection as loadMigrationScope: an override setting the outcome-logs
// rule to exactly "error", or one registering migration runners.
const isScopeOverride = override => {
    if (override.rules?.[OUTCOME_LOGS_RULE] === 'error') return true
    const runners = override.rules?.[RUNNERS_RULE]
    return Array.isArray(runners) && Array.isArray(runners[1]?.runners)
}

const migrationScope = () => {
    let config
    try {
        config = JSON.parse(
            stripJsonc(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8')),
        )
    } catch {
        fail('.oxlintrc.json is missing or not valid JSON')
    }
    const files = (config.overrides ?? [])
        .filter(isScopeOverride)
        .flatMap(override => override.files ?? [])
    if (files.length === 0) {
        fail(
            `.oxlintrc.json has no override setting ${OUTCOME_LOGS_RULE} to "error"; the migration scope is unknown`,
        )
    }
    return files
}

const baseIndex = process.argv.indexOf('--base')
const ref = baseIndex === -1 ? undefined : process.argv[baseIndex + 1]
if (ref === undefined || ref.startsWith('--')) {
    fail('usage: node tools/upgrade-harness/affected.mjs --base <ref>')
}
try {
    git(['rev-parse', '--verify', `${ref}^{commit}`])
} catch {
    fail(`${ref} does not resolve to a commit`)
}

const scope = migrationScope().map(globToRegExp)
const harness = HARNESS_PATHS.map(globToRegExp)

// --no-renames lists a move as a delete plus an add, so the old path counts.
// -z keeps a path with non-ASCII characters unquoted, so it can still match.
let diff
try {
    diff = git(['diff', '--name-only', '--no-renames', '-z', `${ref}...HEAD`])
} catch {
    fail(
        `no merge base between ${ref} and HEAD; a shallow clone needs fetch-depth: 0`,
    )
}
const changed = diff.split('\0').filter(path => path !== '')

// A deleted store is read at <ref>: dropping a persisted format matters too.
const contentOf = path => {
    const file = join(ROOT, path)
    if (existsSync(file)) return readFileSync(file, 'utf8')
    try {
        return git(['show', `${ref}:${path}`])
    } catch {
        return ''
    }
}

const reasonFor = path => {
    if (scope.some(glob => glob.test(path))) return 'migration scope'
    if (harness.some(glob => glob.test(path))) return 'harness'
    if (
        /\.tsx?$/.test(path) &&
        contentOf(path).includes(PERSISTED_STORE_MARKER)
    ) {
        return 'persisted store'
    }
    return undefined
}

let affected = false
for (const path of changed) {
    const reason = reasonFor(path)
    if (reason === undefined) continue
    affected = true
    console.error(`matched: ${path} (${reason})`)
}
console.log(`affected=${affected}`)
