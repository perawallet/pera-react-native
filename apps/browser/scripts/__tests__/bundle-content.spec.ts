// @vitest-environment node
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
import { join } from 'node:path'
import { build, type Metafile, type Plugin } from 'esbuild'
import { describe, expect, it } from 'vitest'
import {
    assertNoLeftOutSdks,
    assertPageProviders,
    includedPageProviders,
    pageProviderEntry,
} from '../bundle-content.mjs'

const { CHAIN_PACKAGES } = createRequire(import.meta.url)(
    '../../../../tools/dev/chain-packages.cjs',
)

const REPO_ROOT = join(__dirname, '../../../..')
const CONTENT_DIR = join(__dirname, '../../src/content')

// A third family, as its descriptor would read.
const SOLANA = {
    ...CHAIN_PACKAGES[0],
    dappProvider: 'solana',
    networks: { solana: [] },
    isBuildGated: true,
    sdks: [],
}

const SOLANA_SCRIPT_MARKER = 'window.solana provider'

// Its script, served from memory at the path a real one would sit.
const solanaScript: Plugin = {
    name: 'solana-page-provider',
    setup({ onResolve, onLoad }) {
        const path = join(CONTENT_DIR, 'providers/solana.ts')
        onResolve({ filter: /\/providers\/solana$/ }, () => ({ path }))
        onLoad({ filter: /\/providers\/solana\.ts$/ }, () => ({
            contents: `export const pageProvider = { install: () => '${SOLANA_SCRIPT_MARKER}' }`,
            loader: 'ts',
        }))
    },
}

// The options scripts/build.mjs bundles content-inject-main.js with.
const bundleEntry = async (
    chainIds: string[],
    packages = CHAIN_PACKAGES,
    plugins: Plugin[] = [],
) => {
    const { metafile, outputFiles } = await build({
        stdin: {
            contents: pageProviderEntry(chainIds, packages),
            resolveDir: CONTENT_DIR,
            loader: 'ts',
        },
        bundle: true,
        format: 'iife',
        target: 'chrome120',
        alias: {
            '@perawallet/wallet-core-browser-runtime': join(
                REPO_ROOT,
                'packages/browser-runtime/src/dapp/content-wire.ts',
            ),
        },
        plugins,
        metafile: true,
        write: false,
    })
    return { metafile, code: outputFiles[0].text }
}

const providerScriptsIn = (metafile: Metafile): string[] =>
    Object.keys(metafile.inputs)
        .flatMap(
            input =>
                /src\/content\/providers\/([^/]+)\.ts$/.exec(input)?.[1] ?? [],
        )
        .sort()

describe('includedPageProviders', () => {
    it('lists the providers of the families the chain list ships, in table order', () => {
        expect(includedPageProviders(['base', 'algorand'])).toEqual([
            'pera',
            'eip1193',
        ])
        expect(includedPageProviders(['algorand'])).toEqual(['pera'])
    })

    it('has nothing to inject for a family that declares no provider', () => {
        const silent = { ...SOLANA, dappProvider: undefined }

        expect(
            includedPageProviders(
                ['algorand', 'solana'],
                [...CHAIN_PACKAGES, silent],
            ),
        ).toEqual(['pera'])
    })
})

describe('the generated inject-main entry', () => {
    it.each([
        { chainIds: ['algorand'], scripts: ['pera'] },
        { chainIds: ['algorand', 'base'], scripts: ['eip1193', 'pera'] },
    ])(
        'bundles exactly the provider scripts of $chainIds',
        async ({ chainIds, scripts }) => {
            const { metafile } = await bundleEntry(chainIds)

            expect(providerScriptsIn(metafile)).toEqual(scripts)
            expect(() => assertPageProviders(metafile, chainIds)).not.toThrow()
        },
    )

    it('takes a new family’s script with nothing but its descriptor entry', async () => {
        const packages = [...CHAIN_PACKAGES, SOLANA]
        const chainIds = ['algorand', 'solana']

        const { metafile, code } = await bundleEntry(chainIds, packages, [
            solanaScript,
        ])

        expect(code).toContain(SOLANA_SCRIPT_MARKER)
        expect(providerScriptsIn(metafile)).toEqual(['pera', 'solana'])
        expect(() =>
            assertPageProviders(metafile, chainIds, packages),
        ).not.toThrow()
    })

    it('builds for a listed family that declares no provider', async () => {
        const packages = [
            ...CHAIN_PACKAGES,
            { ...SOLANA, dappProvider: undefined },
        ]
        const chainIds = ['algorand', 'solana']

        const { metafile } = await bundleEntry(chainIds, packages)

        expect(() =>
            assertPageProviders(metafile, chainIds, packages),
        ).not.toThrow()
    })
})

describe('assertPageProviders', () => {
    it('throws naming a provider whose family the build leaves out', async () => {
        const { metafile } = await bundleEntry(['algorand', 'base'])

        expect(() => assertPageProviders(metafile, ['algorand'])).toThrow(
            /carries the "eip1193" page provider/,
        )
    })

    it('throws naming a provider the build should carry and does not', async () => {
        const { metafile } = await bundleEntry(['algorand'])

        expect(() =>
            assertPageProviders(metafile, ['algorand', 'base']),
        ).toThrow(/lacks the "eip1193" page provider/)
    })
})

describe('assertNoLeftOutSdks', () => {
    // Minified, as the guard must not depend on any string surviving.
    const bundleViem = async () => {
        const { metafile } = await build({
            stdin: {
                contents: "export { http, createPublicClient } from 'viem'",
                resolveDir: join(REPO_ROOT, 'packages/chain-ethereum'),
                loader: 'ts',
            },
            bundle: true,
            format: 'esm',
            minify: true,
            metafile: true,
            write: false,
        })
        return metafile
    }

    it('throws naming the surface and the library of a left-out family', async () => {
        const metafile = await bundleViem()

        expect(() =>
            assertNoLeftOutSdks(metafile, ['algorand'], 'background.js'),
        ).toThrow(/^background\.js contains viem/)
    })

    it('passes once a chain of that family is listed', async () => {
        const metafile = await bundleViem()

        expect(() =>
            assertNoLeftOutSdks(
                metafile,
                ['algorand', 'base'],
                'background.js',
            ),
        ).not.toThrow()
    })
})
