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

// @ts-check
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require('fs')
const path = require('path')

// The developer screen gallery's only entry points. Everything else in the
// gallery (screens, gallery-catalog) is reachable solely through these two, so
// swapping them is what drops the whole tree from a production bundle.
const DEVELOPER_GALLERY_MODULES = [
    'src/routes/developer-gallery',
    'src/modules/settings/routes/developer-gallery',
]

const {
    CHAIN_PACKAGES,
    isChainPackageIncluded,
} = require('../../tools/dev/chain-packages.cjs')

/**
 * The mobile entry modules of every chain package the chain list leaves out.
 * Swapping them for their stubs drops the package and its SDK from the bundle.
 *
 * @param {readonly string[]} chainIds
 * @param {readonly import('../../tools/dev/chain-packages.cjs').ChainPackage[]} [packages]
 * @returns {string[]}
 */
const stubbedChainModules = (chainIds, packages = CHAIN_PACKAGES) =>
    packages
        .filter(chainPackage => !isChainPackageIncluded(chainPackage, chainIds))
        .flatMap(chainPackage => chainPackage.mobileStubbedModules)

// The E2E fixture deeplink's only entry points. It rewrites wallet state on
// command, so it ships only in a bundle built for a device test run.
const E2E_FIXTURE_MODULES = [
    'src/modules/deeplink/dev-e2e-fixture-parser',
    'src/modules/deeplink/handlers/useE2eFixtureDeeplink',
]

/**
 * The `appEnvironment` baked into packages/config/src/generated-env.ts, which
 * is exactly what `config.appEnvironment` reads at runtime. Undefined when the
 * file or the key is absent (the runtime then defaults to `development`).
 *
 * @param {string} generatedEnvPath
 * @returns {string | undefined}
 */
const readBakedAppEnvironment = generatedEnvPath => {
    if (!fs.existsSync(generatedEnvPath)) return undefined
    const source = fs.readFileSync(generatedEnvPath, 'utf8')
    return source.match(/^\s*appEnvironment:\s*"([^"]*)"/m)?.[1]
}

/**
 * The chain ids baked into packages/config/src/generated-env.ts, which is
 * exactly what `config.chains` reads at runtime. Undefined when the file or
 * the key is absent (the runtime then defaults to Algorand alone).
 *
 * @param {string} generatedEnvPath
 * @returns {string[] | undefined}
 */
const readBakedChainIds = generatedEnvPath => {
    if (!fs.existsSync(generatedEnvPath)) return undefined
    const source = fs.readFileSync(generatedEnvPath, 'utf8')
    const list = source.match(/^\s*chainIds:\s*"([^"]*)"/m)?.[1]
    return list
        ?.split(',')
        .map(id => id.trim())
        .filter(Boolean)
}

/**
 * Either source saying production excludes the gallery: the baked value is
 * what the app will report at runtime, and APP_ENV covers a bundle started
 * before generate-config.sh rewrote the file.
 *
 * @param {{ bakedAppEnvironment?: string, appEnv?: string }} sources
 * @returns {boolean}
 */
const isDeveloperGalleryIncluded = ({ bakedAppEnvironment, appEnv }) =>
    bakedAppEnvironment !== 'production' && appEnv !== 'production'

/**
 * Opt-in only: `E2E_FIXTURES` must EQUAL '1', so an unset or mistyped value
 * stubs. A production bundle that asks for it throws instead of quietly
 * stubbing, so a misconfigured release pipeline fails loudly.
 *
 * @param {{ e2eFixtures?: string, bakedAppEnvironment?: string, appEnv?: string }} sources
 * @returns {boolean}
 */
const isE2eFixturesIncluded = ({ e2eFixtures, bakedAppEnvironment, appEnv }) => {
    if (e2eFixtures !== '1') return false
    if (bakedAppEnvironment === 'production' || appEnv === 'production') {
        throw new Error(
            'E2E_FIXTURES=1 is refused for a production bundle: the fixture deeplink rewrites wallet state.',
        )
    }
    return true
}

/**
 * Opt-in only, like the E2E fixtures: `BENCH` must EQUAL '1'. The benchmark
 * app wipes and reseeds its storage, so a production bundle that asks for it
 * throws instead of quietly building the wrong app.
 *
 * @param {{ bench?: string, bakedAppEnvironment?: string, appEnv?: string }} sources
 * @returns {boolean}
 */
const isBenchBuild = ({ bench, bakedAppEnvironment, appEnv }) => {
    if (bench !== '1') return false
    if (bakedAppEnvironment === 'production' || appEnv === 'production') {
        throw new Error('BENCH=1 is refused for a production bundle.')
    }
    return true
}

/**
 * Opt-in only, like the benchmark app: `UPGRADE_CHECK` must EQUAL '1'. The
 * check wipes the database and cuts key-value files short, so a production
 * bundle that asks for it throws. It also needs the bench identity (no
 * entitlements, its own app id), so it throws without `BENCH=1` too.
 *
 * @param {{ upgradeCheck?: string, bench?: string, bakedAppEnvironment?: string, appEnv?: string }} sources
 * @returns {boolean}
 */
const isUpgradeCheckBuild = ({
    upgradeCheck,
    bench,
    bakedAppEnvironment,
    appEnv,
}) => {
    if (upgradeCheck !== '1') return false
    if (bakedAppEnvironment === 'production' || appEnv === 'production') {
        throw new Error('UPGRADE_CHECK=1 is refused for a production bundle.')
    }
    if (bench !== '1') {
        throw new Error(
            'UPGRADE_CHECK=1 needs BENCH=1: the check runs under the bench identity.',
        )
    }
    return true
}

// Packages only specs may load. Metro maps every `@perawallet/wallet-core-*` to
// its source whether the app lists it or not, so leaving one out of the
// manifests doesn't keep it out of a bundle.
const TEST_ONLY_PACKAGES = ['chain-fixture', 'conformance-core']

/**
 * @param {string} filePath a resolved module path
 */
const assertNotTestOnly = filePath => {
    const name = TEST_ONLY_PACKAGES.find(packageName =>
        filePath.startsWith(
            path.resolve(__dirname, '../../packages', packageName) + path.sep,
        ),
    )
    if (name) {
        throw new Error(
            `${filePath} belongs to the test-only package "${name}", which no app build may load.`,
        )
    }
}

/**
 * Throws on an import of a library that belongs to a chain family the build
 * leaves out, so the file that leaked it is named.
 *
 * @param {string} moduleName the import specifier
 * @param {string} originModulePath the importing file
 * @param {readonly string[]} sdks
 */
const assertSdkIncluded = (moduleName, originModulePath, sdks) => {
    const sdk = sdks.find(
        name => moduleName === name || moduleName.startsWith(`${name}/`),
    )
    if (sdk) {
        throw new Error(
            `${originModulePath} imports "${moduleName}", but CHAINS lists no chain of the family that owns ${sdk}.`,
        )
    }
}

/**
 * Maps each module's resolved `.ts` path to its sibling `.stub.ts`.
 *
 * @param {string} projectRoot
 * @param {string[]} modulePaths relative to projectRoot, without extension
 * @returns {Record<string, string>}
 */
const toStubMap = (projectRoot, modulePaths) =>
    Object.fromEntries(
        modulePaths.map(modulePath => [
            path.resolve(projectRoot, `${modulePath}.ts`),
            path.resolve(projectRoot, `${modulePath}.stub.ts`),
        ]),
    )

module.exports = {
    DEVELOPER_GALLERY_MODULES,
    E2E_FIXTURE_MODULES,
    TEST_ONLY_PACKAGES,
    assertNotTestOnly,
    assertSdkIncluded,
    isChainPackageIncluded,
    isDeveloperGalleryIncluded,
    isBenchBuild,
    isUpgradeCheckBuild,
    isE2eFixturesIncluded,
    readBakedAppEnvironment,
    readBakedChainIds,
    stubbedChainModules,
    toStubMap,
}
