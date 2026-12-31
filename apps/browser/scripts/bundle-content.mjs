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

import { createRequire } from 'node:module'

const { CHAIN_PACKAGES, isChainPackageIncluded, leftOutSdks } = createRequire(
    import.meta.url,
)('../../../tools/dev/chain-packages.cjs')

/** @typedef {import('esbuild').Metafile} Metafile */
/** @typedef {import('../../../tools/dev/chain-packages.cjs').ChainPackage} ChainPackage */

/**
 * The page providers a build injects: one per included chain family that
 * declares a `dappProvider`.
 *
 * @param {readonly string[]} chainIds
 * @param {readonly ChainPackage[]} [packages]
 * @returns {string[]}
 */
export const includedPageProviders = (chainIds, packages = CHAIN_PACKAGES) =>
    packages.flatMap(chainPackage =>
        chainPackage.dappProvider &&
        isChainPackageIncluded(chainPackage, chainIds)
            ? [chainPackage.dappProvider]
            : [],
    )

/**
 * The source of content-inject-main.js's entry, resolved from src/content. A
 * left-out family's script is never imported, so nothing relies on tree-shaking
 * to drop it.
 *
 * @param {readonly string[]} chainIds
 * @param {readonly ChainPackage[]} [packages]
 * @returns {string}
 */
export const pageProviderEntry = (chainIds, packages = CHAIN_PACKAGES) => {
    const ids = includedPageProviders(chainIds, packages)
    const providers = ids.map(
        (id, index) => `${JSON.stringify(id)}: provider${index}`,
    )
    return [
        "import { installPageProviders } from './inject-main'",
        ...ids.map(
            (id, index) =>
                `import { pageProvider as provider${index} } from './providers/${id}'`,
        ),
        `installPageProviders({ ${providers.join(', ')} })`,
    ].join('\n')
}

const PROVIDER_SCRIPT = /(?:^|\/)src\/content\/providers\/([^/]+)\.ts$/

/**
 * Throws unless the bundle holds the provider scripts of the included families
 * and no other.
 *
 * @param {Metafile} metafile
 * @param {readonly string[]} chainIds
 * @param {readonly ChainPackage[]} [packages]
 */
export const assertPageProviders = (metafile, chainIds, packages) => {
    const expected = includedPageProviders(chainIds, packages)
    const bundled = Object.keys(metafile.inputs).flatMap(
        input => PROVIDER_SCRIPT.exec(input)?.[1] ?? [],
    )
    const extra = bundled.find(id => !expected.includes(id))
    if (extra) {
        throw new Error(
            `content-inject-main.js carries the "${extra}" page provider, but CHAINS lists no chain of its family`,
        )
    }
    const missing = expected.find(id => !bundled.includes(id))
    if (missing) {
        throw new Error(
            `content-inject-main.js lacks the "${missing}" page provider, though CHAINS lists a chain of its family`,
        )
    }
}

/**
 * Throws when a bundle carries code from a library of a family the build
 * leaves out.
 *
 * @param {Metafile} metafile
 * @param {readonly string[]} chainIds
 * @param {string} surface
 * @param {readonly ChainPackage[]} [packages]
 */
export const assertNoLeftOutSdks = (metafile, chainIds, surface, packages) => {
    const shipped = Object.values(metafile.outputs).flatMap(output =>
        Object.entries(output.inputs)
            .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
            .map(([input]) => input),
    )
    const sdk = leftOutSdks(chainIds, packages).find(name =>
        shipped.some(input => input.includes(`node_modules/${name}/`)),
    )
    if (sdk) {
        throw new Error(
            `${surface} contains ${sdk}, but CHAINS lists no chain of the family that owns it`,
        )
    }
}
