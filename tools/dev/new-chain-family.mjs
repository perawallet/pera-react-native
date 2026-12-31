#!/usr/bin/env node
// Creates packages/chain-<family> from the chain skeleton in chain-fixture and the
// app's chain UI files from the one in chain-ui, and wires both into the
// generated chain registry. A failure leaves the tree as it was.
//
//   pnpm chain:new <family>
//
// Node built-ins only: CI runs chain-new.test.sh without installing anything.

// @ts-check

import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    chainRegistryFiles,
    readLicenceHeader,
    validateDescriptors,
} from './generate-chain-registry.mjs'

/** @typedef {import('./chain-packages.cjs').ChainPackage} ChainPackage */
/** @typedef {{ path: string, content: string }} OutputFile */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const load = createRequire(import.meta.url)
const { CHAIN_PACKAGES, chainIdsOf, toChainPackage, validateChainPackages } =
    load('./chain-packages.cjs')

const TABLE = 'tools/dev/chain-packages.cjs'
const FIXTURE = 'packages/chain-fixture'
const SKELETON = `${FIXTURE}/src/skeleton`
const APP_SKELETON = 'apps/mobile/src/modules/chain-ui/skeleton'
// The package whose build setup a new one takes.
const BUILT = 'packages/chain-ethereum'
const REDACTION = 'packages/shared/src/utils/redaction.ts'
const ONE_FAMILY = 'name one family: pnpm chain:new <family>'
const THRESHOLDS_OFF =
    /(?:^ *\/\/.*\n)*^( *)coverage: \{ \.\.\.coverageConfig, thresholds: undefined \},$/m

/** @param {string} path */
const read = path => readFileSync(join(REPO_ROOT, path), 'utf8')
/** @param {string} word */
const capitalize = word => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * @param {string | undefined} family
 * @param {readonly ChainPackage[]} packages
 * @returns {string | undefined} why the name can't be used
 */
const familyNameError = (family, packages) => {
    if (family === undefined) return ONE_FAMILY
    if (!/^[a-z][a-z0-9]*$/.test(family)) {
        return `"${family}" must be lowercase letters and digits, starting with a letter`
    }
    if (family === 'skeleton') return '"skeleton" is the name being replaced'
    if (
        packages.some(
            p => p.family === family || chainIdsOf(p).includes(family),
        )
    ) {
        return `"${family}" is already a family or chain id`
    }
    const taken = [
        `packages/chain-${family}`,
        `apps/mobile/src/modules/${family}`,
    ].find(path => existsSync(join(REPO_ROOT, path)))
    return taken && `${taken} already exists`
}

/** @param {string} source @param {string} family */
const renamed = (source, family) =>
    source
        .replaceAll('skeleton', family)
        .replaceAll('Skeleton', capitalize(family))
        .replaceAll('SKELETON', family.toUpperCase())
        .replaceAll('fixtureScope', `${family}Scope`)
        // The generated lists hold the new id and family, so no cast is needed.
        // After the renames, or a name holding "skeleton" is renamed twice.
        .replaceAll(`'${family}' as Chain`, `'${family}' satisfies Chain`)

const vitestConfig = () => {
    const path = `${FIXTURE}/vitest.config.ts`
    const source = read(path)
    if (!THRESHOLDS_OFF.test(source)) {
        throw new Error(
            `${path}: its coverage entry changed, so update THRESHOLDS_OFF`,
        )
    }
    return source.replace(THRESHOLDS_OFF, '$1coverage: coverageConfig,')
}

/** @param {string} family */
const packageManifest = family => {
    const fixture = JSON.parse(read(`${FIXTURE}/package.json`))
    const built = JSON.parse(read(`${BUILT}/package.json`))
    const manifest = {
        ...fixture,
        name: `@perawallet/wallet-core-chain-${family}`,
        main: built.main,
        types: built.types,
        exports: built.exports,
        scripts: {
            ...fixture.scripts,
            build: built.scripts.build,
            dev: built.scripts.dev,
        },
        devDependencies: Object.fromEntries(
            Object.entries({
                ...fixture.devDependencies,
                vite: built.devDependencies.vite,
            }).sort(),
        ),
    }
    return `${JSON.stringify(manifest, null, 4)}\n`
}

/**
 * The package's chain-package.cjs. Nothing here is a real value, and the address
 * shapes match nothing.
 *
 * @param {string} family
 * @param {readonly ChainPackage[]} packages
 */
const descriptorSource = (family, packages) => {
    const positions = packages.flatMap(p =>
        chainIdsOf(p).map(chainId => p.chains[chainId].position),
    )
    // The family as a word of its own or a part of a name, not a longer word.
    const lintTerm = [
        `(\\b|_)${family}(\\b|[A-Z0-9_])`,
        `${capitalize(family)}(\\b|[A-Z0-9_])`,
        `(\\b|_)${family.toUpperCase()}(\\b|[0-9_])`,
    ].join('|')

    return `${readLicenceHeader()}

// What the build and the generated registry need to know about this package,
// read through tools/dev/chain-packages.cjs. Plain data: it loads before
// anything is installed or built.

// @ts-check

const config = {
    // The main node, then at most one public fallback.
    endpoints: { rpc: { isRequired: true, maxUrls: 2 } },
    explorerUrl: '',
}

/** @type {import('../../tools/dev/chain-packages.cjs').ChainPackageDescriptor} */
module.exports = {
    family: '${family}',
    chains: {
        ${family}: {
            position: ${Math.max(...positions) + 1},
            networks: [
                { id: 'mainnet', tier: 'mainnet', config },
                { id: 'testnet', tier: 'testnet', config },
            ],
        },
    },
    isBuildGated: true,
    uiModule: '${family}',
    uriSchemes: ['${family}'],
    hasPartnerServices: false,
    requestTimeouts: { readMs: 10_000, submitMs: 30_000 },
    // Matches nothing until the chain's real address shape is here.
    addressFormats: {
        listed: { shape: /(?!)/, isCaseSensitive: false },
        logged: /(?!)/,
    },
    sdks: [],
    lintTerms: {
        ${family}: String.raw\`${lintTerm}\`,
    },
}
`
}

/**
 * Everything under packages/chain-<family>.
 *
 * @param {string} family
 * @param {readonly ChainPackage[]} packages
 * @returns {OutputFile[]}
 */
const packageFiles = (family, packages) => {
    const copy = (from, to) => [to, renamed(read(from), family)]
    const files = [
        ...readdirSync(join(REPO_ROOT, SKELETON)).map(name =>
            copy(`${SKELETON}/${name}`, `src/${name}`),
        ),
        ...[
            'src/__tests__/chain-module.contract.spec.ts',
            'src/__tests__/descriptor.spec.ts',
            'src/__tests__/keystore-stub.ts',
            'vitest.setup.ts',
            'tsconfig.json',
        ].map(path => copy(`${FIXTURE}/${path}`, path)),
        copy(`${BUILT}/tsconfig.build.json`, 'tsconfig.build.json'),
        copy(`${BUILT}/vite.config.ts`, 'vite.config.ts'),
        ['vitest.config.ts', vitestConfig()],
        ['package.json', packageManifest(family)],
        ['chain-package.cjs', descriptorSource(family, packages)],
    ]
    return files.map(([path, content]) => ({
        path: `packages/chain-${family}/${path}`,
        content,
    }))
}

/**
 * The chain UI files the generated registry imports, with every slot empty.
 *
 * @param {string} family
 * @returns {OutputFile[]}
 */
const appFiles = family =>
    ['chain-ui.ts', 'chain-ui.stub.ts', 'chain-icons.ts'].map(name => ({
        path: `apps/mobile/src/modules/${family}/${name}`,
        content: renamed(read(`${APP_SKELETON}/${name}`), family),
    }))

/** @param {string} source chain-packages.cjs @param {string} dir */
const withPackageDir = (source, dir) => {
    const list = /(const CHAIN_PACKAGE_DIRS = \[[^\]]*?),?(\s*\])/
    if (!list.test(source)) {
        throw new Error(`no CHAIN_PACKAGE_DIRS list in ${TABLE}`)
    }
    return source.replace(list, `$1, '${dir}'$2`)
}

/** @param {string} target @returns {Buffer | undefined} */
const readIfPresent = target => {
    try {
        return readFileSync(target)
    } catch (error) {
        if (error.code === 'ENOENT') return undefined
        throw error
    }
}

/** @param {string} root */
const createWriter = root => {
    /** @type {(() => void)[]} */
    const undos = []
    return {
        /** @param {OutputFile} file */
        write({ path, content }) {
            const target = join(root, path)
            try {
                const previous = readIfPresent(target)
                const made = mkdirSync(dirname(target), { recursive: true })
                if (made) {
                    undos.push(() =>
                        rmSync(made, { recursive: true, force: true }),
                    )
                }
                undos.push(() => {
                    if (previous === undefined) {
                        rmSync(target, { force: true })
                    } else if (!readFileSync(target).equals(previous)) {
                        // Skipped when unchanged: a read-only file fails the
                        // write above and would fail the restore too.
                        writeFileSync(target, previous)
                    }
                })
                writeFileSync(target, content)
            } catch (error) {
                throw new Error(`${path}: ${error.message}`)
            }
        },
        rollBack() {
            const failures = []
            // One failed undo mustn't strand the rest.
            for (const undo of undos.reverse()) {
                try {
                    undo()
                } catch (error) {
                    failures.push(error.message)
                }
            }
            if (failures.length) {
                throw new Error(
                    `could not undo everything, check git status:\n${failures.join('\n')}`,
                )
            }
        },
    }
}

/**
 * A row written by hand is named beside ChainFamily in its table's type. A
 * generated row for the same family is a duplicate key, which doesn't compile.
 *
 * @param {string} family
 */
const hasHandWrittenAddressRow = family =>
    [
        ...read(REDACTION).matchAll(/ChainFamily((?:\s*\|\s*'[a-z0-9]+')+)/g),
    ].some(([, names]) => names.includes(`'${family}'`))

/** @param {string} family */
const addressRowStep = family => `  move the "${family}" row of ${REDACTION} to
  addressFormats.logged in packages/chain-${family}/chain-package.cjs and delete
  it there, or the build fails
  pnpm generate:chain-registry
`

/** @param {string} family @param {boolean} hasAddressRow */
const nextSteps = (family, hasAddressRow) => `created packages/chain-${family}

Next:
${hasAddressRow ? addressRowStep(family) : ''}  pnpm install
  pnpm format
  pnpm build:packages
  pnpm --filter @perawallet/wallet-core-chain-${family} test
  then the checklist in docs/CHAINS.md, "Adding a chain family"

The tests fail until the real chain is in. They don't check the native asset's
name, symbol and decimals, the signing schemes, the protocol flags, finality or
the request timeouts in chain-package.cjs, so fill those in too.`

/** @param {string[]} args */
const run = ([family, ...extra]) => {
    const problem = extra.length
        ? ONE_FAMILY
        : familyNameError(family, CHAIN_PACKAGES)
    if (problem) throw new Error(problem)

    const dir = `chain-${family}`
    // Read before anything is written, so it can't fail a finished run.
    const hasAddressRow = hasHandWrittenAddressRow(family)
    const files = [...packageFiles(family, CHAIN_PACKAGES), ...appFiles(family)]
    const writer = createWriter(REPO_ROOT)
    try {
        files.forEach(writer.write)
        writer.write({
            path: TABLE,
            content: withPackageDir(read(TABLE), dir),
        })
        const packages = [
            ...CHAIN_PACKAGES,
            toChainPackage(
                dir,
                load(`../../packages/${dir}/chain-package.cjs`),
            ),
        ]
        validateChainPackages(packages)
        validateDescriptors(packages)
        chainRegistryFiles(packages, read).forEach(writer.write)
    } catch (error) {
        try {
            writer.rollBack()
        } catch (undoError) {
            throw new Error(`${error.message}\n${undoError.message}`)
        }
        throw error
    }
    console.log(nextSteps(family, hasAddressRow))
}

try {
    run(process.argv.slice(2))
} catch (error) {
    console.error(`chain:new: ${error.message}`)
    process.exitCode = 1
}
