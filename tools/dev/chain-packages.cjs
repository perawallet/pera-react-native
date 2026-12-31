// tools/dev/chain-packages.cjs
// Every chain package the app ships, each described by its own
// chain-package.cjs. The build reads from it the mobile entry modules Metro
// swaps for their `.stub.ts` twins and the per-network config keys
// generate-config.sh bakes, and generate-chain-registry.mjs writes every file
// that repeats the chain list or a network's config.
//
// Run directly, it prints one line per entry for generate-config.sh:
//   chain <chainId> <CAPABILITIES_ENV> <capabilitiesKey>
//   scope <chainId> <required|optional> <ENV> <key> <package> <field>
// CHAIN_PACKAGES_TABLE swaps the table for a test fixture; generate-config.sh
// refuses it in a production build.

// @ts-check

const path = require('path')

/**
 * @typedef {{
 *   env?: string,
 *   key?: string,
 *   fallback?: string,
 *   isRequired?: boolean,
 *   maxUrls?: number,
 * }} BakedValue
 *   A value an env var can override. `env` and `key` default to
 *   `<CHAIN>_<NET>_<FIELD>` and `<chain><Net><Field>`, where the field of an
 *   endpoint `rpc` is `rpcUrl`. A required value's env must be set in any build
 *   whose CHAINS lists the chain, so two chains can't share one. `maxUrls` is
 *   for endpoints: one taking over one URL is a comma list and has no fallback,
 *   while a single URL needs one.
 * @typedef {string | BakedValue} ConfigValue a fixed string, or a baked one
 * @typedef {{
 *   endpoints: Readonly<Record<string, ConfigValue>>,
 *   explorerUrl: ConfigValue,
 *   dispenserUrl?: ConfigValue,
 *   params?: Readonly<Record<string, ConfigValue>>,
 *   deployment?: 'live' | 'developer',
 *   peraServices?: 'all' | { allowed: readonly string[] },
 * }} NetworkConfig
 *   `deployment` is the Pera deployment serving the network's chain data.
 *   It goes together with `peraServices`, which is every service or an env list
 *   drawn from `allowed`.
 * @typedef {{ id: string, tier: string, config: NetworkConfig } & Record<string, unknown>} ChainNetworkRow
 * @typedef {{
 *   env: string,
 *   key: string,
 *   kind: 'url' | 'urls' | 'text' | 'services',
 *   fallback: string,
 *   isRequired: boolean,
 *   maxUrls?: number,
 *   allowed?: readonly string[],
 * }} ConfigField
 * @typedef {{
 *   endpoints: Readonly<Record<string, string | ConfigField>>,
 *   explorerUrl: string | ConfigField,
 *   dispenserUrl: string | ConfigField,
 *   params: Readonly<Record<string, string | ConfigField>>,
 *   deployment: 'live' | 'developer' | undefined,
 *   peraServices: 'all' | 'none' | ConfigField,
 * }} ResolvedNetworkConfig
 * @typedef {{
 *   family: string,
 *   dappProvider?: string,
 *   chains: Readonly<Record<string, {
 *     position: number,
 *     isHome?: true,
 *     customNode?: { requiredFields: readonly string[] },
 *     networks: readonly ChainNetworkRow[],
 *   }>>,
 *   modulesExport?: string,
 *   isBuildGated: boolean,
 *   uiModule: string,
 *   uriSchemes: readonly string[],
 *   hasPartnerServices: boolean,
 *   requestTimeouts: { readMs: number, submitMs: number },
 *   addressFormats: {
 *     listed: { shape: RegExp, isCaseSensitive: boolean },
 *     logged: RegExp,
 *   },
 *   sdks: readonly string[],
 *   lintTerms: Readonly<Record<string, string>>,
 * }} ChainPackageDescriptor
 *   What a package's chain-package.cjs exports. `dappProvider` tags the family's
 *   page messages and names its script, apps/browser/src/content/providers/<id>.ts.
 *   `position` is the chain's place in CHAIN_IDS, from 1. `isHome` marks the
 *   one chain a build can't leave out. `customNode` gives the chain a `custom`
 *   network holding a node the user saves, usable once it has every
 *   `requiredFields` name, each an `<endpoint>Url` or a param.
 *   `hasPartnerServices` says whether Bidali and Baanx serve its chains.
 *   `modulesExport` names the package export holding a chain id to module map;
 *   without it the package exports one `chainModule`.
 *   Metro stubs a build-gated package out of a build whose CHAINS lists none of
 *   its chains. `uiModule` is a folder under apps/mobile/src/modules. Only the
 *   package may depend on its `sdks` at runtime. `lintTerms` maps a word to a
 *   regex source without lookarounds or flags.
 * @typedef {ChainPackageDescriptor & {
 *   dir: string,
 *   package: string,
 *   networks: Readonly<Record<string, readonly ChainNetworkRow[]>>,
 *   mobileStubbedModules: readonly string[],
 * }} ChainPackage
 *   `mobileStubbedModules` are relative to apps/mobile, without extension, and
 *   each has a sibling `.stub.ts`.
 * @typedef {{ chainId: string, env: string, key: string }} ChainCapabilityConfigKey
 * @typedef {{
 *   package: string,
 *   chainId: string,
 *   network: ChainNetworkRow,
 *   field: string,
 *   env: string,
 *   key: string,
 *   isRequired: boolean,
 * }} ChainScopeConfigKey
 */

// Append only: CHAIN_FAMILIES and the app's chain registration follow it.
/** @type {readonly string[]} */
const CHAIN_PACKAGE_DIRS = ['chain-algorand', 'chain-ethereum']

const EVM_CHAIN_PACKAGE = '@perawallet/wallet-core-chain-ethereum'

/**
 * @param {string} dir the package's folder under packages/
 * @param {ChainPackageDescriptor} descriptor
 * @returns {ChainPackage}
 */
const toChainPackage = (dir, descriptor) => {
    // Checked here too: Metro and the app config load the table without the
    // generator's validator.
    if (!descriptor.chains) {
        throw new Error(`${dir}: chains is missing or invalid`)
    }
    return {
        ...descriptor,
        dir,
        package: `@perawallet/wallet-core-${dir}`,
        networks: Object.fromEntries(
            Object.entries(descriptor.chains).map(
                ([chainId, { networks }]) => [chainId, networks],
            ),
        ),
        mobileStubbedModules: descriptor.isBuildGated
            ? [
                  `src/bootstrap/${descriptor.family}-chain-modules.generated`,
                  `src/modules/${descriptor.uiModule}/chain-ui`,
              ]
            : [],
    }
}

/** @type {readonly ChainPackage[]} */
const CHAIN_PACKAGES = CHAIN_PACKAGE_DIRS.map(dir =>
    toChainPackage(dir, require(`../../packages/${dir}/chain-package.cjs`)),
)

/** @param {string} word */
const capitalize = word => word.charAt(0).toUpperCase() + word.slice(1)
/** @param {string} id */
const pascalCase = id => id.split('-').map(capitalize).join('')
/** @param {string} id */
const envName = id => id.toUpperCase().replace(/-/g, '_')
/** @param {string} name camelCase */
const snakeCase = name => name.replace(/[A-Z]/g, c => `_${c}`).toUpperCase()

/**
 * @param {ChainPackage} chainPackage
 * @returns {string[]}
 */
const chainIdsOf = chainPackage => Object.keys(chainPackage.networks)

/**
 * Whether a build's chain list ships any chain the package serves, and so
 * needs the package's code.
 *
 * @param {ChainPackage} chainPackage
 * @param {readonly string[]} chainIds
 * @returns {boolean}
 */
const isChainPackageIncluded = (chainPackage, chainIds) =>
    chainIdsOf(chainPackage).some(chainId => chainIds.includes(chainId))

/**
 * The libraries no bundle for this chain list may hold.
 *
 * @param {readonly string[]} chainIds
 * @param {readonly ChainPackage[]} [packages]
 * @returns {string[]}
 */
const leftOutSdks = (chainIds, packages = CHAIN_PACKAGES) =>
    packages
        .filter(
            chainPackage =>
                chainPackage.isBuildGated &&
                !isChainPackageIncluded(chainPackage, chainIds),
        )
        .flatMap(chainPackage => chainPackage.sdks)

/**
 * @param {readonly ChainPackage[]} [packages]
 * @returns {ChainCapabilityConfigKey[]}
 */
const chainPackageCapabilityConfigKeys = (packages = CHAIN_PACKAGES) =>
    packages.flatMap(chainPackage =>
        chainIdsOf(chainPackage).map(chainId => ({
            chainId,
            env: `CHAIN_${envName(chainId)}_CAPABILITIES`,
            key: `chain${pascalCase(chainId)}Capabilities`,
        })),
    )

/** @param {string} endpoint */
const endpointField = endpoint => `${endpoint}Url`

/**
 * A network's config with every part present and every baked value named.
 *
 * @param {string} chainId
 * @param {ChainNetworkRow} network
 * @returns {ResolvedNetworkConfig}
 */
const resolveNetworkConfig = (chainId, network) => {
    const {
        endpoints,
        explorerUrl,
        dispenserUrl = '',
        params = {},
        deployment,
        peraServices,
    } = network.config

    /**
     * @param {string} field camelCase
     * @param {BakedValue} value
     * @param {ConfigField['kind']} kind
     * @returns {ConfigField}
     */
    const named = (field, value, kind) => ({
        env:
            value.env ??
            `${envName(chainId)}_${envName(network.id)}_${snakeCase(field)}`,
        key:
            value.key ??
            `${chainId}${pascalCase(network.id)}${capitalize(field)}`,
        kind,
        fallback: value.fallback ?? '',
        isRequired: value.isRequired ?? false,
        ...(value.maxUrls !== undefined && { maxUrls: value.maxUrls }),
    })
    /** @param {string} field @param {ConfigValue} value @param {ConfigField['kind']} kind */
    const resolved = (field, value, kind) =>
        typeof value === 'string' ? value : named(field, value, kind)

    return {
        endpoints: Object.fromEntries(
            Object.entries(endpoints).map(([name, value]) => {
                const isList =
                    typeof value !== 'string' && (value.maxUrls ?? 1) > 1
                return [
                    name,
                    resolved(
                        endpointField(name),
                        value,
                        isList ? 'urls' : 'url',
                    ),
                ]
            }),
        ),
        explorerUrl: resolved('explorerUrl', explorerUrl, 'url'),
        dispenserUrl: resolved('dispenserUrl', dispenserUrl, 'text'),
        params: Object.fromEntries(
            Object.entries(params).map(([name, value]) => [
                name,
                resolved(name, value, 'text'),
            ]),
        ),
        deployment,
        peraServices:
            typeof peraServices === 'object'
                ? {
                      ...named('peraServices', {}, 'services'),
                      allowed: peraServices.allowed,
                  }
                : (peraServices ?? 'none'),
    }
}

/**
 * @param {string} chainId
 * @param {ChainNetworkRow} network
 * @returns {[string, ConfigField][]} each baked value with its field name
 */
const bakedFields = (chainId, network) => {
    const config = resolveNetworkConfig(chainId, network)
    const values = /** @type {[string, string | ConfigField][]} */ ([
        ...Object.entries(config.endpoints).map(([name, value]) => [
            endpointField(name),
            value,
        ]),
        ['explorerUrl', config.explorerUrl],
        ['dispenserUrl', config.dispenserUrl],
        ...Object.entries(config.params),
        ['peraServices', config.peraServices],
    ])
    return /** @type {[string, ConfigField][]} */ (
        values.filter(([, value]) => typeof value !== 'string')
    )
}

/**
 * Each key once: a value two networks share, such as an API key, is listed
 * under the first.
 *
 * @param {readonly ChainPackage[]} [packages]
 * @returns {ChainScopeConfigKey[]}
 */
const chainPackageScopeConfigKeys = (packages = CHAIN_PACKAGES) => {
    const keys = packages.flatMap(chainPackage =>
        chainIdsOf(chainPackage).flatMap(chainId =>
            chainPackage.networks[chainId].flatMap(network =>
                bakedFields(chainId, network).map(
                    ([field, { env, key, isRequired }]) => ({
                        package: chainPackage.package,
                        chainId,
                        network,
                        field,
                        env,
                        key,
                        isRequired,
                    }),
                ),
            ),
        ),
    )
    const listed = new Set()
    return keys.filter(({ key }) => !listed.has(key) && listed.add(key))
}

/**
 * Throws on a name the table lacks, so a renamed package fails its callers
 * instead of handing them an empty chain or key list.
 *
 * @param {string} name
 * @param {readonly ChainPackage[]} [packages]
 * @returns {ChainPackage}
 */
const chainPackageNamed = (name, packages = CHAIN_PACKAGES) => {
    const chainPackage = packages.find(entry => entry.package === name)
    if (chainPackage === undefined) {
        throw new Error(`No chain package named ${name} in the table`)
    }
    return chainPackage
}

/**
 * One package's keys for one config field. Throws when there are none, so a
 * renamed field can't turn a check over them into a no-op.
 *
 * @param {string} packageName
 * @param {string} fieldName camelCase
 * @param {readonly ChainPackage[]} [packages]
 * @returns {ChainScopeConfigKey[]}
 */
const chainPackageFieldConfigKeys = (
    packageName,
    fieldName,
    packages = CHAIN_PACKAGES,
) => {
    const keys = chainPackageScopeConfigKeys([
        chainPackageNamed(packageName, packages),
    ]).filter(keys => keys.field === fieldName)
    if (keys.length === 0) {
        throw new Error(`${packageName} bakes no ${fieldName} config key`)
    }
    return keys
}

/**
 * Throws on a table the build would bake wrong. A hyphenated chain id gets its
 * capability list baked under a key packages/config never reads.
 *
 * @param {readonly ChainPackage[]} packages
 */
const validateChainPackages = packages => {
    /** @type {Map<string, string>} */
    const servedBy = new Map()
    for (const chainPackage of packages) {
        for (const chainId of chainIdsOf(chainPackage)) {
            if (!/^[a-z0-9]+$/.test(chainId)) {
                throw new Error(
                    `${chainPackage.package} serves chain "${chainId}": chain ids must be one lowercase word`,
                )
            }
            const owner = servedBy.get(chainId)
            if (owner !== undefined) {
                throw new Error(
                    `Chain "${chainId}" is served by both ${owner} and ${chainPackage.package}`,
                )
            }
            servedBy.set(chainId, chainPackage.package)
        }
    }
}

/**
 * The table this run uses: the committed one, or the one CHAIN_PACKAGES_TABLE
 * points at.
 *
 * @returns {readonly ChainPackage[]}
 */
const loadChainPackages = () => {
    const tablePath = process.env.CHAIN_PACKAGES_TABLE
    /** @type {readonly ChainPackage[]} */
    const packages = tablePath
        ? require(path.resolve(tablePath)).CHAIN_PACKAGES
        : CHAIN_PACKAGES
    validateChainPackages(packages)
    return packages
}

/**
 * @param {readonly ChainPackage[]} [packages]
 * @returns {string[]}
 */
const chainUriSchemes = (packages = CHAIN_PACKAGES) =>
    packages.flatMap(chainPackage => chainPackage.uriSchemes)

module.exports = {
    CHAIN_PACKAGES,
    CHAIN_PACKAGE_DIRS,
    EVM_CHAIN_PACKAGE,
    bakedFields,
    chainIdsOf,
    chainPackageCapabilityConfigKeys,
    chainPackageFieldConfigKeys,
    chainPackageNamed,
    chainPackageScopeConfigKeys,
    chainUriSchemes,
    isChainPackageIncluded,
    leftOutSdks,
    loadChainPackages,
    resolveNetworkConfig,
    toChainPackage,
    validateChainPackages,
}

if (require.main === module) {
    const packages = loadChainPackages()
    const lines = [
        ...chainPackageCapabilityConfigKeys(packages).map(c =>
            ['chain', c.chainId, c.env, c.key].join(' '),
        ),
        ...chainPackageScopeConfigKeys(packages).map(s =>
            [
                'scope',
                s.chainId,
                s.isRequired ? 'required' : 'optional',
                s.env,
                s.key,
                s.package,
                s.field,
            ].join(' '),
        ),
    ]
    process.stdout.write(`${lines.join('\n')}\n`)
}
