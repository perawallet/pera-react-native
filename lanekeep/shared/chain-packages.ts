/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

const WORKSPACE_PREFIX = '@perawallet/wallet-core-'

/** The npm name prefix of every `packages/chain-*` package. */
export const CHAIN_PACKAGE_PREFIX = `${WORKSPACE_PREFIX}chain-`

/** The `packages/chain-*` directories every chain shares. */
export const CHAIN_AGNOSTIC_DIRS: readonly string[] = [
    'chain-contract',
    'chain-shared',
]

const CHAIN_SOURCE = /(?:^|\/)packages\/(chain-[^/]+)\/src\//

/** A bare package name, no subpath, belonging to one chain. */
export const isChainPackageName = (name: string): boolean =>
    name.startsWith(CHAIN_PACKAGE_PREFIX) &&
    !name.slice(CHAIN_PACKAGE_PREFIX.length).includes('/') &&
    !CHAIN_AGNOSTIC_DIRS.includes(name.slice(WORKSPACE_PREFIX.length))

/** A path under the `src` of a package belonging to one chain. */
export const isChainPackageSource = (filePath: string): boolean => {
    const dir = CHAIN_SOURCE.exec(filePath)?.[1]
    return dir !== undefined && !CHAIN_AGNOSTIC_DIRS.includes(dir)
}
