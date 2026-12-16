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

// Shared by the boot (inside vitest) and the orchestrator, so it imports only
// node built-ins.

import { existsSync, readFileSync, statSync } from 'node:fs'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { dirname, join, matchesGlob, relative } from 'node:path'

export interface MigrationScope {
    files: readonly string[]
    excludeFiles: readonly string[]
}

interface LintOverride {
    files?: string[]
    excludeFiles?: string[]
    rules?: Record<string, unknown>
}

const OUTCOME_LOGS_RULE = 'pera/no-outcome-logs-in-migrations'
const RUNNERS_RULE = 'pera/migration-runners-report'

// oxlint's config is JSONC; a comment marker inside a string is not a comment.
const stripJsonc = (source: string): string => {
    let out = ''
    let index = 0
    while (index < source.length) {
        const char = source[index]
        const next = source[index + 1]
        if (char === '"') {
            let end = index + 1
            while (source[end] !== '"') end += source[end] === '\\' ? 2 : 1
            out += source.slice(index, end + 1)
            index = end + 1
        } else if (char === '/' && next === '/') {
            while (index < source.length && source[index] !== '\n') index++
        } else if (char === '/' && next === '*') {
            index = source.indexOf('*/', index + 2) + 2
        } else {
            out += char
            index++
        }
    }
    return out.replace(/,(\s*[\]}])/g, '$1')
}

const setsOutcomeLogsToError = (override: LintOverride): boolean =>
    override.rules?.[OUTCOME_LOGS_RULE] === 'error'

const givesRunners = (override: LintOverride): boolean => {
    const setting = override.rules?.[RUNNERS_RULE]
    if (!Array.isArray(setting)) return false
    const options = setting[1] as Optional<{ runners?: unknown }>
    return Array.isArray(options?.runners)
}

export const loadMigrationScope = (repoRoot: string): MigrationScope => {
    const config = JSON.parse(
        stripJsonc(readFileSync(join(repoRoot, '.oxlintrc.json'), 'utf8')),
    ) as { overrides?: LintOverride[] }
    const overrides = (config.overrides ?? []).filter(
        override => setsOutcomeLogsToError(override) || givesRunners(override),
    )
    if (overrides.length === 0) {
        throw new Error('.oxlintrc.json has no migration-code overrides')
    }
    const union = (pick: (override: LintOverride) => Optional<string[]>) => [
        ...new Set(overrides.flatMap(override => pick(override) ?? [])),
    ]
    return {
        files: union(override => override.files),
        excludeFiles: union(override => override.excludeFiles),
    }
}

export const isMigrationCode = (
    scope: MigrationScope,
    repoPath: string,
): boolean =>
    scope.files.some(glob => matchesGlob(repoPath, glob)) &&
    !scope.excludeFiles.some(glob => matchesGlob(repoPath, glob))

const staticPrefix = (glob: string): string => {
    const segments: string[] = []
    for (const segment of glob.split('/')) {
        if (/[*?{[]/.test(segment)) break
        segments.push(segment)
    }
    return segments.join('/')
}

const owningPackageDir = (
    repoRoot: string,
    start: string,
): Nullable<string> => {
    let dir = join(repoRoot, start)
    if (existsSync(dir) && statSync(dir).isFile()) dir = dirname(dir)
    while (!relative(repoRoot, dir).startsWith('..')) {
        if (existsSync(join(dir, 'package.json'))) return dir
        if (dir === repoRoot) return null
        dir = dirname(dir)
    }
    return null
}

/** Workspace packages owning migration code; a glob with no fixed directory names none. */
export const migrationPackageNames = (
    scope: MigrationScope,
    repoRoot: string,
): Set<string> => {
    const names = new Set<string>()
    for (const glob of scope.files) {
        const prefix = staticPrefix(glob)
        if (prefix === '') continue
        const dir = owningPackageDir(repoRoot, prefix)
        if (dir === null || dir === repoRoot) continue
        const { name } = JSON.parse(
            readFileSync(join(dir, 'package.json'), 'utf8'),
        ) as { name?: string }
        if (name !== undefined) names.add(name)
    }
    return names
}
