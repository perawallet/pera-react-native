#!/usr/bin/env node
// Writes every file that only repeats the chain or family list, from the chain
// package table in chain-packages.cjs.
//
//   node tools/dev/generate-chain-registry.mjs [--check] [--out <dir>]
//
// --check writes nothing and exits 1, printing one line per file that differs.
// --out reads and writes the generated files under another root.
// CHAIN_PACKAGES_TABLE swaps the table.
//
// Node built-ins only: CI runs --check without installing anything.

// @ts-check

import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    realpathSync,
    writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** @typedef {import('./chain-packages.cjs').ChainPackage} ChainPackage */
/** @typedef {import('./chain-packages.cjs').ChainNetworkRow} ChainNetworkRow */
/** @typedef {import('./chain-packages.cjs').ConfigField} ConfigField */
/** @typedef {{ path: string, content: string }} OutputFile */

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), '../..')
const {
    bakedFields,
    chainIdsOf,
    chainPackageScopeConfigKeys,
    loadChainPackages,
    resolveNetworkConfig,
} = createRequire(import.meta.url)('./chain-packages.cjs')

const TURBO_JSON = 'turbo.json'
const MOBILE_MANIFEST = 'apps/mobile/package.json'
const BOOTSTRAP = 'apps/mobile/src/bootstrap'
const CHAIN_UI = 'apps/mobile/src/modules/chain-ui'
const CONTRACT = "'@perawallet/wallet-core-chain-contract'"

// --- validation -------------------------------------------------------------

const isText = value => typeof value === 'string' && value.length > 0
const isRecord = value =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
const isTimeout = value => Number.isInteger(value) && value > 0

/** @type {Record<string, (value: any) => boolean>} */
const FIELDS = {
    family: isText,
    dappProvider: value =>
        value === undefined ||
        (typeof value === 'string' && /^[a-z][a-z0-9-]*$/.test(value)),
    chains: value => isRecord(value) && Object.keys(value).length > 0,
    modulesExport: value => value === undefined || isText(value),
    isBuildGated: value => typeof value === 'boolean',
    uiModule: isText,
    uriSchemes: Array.isArray,
    hasPartnerServices: value => typeof value === 'boolean',
    requestTimeouts: value =>
        isTimeout(value?.readMs) && isTimeout(value?.submitMs),
    addressFormats: value =>
        value?.listed?.shape instanceof RegExp &&
        typeof value.listed.isCaseSensitive === 'boolean' &&
        value.logged instanceof RegExp,
    sdks: Array.isArray,
    lintTerms: isRecord,
}

/** @param {readonly ChainPackage[]} packages */
const chainsByPosition = packages =>
    packages
        .flatMap(chainPackage =>
            chainIdsOf(chainPackage).map(chainId => ({
                chainId,
                position: chainPackage.chains[chainId].position,
                chainPackage,
            })),
        )
        .sort((a, b) => a.position - b.position)

const namesOf = record => Object.keys(record ?? {}).sort().join(', ')

/**
 * @param {string} dir
 * @param {string} chainId
 * @param {ChainPackage['chains'][string]} chain
 */
const validateNetworks = (dir, chainId, { networks, customNode }) => {
    const fail = problem => {
        throw new Error(`${dir}: chain "${chainId}" ${problem}`)
    }
    for (const { id, config } of networks) {
        if (!isRecord(config?.endpoints) || config.explorerUrl === undefined) {
            fail('has a network with no config endpoints or explorerUrl')
        }
        // The app drops either one that comes without the other.
        if (Boolean(config.peraServices) !== Boolean(config.deployment)) {
            fail(
                `declares only one of deployment and peraServices on "${id}"`,
            )
        }
        for (const [name, value] of Object.entries(config.endpoints)) {
            // A list is baked from its env alone.
            if (value.maxUrls > 1 && value.fallback !== undefined) {
                fail(`gives the endpoint list "${name}" a fallback on "${id}"`)
            }
        }
    }
    const [first] = networks
    for (const [part, label] of [
        ['endpoints', 'endpoint'],
        ['params', 'param'],
    ]) {
        const expected = namesOf(first.config[part])
        if (networks.some(n => namesOf(n.config[part]) !== expected)) {
            fail(`has networks declaring different ${label} names`)
        }
    }
    // Only a customNode chain reads its own endpoints; any other is handed one
    // list per network.
    if (!customNode && Object.keys(first.config.endpoints).length !== 1) {
        fail('must declare exactly one endpoint without a customNode')
    }
    // A name no saved node holds would leave every one of them incomplete.
    if (customNode) {
        const names = [
            ...Object.keys(first.config.endpoints).map(name => `${name}Url`),
            ...Object.keys(first.config.params ?? {}),
        ]
        const required = customNode.requiredFields ?? []
        if (!required.length || !required.every(name => names.includes(name))) {
            fail(`needs customNode.requiredFields drawn from ${names.join(', ')}`)
        }
    }
}

/**
 * Every baked value, once per key, in chain and network order.
 *
 * @param {readonly ChainPackage[]} packages
 * @returns {Map<string, ConfigField>}
 */
const configFields = packages => {
    const fields = new Map()
    const declaredBy = new Map()
    for (const { chainId, chainPackage } of chainsByPosition(packages)) {
        for (const network of chainPackage.networks[chainId]) {
            for (const [, field] of bakedFields(chainId, network)) {
                const previous = fields.get(field.key)
                if (
                    previous !== undefined &&
                    JSON.stringify(previous) !== JSON.stringify(field)
                ) {
                    throw new Error(
                        `${chainPackage.dir}: config key "${field.key}" has two definitions`,
                    )
                }
                if (field.kind === 'url' && field.fallback === '') {
                    throw new Error(
                        `${chainPackage.dir}: ${field.key} is a URL with no fallback`,
                    )
                }
                // Only an endpoint is read as a list.
                if (field.maxUrls > 1 && field.kind !== 'urls') {
                    throw new Error(
                        `${chainPackage.dir}: ${field.key} takes maxUrls but isn't an endpoint`,
                    )
                }
                // generate-config.sh checks a required key only for the first
                // chain that declares it.
                const owner = declaredBy.get(field.key) ?? chainId
                if (field.isRequired && owner !== chainId) {
                    throw new Error(
                        `${chainPackage.dir}: required config key "${field.key}" is shared by chains "${owner}" and "${chainId}"`,
                    )
                }
                declaredBy.set(field.key, chainId)
                fields.set(field.key, field)
            }
        }
    }
    return fields
}

/**
 * @param {readonly ChainPackage[]} packages
 * @throws with the package and field at fault
 */
export const validateDescriptors = packages => {
    const familyOwners = new Map()
    const providerOwners = new Map()
    for (const chainPackage of packages) {
        const { dir, family } = chainPackage
        for (const [field, isValid] of Object.entries(FIELDS)) {
            if (!isValid(chainPackage[field])) {
                throw new Error(`${dir}: ${field} is missing or invalid`)
            }
        }
        // Only one chain of a lone `chainModule` export would reach the app.
        if (!chainPackage.modulesExport && chainIdsOf(chainPackage).length > 1) {
            throw new Error(
                `${dir}: modulesExport is required with more than one chain`,
            )
        }
        if (familyOwners.has(family)) {
            throw new Error(
                `Family "${family}" is declared by both ${familyOwners.get(family)} and ${dir}`,
            )
        }
        familyOwners.set(family, dir)
        const { dappProvider } = chainPackage
        if (dappProvider !== undefined) {
            if (providerOwners.has(dappProvider)) {
                throw new Error(
                    `Provider "${dappProvider}" is declared by both ${providerOwners.get(dappProvider)} and ${dir}`,
                )
            }
            providerOwners.set(dappProvider, dir)
            const script = `apps/browser/src/content/providers/${dappProvider}.ts`
            if (!existsSync(join(REPO_ROOT, script))) {
                throw new Error(
                    `${dir}: dappProvider "${dappProvider}" has no ${script}`,
                )
            }
        }
        for (const [chainId, chain] of Object.entries(chainPackage.chains)) {
            if (!Number.isInteger(chain.position) || chain.position < 1) {
                throw new Error(`${dir}: chain "${chainId}" has no position`)
            }
            if (!Array.isArray(chain.networks) || chain.networks.length === 0) {
                throw new Error(`${dir}: chain "${chainId}" has no networks`)
            }
            validateNetworks(dir, chainId, chain)
        }
    }

    const chains = chainsByPosition(packages)
    chains.forEach(({ chainId, position }, index) => {
        const previous = chains[index - 1]
        if (previous?.position === position) {
            throw new Error(
                `Chains "${previous.chainId}" and "${chainId}" both have position ${position}`,
            )
        }
        if (position !== index + 1) {
            const found = chains.map(c => `${c.chainId}=${c.position}`)
            throw new Error(
                `Chain positions must run 1 to ${chains.length} with no gaps: ${found.join(', ')}`,
            )
        }
    })

    const homes = chains
        .filter(c => c.chainPackage.chains[c.chainId].isHome)
        .map(c => c.chainId)
    if (homes.length !== 1) {
        throw new Error(
            `Exactly one chain must be marked isHome, found: ${homes.join(', ') || 'none'}`,
        )
    }
    configFields(packages)

    const listed = new Set(packages.map(chainPackage => chainPackage.dir))
    for (const dir of readdirSync(join(REPO_ROOT, 'packages'))) {
        const descriptor = `packages/${dir}/chain-package.cjs`
        if (!listed.has(dir) && existsSync(join(REPO_ROOT, descriptor))) {
            throw new Error(
                `${descriptor} isn't listed in CHAIN_PACKAGE_DIRS (tools/dev/chain-packages.cjs)`,
            )
        }
    }
}

// --- source text ------------------------------------------------------------

const capitalize = word => word.charAt(0).toUpperCase() + word.slice(1)
const camelCase = id => id.replace(/-(\w)/g, (_, c) => c.toUpperCase())
const pascalCase = id => capitalize(camelCase(id))
const constantCase = id => id.toUpperCase().replace(/-/g, '_')

const quote = text =>
    `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
// String.raw keeps a regex source readable where it can hold it.
const patternText = source =>
    source.includes('\\') && !/`|\$\{|\\$/.test(source)
        ? `String.raw\`${source}\``
        : quote(source)
const propertyKey = name =>
    /^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name)
const numberText = value =>
    value.toLocaleString('en-US').replaceAll(',', '_')

const indent = text => text.replace(/^(?=.)/gm, '    ')
/** @param {string[]} lines */
const block = (open, lines, close) =>
    lines.length === 0
        ? `${open}${close}`
        : `${open}\n${indent(lines.map(line => `${line},`).join('\n'))}\n${close}`
/** @param {[string, string][]} entries */
const objectText = entries =>
    block(
        '{',
        entries.map(([name, value]) => `${propertyKey(name)}: ${value}`),
        '}',
    )
const arrayText = items => block('[', items, ']')
/** Plain data as source text. */
const valueText = value => {
    if (typeof value === 'string') return quote(value)
    if (typeof value === 'number') return numberText(value)
    if (Array.isArray(value)) return arrayText(value.map(valueText))
    if (isRecord(value)) {
        return objectText(
            Object.entries(value).map(([name, v]) => [name, valueText(v)]),
        )
    }
    return String(value)
}
const importText = (names, from) => {
    const line = `import { ${names.join(', ')} } from ${from}`
    return line.length <= 80
        ? line
        : `${block('import {', names, '}')} from ${from}`
}

export const readLicenceHeader = () => {
    const source = readFileSync(
        join(REPO_ROOT, 'lanekeep/shared/copyright.ts'),
        'utf8',
    )
    const header = /COPYRIGHT_HEADER = `([^`]*)`/.exec(source)?.[1]
    if (!header) throw new Error('No COPYRIGHT_HEADER in lanekeep/shared')
    return header
}

/** @param {string[]} sections blank-line separated; empty ones are dropped */
const fileText = (header, sections) =>
    [
        header,
        "// Generated by tools/dev/generate-chain-registry.mjs, don't edit",
        ...sections.filter(Boolean),
    ].join('\n\n') + '\n'

// --- outputs ----------------------------------------------------------------

/** @param {ConfigField} field */
const fieldText = ({ env, kind, fallback, maxUrls, allowed }) =>
    valueText({
        env,
        kind,
        ...((kind === 'url' || kind === 'text') && { fallback }),
        ...(kind === 'urls' && { maxUrls }),
        ...(kind === 'services' && { allowed }),
    })

/** @param {string | ConfigField} value */
const sourceValue = value =>
    typeof value === 'string' ? value : { field: value.key }

const sourceValues = record =>
    Object.fromEntries(
        Object.entries(record).map(([name, value]) => [
            name,
            sourceValue(value),
        ]),
    )

/** @param {string} chainId @param {ChainNetworkRow} network */
const networkSource = (chainId, network) => {
    const config = resolveNetworkConfig(chainId, network)
    const { deployment, peraServices } = config
    return {
        endpoints: sourceValues(config.endpoints),
        explorerUrl: sourceValue(config.explorerUrl),
        dispenserUrl: sourceValue(config.dispenserUrl),
        params: sourceValues(config.params),
        ...(deployment && { deployment }),
        peraServices:
            typeof peraServices === 'string'
                ? peraServices
                : sourceValue(peraServices),
    }
}

const emptied = record =>
    Object.fromEntries(Object.keys(record ?? {}).map(name => [name, '']))

/** The slot a saved node is laid over: the chain's shape with every value empty. */
const customNodeSource = ([{ config }]) => ({
    endpoints: emptied(config.endpoints),
    explorerUrl: '',
    dispenserUrl: '',
    params: emptied(config.params),
    peraServices: 'none',
    isCustomNode: true,
})

/** @param {ChainPackage} chainPackage @param {string} chainId */
const chainSource = (chainPackage, chainId) => {
    const { networks, customNode } = chainPackage.chains[chainId]
    const rows = Object.fromEntries(
        networks.map(network => [network.id, networkSource(chainId, network)]),
    )
    if (customNode) rows.custom = customNodeSource(networks)
    return {
        hasPartnerServices: chainPackage.hasPartnerServices,
        customNodeFields: customNode?.requiredFields ?? [],
        networks: rows,
    }
}

/**
 * Each output's path and sections.
 *
 * @param {readonly ChainPackage[]} packages
 * @returns {[string, string[]][]}
 */
const sourceFiles = packages => {
    const chains = chainsByPosition(packages)
    const chainIds = chains.map(chain => chain.chainId)
    // A family sits where its first chain does, so the list only ever grows at
    // the end.
    const families = [...new Set(chains.map(chain => chain.chainPackage))]
    const perFamily = value =>
        objectText(families.map(p => [p.family, value(p)]))
    const perChain = value =>
        objectText(
            chains.map(c => [c.chainId, value(c.chainPackage, c.chainId)]),
        )

    const chainLists = [
        `export const CHAIN_IDS = ${arrayText(chainIds.map(quote))} as const`,
        `export const CHAIN_FAMILIES = [${families.map(p => quote(p.family)).join(', ')}] as const`,
    ]
    const home = chains.find(c => c.chainPackage.chains[c.chainId].isHome)
    const chainNetworks = perFamily(p =>
        objectText(
            chains
                .filter(c => c.chainPackage === p)
                .map(c => [
                    c.chainId,
                    valueText({
                        networks: p.networks[c.chainId].map(
                            ({ config, ...identity }) => identity,
                        ),
                    }),
                ]),
        ),
    )

    const moduleImports = packages.map(p => {
        if (p.isBuildGated) return undefined
        const name = p.modulesExport ?? 'chainModule'
        const alias = p.modulesExport ?? `${camelCase(p.family)}ChainModule`
        return importText(
            [name === alias ? name : `${name} as ${alias}`],
            quote(p.package),
        )
    })
    const gatedImports = packages
        .filter(p => p.isBuildGated)
        .map(p =>
            importText(
                [`${camelCase(p.family)}ChainModules`],
                quote(`./${p.family}-chain-modules.generated`),
            ),
        )
    const moduleEntries = packages.map(p => {
        if (p.isBuildGated) return `...${camelCase(p.family)}ChainModules`
        if (p.modulesExport) return `...${p.modulesExport}`
        const [chainId] = chainIdsOf(p)
        return `${propertyKey(chainId)}: ${camelCase(p.family)}ChainModule`
    })

    const gatedFiles = packages
        .filter(p => p.isBuildGated)
        .flatMap(p => {
            const name = `${camelCase(p.family)}ChainModules`
            const types = `import type { ChainId, ChainModule } from ${CONTRACT}`
            const declaration = `export const ${name}: Partial<Record<ChainId, ChainModule>> =`
            const [chainId] = chainIdsOf(p)
            const real = p.modulesExport
                ? {
                      imported: `${p.modulesExport} as modules`,
                      value: 'modules',
                  }
                : {
                      imported: 'chainModule',
                      value: objectText([[chainId, 'chainModule']]),
                  }
            const base = `${BOOTSTRAP}/${p.family}-chain-modules.generated`
            return /** @type {[string, string[]][]} */ ([
                [
                    `${base}.ts`,
                    [
                        `${types}\n${importText([real.imported], quote(p.package))}`,
                        '// metro.config.js swaps this for the stub unless the baked CHAINS lists\n' +
                            "// one of the package's chains, which keeps it and its SDK out of the bundle.\n" +
                            `${declaration} ${real.value}`,
                    ],
                ],
                [`${base}.stub.ts`, [types, `${declaration} {}`]],
            ])
        })

    const chainUiImports = packages.map(p =>
        importText(
            [`${camelCase(p.uiModule)}ChainUi`, `${camelCase(p.family)}ChainUiOverrides`],
            quote(`@modules/${p.uiModule}/chain-ui`),
        ),
    )
    const iconImports = packages.map(p => {
        const prefix = camelCase(p.uiModule)
        return importText(
            [
                `${prefix}ChainIcon`,
                `${prefix}NativeAssetGlyph`,
                `${prefix}NativeAssetIcon`,
            ],
            quote(`@modules/${p.uiModule}/chain-icons`),
        )
    })
    const iconMap = (name, type, suffix) =>
        `export const ${name}: Record<ChainFamily, ${type}> = ${perFamily(p => `${camelCase(p.uiModule)}${suffix}`)}`

    return [
        [
            'packages/chain-contract/src/models/chain-ids.generated.ts',
            [
                ...chainLists,
                `export const DEFAULT_HOME_CHAIN_ID = ${quote(home.chainId)}`,
            ],
        ],
        [
            'packages/chain-contract/src/models/chain-networks.generated.ts',
            [`export const CHAIN_NETWORKS = ${chainNetworks} as const`],
        ],
        [
            'lanekeep/shared/chains.generated.ts',
            [
                ...chainLists,
                'export type ChainFamilyName = (typeof CHAIN_FAMILIES)[number]',
                `export const CHAIN_TERMS: Readonly<\n    Record<ChainFamilyName, Readonly<Record<string, string>>>\n> = ${perFamily(
                    p =>
                        objectText(
                            Object.entries(p.lintTerms).map(([word, source]) => [
                                word,
                                patternText(source),
                            ]),
                        ),
                )}`,
                `export const CHAIN_UI_PACKAGES: readonly { module: string; pkg: string }[] = ${arrayText(
                    packages.map(
                        p =>
                            `{ module: ${quote(p.uiModule)}, pkg: ${quote(p.package)} }`,
                    ),
                )}`,
            ],
        ],
        [
            'packages/config/src/chain-request-timeouts.generated.ts',
            [
                `import type { ChainId } from ${CONTRACT}`,
                `export const CHAIN_REQUEST_TIMEOUTS: Record<\n    ChainId,\n    { readMs: number; submitMs: number }\n> = ${perChain(
                    ({ requestTimeouts: { readMs, submitMs } }) =>
                        `{ readMs: ${numberText(readMs)}, submitMs: ${numberText(submitMs)} }`,
                )}`,
            ],
        ],
        [
            'packages/config/src/scope-configs/scope-configs.generated.ts',
            [
                `import type { ChainId } from ${CONTRACT}\nimport type { ChainConfigSource, ConfigField } from './types'`,
                `export const CONFIG_FIELDS = ${objectText(
                    [...configFields(packages)].map(([key, field]) => [
                        key,
                        fieldText(field),
                    ]),
                )} as const satisfies Record<string, ConfigField>`,
                `export const CHAIN_CONFIG_SOURCES = ${perChain((p, chainId) =>
                    valueText(chainSource(p, chainId)),
                )} as const satisfies Record<\n    ChainId,\n    ChainConfigSource<keyof typeof CONFIG_FIELDS>\n>`,
            ],
        ],
        [
            'packages/shared/src/utils/address-formats.generated.ts',
            [
                `import type { ChainFamily } from ${CONTRACT}`,
                `export const CHAIN_ADDRESS_FORMATS: Readonly<Record<ChainFamily, RegExp>> = ${perFamily(
                    p => String(p.addressFormats.logged),
                )}`,
            ],
        ],
        [
            'packages/site-safety/src/address-formats.generated.ts',
            [
                `import type { ChainFamily } from ${CONTRACT}\nimport type { ListedAddressFormat } from './models'`,
                `export const CHAIN_LISTED_ADDRESS_FORMATS: Readonly<\n    Record<ChainFamily, ListedAddressFormat>\n> = ${perFamily(
                    ({ addressFormats: { listed } }) =>
                        `{ shape: ${String(listed.shape)}, isCaseSensitive: ${listed.isCaseSensitive} }`,
                )}`,
            ],
        ],
        [
            `${BOOTSTRAP}/chain-modules.generated.ts`,
            [
                [
                    `import type { ChainId, ChainModule } from ${CONTRACT}`,
                    ...moduleImports.filter(Boolean),
                    ...gatedImports,
                ].join('\n'),
                `export const chainModules: Partial<Record<ChainId, ChainModule>> = ${block('{', moduleEntries, '}')}`,
            ],
        ],
        ...gatedFiles,
        [
            `${CHAIN_UI}/registry.generated.ts`,
            [
                [...chainUiImports, "import type { ChainUiRegistry } from './types'"].join('\n'),
                `export const chainUiRegistry: ChainUiRegistry = ${objectText([
                    [
                        'families',
                        perFamily(p => `${camelCase(p.uiModule)}ChainUi`),
                    ],
                    [
                        'chains',
                        perFamily(p => `${camelCase(p.family)}ChainUiOverrides`),
                    ],
                ])}`,
            ],
        ],
        [
            `${CHAIN_UI}/icons.generated.ts`,
            [
                [
                    `import type { ChainFamily } from ${CONTRACT}`,
                    "import type { Optional } from '@perawallet/wallet-core-shared'",
                    ...iconImports,
                    "import type { ChainIconResolver, NativeAssetGlyph } from './types'",
                ].join('\n'),
                iconMap('CHAIN_ICONS', 'ChainIconResolver', 'ChainIcon'),
                iconMap(
                    'NATIVE_ASSET_ICONS',
                    'ChainIconResolver',
                    'NativeAssetIcon',
                ),
                iconMap(
                    'NATIVE_ASSET_GLYPHS',
                    'Optional<NativeAssetGlyph>',
                    'NativeAssetGlyph',
                ),
            ],
        ],
    ]
}

/** turbo matches a `*` in globalEnv against any run of characters. */
const isHashed = (name, globalEnv) =>
    globalEnv.some(entry =>
        entry.endsWith('*')
            ? name.startsWith(entry.slice(0, -1))
            : entry === name,
    )

/**
 * turbo.json hashing every env var a chain's config bakes: `<ID>_*` for one
 * named after its chain, else the name itself. Only adds: the file is otherwise
 * written by hand.
 *
 * @param {string} text
 * @param {readonly ChainPackage[]} packages
 */
const withGlobalEnv = (text, packages) => {
    const { globalEnv } = JSON.parse(text)
    const missing = []
    for (const { chainId, env } of chainPackageScopeConfigKeys(packages)) {
        if (isHashed(env, [...globalEnv, ...missing])) continue
        const prefix = `${constantCase(chainId)}_`
        missing.push(env.startsWith(prefix) ? `${prefix}*` : env)
    }
    if (missing.length === 0) return text
    return text.replace(
        /("globalEnv":\s*\[[^\]]*?)(\s*\])/,
        (_match, entries, close) =>
            entries +
            missing.map(entry => `,\n    ${JSON.stringify(entry)}`).join('') +
            close,
    )
}

/**
 * The app's manifest with every chain package as a dependency. Only adds, each
 * before the first name that sorts after it.
 *
 * @param {string} text
 * @param {readonly ChainPackage[]} packages
 */
const withDependencies = (text, packages) => {
    const { dependencies } = JSON.parse(text)
    const missing = packages
        .map(chainPackage => chainPackage.package)
        .filter(name => dependencies[name] === undefined)
    if (missing.length === 0) return text
    return text.replace(
        /("dependencies": \{\n)([\s\S]*?)(\n\s*\})/,
        (_match, open, body, close) => {
            const lines = body.replace(/$/, ',').split('\n')
            const [margin] = /^\s*/.exec(lines[0]) ?? ['']
            for (const name of missing) {
                const after = lines.findIndex(
                    line => line.trim().split('"')[1] > name,
                )
                lines.splice(
                    after === -1 ? lines.length : after,
                    0,
                    `${margin}"${name}": "workspace:*",`,
                )
            }
            return open + lines.join('\n').replace(/,$/, '') + close
        },
    )
}

/**
 * Every file the registry owns or adds to.
 *
 * @param {readonly ChainPackage[]} packages
 * @param {(path: string) => string} readOutput reads the two files shared with
 *   hand edits
 * @returns {OutputFile[]}
 */
export const chainRegistryFiles = (packages, readOutput) => {
    const header = readLicenceHeader()
    return [
        ...sourceFiles(packages).map(([path, sections]) => ({
            path,
            content: fileText(header, sections),
        })),
        {
            path: TURBO_JSON,
            content: withGlobalEnv(readOutput(TURBO_JSON), packages),
        },
        {
            path: MOBILE_MANIFEST,
            content: withDependencies(readOutput(MOBILE_MANIFEST), packages),
        },
    ]
}

// --- command line -----------------------------------------------------------

/** @param {string[]} args */
const run = args => {
    const isCheck = args.includes('--check')
    const outAt = args.indexOf('--out')
    const outDir = outAt === -1 ? REPO_ROOT : resolve(args[outAt + 1])
    const readOutput = path => readFileSync(join(outDir, path), 'utf8')

    const packages = loadChainPackages()
    validateDescriptors(packages)
    const stale = chainRegistryFiles(packages, readOutput).filter(
        ({ path, content }) =>
            !existsSync(join(outDir, path)) || readOutput(path) !== content,
    )

    if (isCheck) {
        for (const { path } of stale) {
            const reason = existsSync(join(outDir, path))
                ? 'out of date'
                : 'missing'
            console.log(`${reason}: ${path}`)
        }
        if (stale.length > 0) {
            console.error('Run pnpm generate:chain-registry and commit the result.')
            process.exitCode = 1
        }
        return
    }

    for (const { path, content } of stale) {
        mkdirSync(dirname(join(outDir, path)), { recursive: true })
        writeFileSync(join(outDir, path), content)
        console.log(`wrote ${path}`)
    }
    if (stale.some(({ path }) => path === MOBILE_MANIFEST)) {
        console.log(`${MOBILE_MANIFEST} gained a dependency: run pnpm install.`)
    }
}

// Node resolves symlinks in import.meta.url but not in argv.
if (process.argv[1] && realpathSync(process.argv[1]) === SCRIPT_PATH) {
    try {
        run(process.argv.slice(2))
    } catch (error) {
        console.error(`chain registry: ${error.message}`)
        process.exitCode = 1
    }
}
