/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { resolveRelative } from './paths.js'
import { dirOf } from './workspace.js'

// Rules run inside lanekeep's own runtime, so nothing here imports node:*.

/** TypeScript migration code whose every file needs a colocated spec. */
export const SPEC_REQUIRED_DIRS: readonly string[] = [
    'packages/migrate/src',
    'packages/chain-algorand/src/backup/migrate',
    'extensions/provider/src/keystore/migrations',
]

export const SQL_MIGRATION_INDEX = 'packages/database/src/migrations/index.ts'

/**
 * Shipped SQL migrations no spec names. Only shrinks: the rule reports an
 * entry once a spec names it.
 */
export const SQL_MIGRATIONS_WITHOUT_SPEC: readonly string[] = [
    '0000_initial',
    '0001_add_balance_impacts',
    '0002_add_close_amount',
    '0003_add_is_frozen',
    '0004_add_asset_price_misses',
    '0005_add_assets_pera_first_seen_at',
    '0006_add_submission_attempts',
    '0007_add_asset_sender',
    '0011_transactions_chain_data',
    '0012_account_chain_state',
    '0013_drop_account_balances',
    '0015_submission_attempts_nonce',
    '0017_submission_attempts_max_fee',
    '0022_transaction_batches',
    '0023_phishing_list_domains',
    '0024_phishing_list_addresses',
    '0025_account_added_tokens',
    '0028_asset_prices_usd_change_24h',
]

export const SQL_TAG = /^\d{4}_[a-z0-9_]+$/

const SQL_IMPORT = /^\.\/(\d{4}_[a-z0-9_]+)\.sql\?raw$/

// Helpers, fixtures and mocks beside the code, which no spec is owed.
const EXEMPT_FOLDERS: ReadonlySet<string> = new Set([
    '__tests__',
    '__fixtures__',
    '__tools__',
    '__mocks__',
])

const SOURCE_FILE = /\.tsx?$/
const SPEC_FILE = /\.spec\.tsx?$/

/** Barrels and type-only files hold no behaviour to test. */
export const isSpecExempt = (fileName: string): boolean =>
    fileName === 'index.ts' ||
    fileName === 'types.ts' ||
    fileName.endsWith('.d.ts')

export const isSpecFile = (path: string): boolean => SPEC_FILE.test(path)

/**
 * Where `path` sits under one of the required directories, or undefined. A
 * fixture tree can sit under any prefix, so the directory may start mid-path.
 */
const pathBelowSpecDir = (path: string): string | undefined => {
    for (const dir of SPEC_REQUIRED_DIRS) {
        const marker = `/${dir}/`
        const at = `/${path}`.indexOf(marker)
        if (at !== -1) return path.slice(at + marker.length - 1)
    }
    return undefined
}

/** A shipped source file under a required directory that is owed a spec. */
export const isSpecRequiredSource = (path: string): boolean => {
    const below = pathBelowSpecDir(path)
    if (below === undefined) return false
    const segments = below.split('/')
    const fileName = segments.pop() ?? ''
    return (
        SOURCE_FILE.test(fileName) &&
        !SPEC_FILE.test(fileName) &&
        !isSpecExempt(fileName) &&
        !segments.some(segment => EXEMPT_FOLDERS.has(segment))
    )
}

/** The module a spec's relative import reaches, without its extension. */
export const specImportTarget = (specPath: string, specifier: string): string =>
    resolveRelative(specPath, specifier).replace(/\.(js|ts|tsx)$/, '')

/**
 * A spec at or below the source's own directory, inside a `__tests__` folder.
 * The check runs on the path under that directory, so a fixture tree that sits
 * in a `__tests__` folder itself is no shortcut.
 */
export const isColocatedSpec = (
    specPath: string,
    sourcePath: string,
): boolean => {
    const dir = `${dirOf(sourcePath)}/`
    if (!specPath.startsWith(dir)) return false
    return `/${specPath.slice(dir.length)}`.includes('/__tests__/')
}

/** The tag of a `./NNNN_tag.sql?raw` import. */
export const sqlTagOfImport = (specifier: string): string | undefined =>
    SQL_IMPORT.exec(specifier)?.[1]
