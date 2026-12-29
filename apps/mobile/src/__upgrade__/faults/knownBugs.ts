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

// Shared by the boot runner (inside vitest) and the orchestrator, so it
// imports only types and node built-ins.

/* oxlint-disable pera/no-hardcoded-ui-strings -- source text to patch, never shown to a user */

import { relative, sep } from 'node:path'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import type { Plugin } from 'vitest/config'
import { readBootRequest } from '../bootContract'

export const KNOWN_BUG_NAMES = ['locked-keychain-declined'] as const
export type KnownBugName = (typeof KNOWN_BUG_NAMES)[number]

export const BROKEN_MIGRATION_NAMES = [
    'drop-key-record',
    'downgrade-to-watch',
] as const
export type BrokenMigrationName = (typeof BROKEN_MIGRATION_NAMES)[number]

export type SourcePatchName = KnownBugName | BrokenMigrationName

export interface SourcePatch {
    /** Repo-relative path. */
    file: string
    find: string
    replace: string
}

const READOPT =
    'extensions/provider/src/keystore/migrations/repairs/0009-readopt-stranded-records.ts'
const SUPERVISION = 'extensions/provider/src/keystore/migrations/supervision.ts'
const BACKFILL = 'packages/accounts/src/store/backfillAccountRecords.ts'

// Each replacement keeps its find's line count, so await sites keep their lines.
export const KNOWN_BUGS: Record<
    KnownBugName,
    { description: string; patches: readonly SourcePatch[] }
> = {
    'locked-keychain-declined': {
        description:
            'A locked Keychain is recorded as a declined decision instead of a retry',
        patches: [
            {
                file: READOPT,
                find: `            defer()
            return
        }
        utils.secrets.put('keystore-master-key', masterKey)`,
                replace: `            context.declined.record(utils.revision.module, candidates)
            return
        }
        utils.secrets.put('keystore-master-key', masterKey)`,
            },
            {
                file: SUPERVISION,
                find: '? state.masterKeyError !== undefined || state.storageThrew',
                replace: '? state.storageThrew',
            },
        ],
    },
}

/**
 * Migrations broken on purpose: `--break` applies one to a whole boot, to show
 * the replay fails and names what was lost.
 */
export const BROKEN_MIGRATIONS: Record<
    BrokenMigrationName,
    { description: string; patches: readonly SourcePatch[] }
> = {
    'drop-key-record': {
        description: 'A keystore repair deletes one key record',
        patches: [
            {
                file: READOPT,
                find: 'const { storage, subtle } = context',
                // A plain remove is held by the supervisor until a replacement is proved.
                replace:
                    'const { storage, subtle } = context; for (const key of storage.getAllKeys().filter(name => name.startsWith(MATERIAL_PREFIX)).slice(0, 1)) removeAuthorized({ proved: 0 } as never, storage, key)',
            },
        ],
    },
    'downgrade-to-watch': {
        description:
            'The account backfill turns every local account into a watch',
        patches: [
            {
                file: BACKFILL,
                find: `const backfillRecord = (account: WalletAccount): WalletAccount =>
    chainIdsOf(account).reduce(`,
                replace: `const backfillRecord = (account: WalletAccount): WalletAccount =>
    account.custody.kind === 'local' ? { ...account, custody: { kind: 'watch' } } : chainIdsOf(account).reduce(`,
            },
        ],
    },
}

/** What tells a patched transform apart from a clean one in Vitest's module cache. */
export const patchCacheKey = (patch: Nullable<SourcePatchName>): string =>
    patch === null ? '' : `upgrade-patch:${patch}`

const occurrences = (code: string, find: string): number =>
    code.split(find).length - 1

export const applyPatches = (
    code: string,
    file: string,
    patches: readonly SourcePatch[],
): string => {
    let out = code
    for (const patch of patches.filter(candidate => candidate.file === file)) {
        if (occurrences(out, patch.find) !== 1) {
            throw new Error(
                `Source patch for ${file} must match exactly once: ${patch.find.split('\n')[0]}`,
            )
        }
        out = out.replace(patch.find, () => patch.replace)
    }
    return out
}

const patchesOf = (
    patch: Nullable<SourcePatchName>,
): readonly SourcePatch[] => {
    if (patch === null) return []
    const known = (KNOWN_BUG_NAMES as readonly string[]).includes(patch)
    return known
        ? KNOWN_BUGS[patch as KnownBugName].patches
        : BROKEN_MIGRATIONS[patch as BrokenMigrationName].patches
}

export const knownBugPlugin = (repoRoot: string): Plugin => {
    let requested: Optional<Nullable<SourcePatchName>>
    // Read on first use: the config also loads where there is no boot request.
    const activePatch = (): Nullable<SourcePatchName> =>
        requested === undefined
            ? (requested = readBootRequest().patch)
            : requested
    return {
        name: 'upgrade-known-bug',
        enforce: 'pre',
        configureVitest({ defineCacheKeyGenerator }) {
            defineCacheKeyGenerator(() => patchCacheKey(activePatch()))
        },
        transform(code, id) {
            const path = id.replace(/\?.*$/, '')
            const file = relative(repoRoot, path).split(sep).join('/')
            if (file.startsWith('..') || file === path) return null
            const patches = patchesOf(activePatch())
            if (!patches.some(patch => patch.file === file)) return null
            return { code: applyPatches(code, file, patches), map: null }
        },
    }
}
