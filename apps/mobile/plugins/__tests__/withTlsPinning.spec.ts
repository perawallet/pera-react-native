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

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
    PIN_SET_EXPIRATION,
    PINNED_DOMAINS,
    PINNED_ROOT_SPKI_HASHES,
} from '../tls-pins'
import withTlsPinning, {
    addPinnedDomainsToInfoPlist,
    assertBuildUrlsPinned,
    buildNetworkSecurityConfigXml,
    isPinnedHost,
    setNetworkSecurityConfigAttribute,
} from '../withTlsPinning'

const PINNED_BUILD_URLS = [
    'https://mainnet.api.perawallet.app',
    'https://testnet.api.perawallet.app',
    'https://node-mainnet.chain.perawallet.app',
    'https://node-testnet.chain.perawallet.app',
    'https://indexer-mainnet.chain.perawallet.app',
    'https://indexer-testnet.chain.perawallet.app',
]

type DomainConfig = {
    cleartext: string | null
    domains: { includeSubdomains: string | null; name: string }[]
    expiration: string | null
    pins: { digest: string | null; value: string }[]
}

const parseNetworkSecurityConfig = (xml: string) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
    const root = doc.documentElement
    expect(root.tagName).toBe('network-security-config')
    const baseConfig = root.getElementsByTagName('base-config')[0]
    const domainConfigs: DomainConfig[] = Array.from(
        root.getElementsByTagName('domain-config'),
    ).map(node => {
        const pinSet = node.getElementsByTagName('pin-set')[0]
        return {
            cleartext: node.getAttribute('cleartextTrafficPermitted'),
            domains: Array.from(node.getElementsByTagName('domain')).map(
                domain => ({
                    includeSubdomains: domain.getAttribute('includeSubdomains'),
                    name: domain.textContent ?? '',
                }),
            ),
            expiration: pinSet?.getAttribute('expiration') ?? null,
            pins: Array.from(pinSet?.getElementsByTagName('pin') ?? []).map(
                pin => ({
                    digest: pin.getAttribute('digest'),
                    value: pin.textContent ?? '',
                }),
            ),
        }
    })
    return {
        baseCleartext: baseConfig?.getAttribute('cleartextTrafficPermitted'),
        domainConfigs,
    }
}

type InfoPlist = Record<string, unknown>

const pinnedDomainsOf = (infoPlist: InfoPlist) =>
    (infoPlist.NSAppTransportSecurity as Record<string, unknown>)
        .NSPinnedDomains as Record<
        string,
        {
            NSIncludesSubdomains: boolean
            NSPinnedCAIdentities: Record<string, string>[]
        }
    >

describe('buildNetworkSecurityConfigXml', () => {
    it('pins every root on every pinned domain, subdomains included', () => {
        const { domainConfigs } = parseNetworkSecurityConfig(
            buildNetworkSecurityConfigXml({ allowCleartext: false }),
        )

        expect(domainConfigs).toEqual(
            PINNED_DOMAINS.map(domain => ({
                cleartext: 'false',
                domains: [{ includeSubdomains: 'true', name: domain }],
                expiration: PIN_SET_EXPIRATION,
                pins: PINNED_ROOT_SPKI_HASHES.map(hash => ({
                    digest: 'SHA-256',
                    value: hash,
                })),
            })),
        )
    })

    it('refuses cleartext everywhere when cleartext is not allowed', () => {
        const { baseCleartext } = parseNetworkSecurityConfig(
            buildNetworkSecurityConfigXml({ allowCleartext: false }),
        )

        expect(baseCleartext).toBe('false')
    })

    it('allows cleartext only outside the pinned domains when cleartext is allowed', () => {
        const { baseCleartext, domainConfigs } = parseNetworkSecurityConfig(
            buildNetworkSecurityConfigXml({ allowCleartext: true }),
        )

        expect(baseCleartext).toBe('true')
        expect(domainConfigs.map(config => config.cleartext)).toEqual(
            PINNED_DOMAINS.map(() => 'false'),
        )
    })
})

describe('setNetworkSecurityConfigAttribute', () => {
    it('points the application at the network security config', () => {
        const manifest = {
            manifest: {
                application: [{ $: { 'android:name': '.MainApplication' } }],
            },
        }

        setNetworkSecurityConfigAttribute(manifest)

        expect(manifest.manifest.application[0]!.$).toEqual({
            'android:name': '.MainApplication',
            'android:networkSecurityConfig': '@xml/network_security_config',
        })
    })

    it('throws when the manifest has no application node', () => {
        expect(() =>
            setNetworkSecurityConfigAttribute({ manifest: {} }),
        ).toThrow(/application/)
    })
})

describe('addPinnedDomainsToInfoPlist', () => {
    it('pins every root on every pinned domain, subdomains included', () => {
        const result = addPinnedDomainsToInfoPlist({})

        expect(pinnedDomainsOf(result)).toEqual(
            Object.fromEntries(
                PINNED_DOMAINS.map(domain => [
                    domain,
                    {
                        NSIncludesSubdomains: true,
                        NSPinnedCAIdentities: PINNED_ROOT_SPKI_HASHES.map(
                            hash => ({ 'SPKI-SHA256-BASE64': hash }),
                        ),
                    },
                ]),
            ),
        )
    })

    it('keeps the ATS keys already there', () => {
        const result = addPinnedDomainsToInfoPlist({
            CFBundleDisplayName: 'Pera',
            NSAppTransportSecurity: {
                NSAllowsArbitraryLoads: false,
                NSAllowsLocalNetworking: true,
            },
        })

        expect(result.CFBundleDisplayName).toBe('Pera')
        expect(result.NSAppTransportSecurity).toMatchObject({
            NSAllowsArbitraryLoads: false,
            NSAllowsLocalNetworking: true,
        })
        expect(Object.keys(pinnedDomainsOf(result))).toEqual([
            ...PINNED_DOMAINS,
        ])
    })

    it('gives the same result when run twice', () => {
        const once = addPinnedDomainsToInfoPlist({})
        const twice = addPinnedDomainsToInfoPlist(
            structuredClone(once) as InfoPlist,
        )

        expect(twice).toEqual(once)
    })
})

describe('isPinnedHost', () => {
    it.each([
        'api.perawallet.app',
        'chain.perawallet.app',
        'mainnet.api.perawallet.app',
        'mainnet.staging.api.perawallet.app',
        'node-testnet.chain.perawallet.app',
    ])('pins %s', host => {
        expect(isPinnedHost(host)).toBe(true)
    })

    it.each([
        'perawallet.app',
        'discover-mobile.perawallet.app',
        'evil-api.perawallet.app',
        'api.perawallet.app.evil.com',
        'mainnet-api.algonode.cloud',
    ])('does not pin %s', host => {
        expect(isPinnedHost(host)).toBe(false)
    })
})

describe('assertBuildUrlsPinned', () => {
    it('passes when every URL is https on a pinned domain', () => {
        expect(() => assertBuildUrlsPinned(PINNED_BUILD_URLS)).not.toThrow()
    })

    it('names every URL that would ship unpinned', () => {
        const urls = [
            ...PINNED_BUILD_URLS.slice(0, 3),
            undefined,
            'https://mainnet-idx.algonode.cloud',
            'http://indexer-testnet.chain.perawallet.app',
        ]

        expect(() => assertBuildUrlsPinned(urls)).toThrow(
            /buildUrls\[3\] is unset[\s\S]*mainnet-idx\.algonode\.cloud[\s\S]*http:\/\/indexer-testnet\.chain\.perawallet\.app/,
        )
    })

    it('rejects a value that is not a URL', () => {
        expect(() =>
            assertBuildUrlsPinned([...PINNED_BUILD_URLS, 'not a url']),
        ).toThrow(/not a url/)
    })
})

describe('withTlsPinning', () => {
    const tempDirs: string[] = []

    afterEach(() => {
        for (const dir of tempDirs.splice(0)) {
            fs.rmSync(dir, { recursive: true, force: true })
        }
    })

    type ModFn = (config: Record<string, unknown>) => Promise<{
        modResults: unknown
    }>
    type ConfigWithMods = {
        mods: { android: Record<string, ModFn>; ios: Record<string, ModFn> }
    }

    const applyPlugin = (
        buildUrls: (string | undefined)[],
        requireCoverage: boolean,
    ) =>
        withTlsPinning(
            { name: 'pera', slug: 'pera' },
            {
                buildUrls,
                requireCoverage,
            },
        ) as unknown as ConfigWithMods

    const runMod = (
        mod: ModFn,
        modResults: unknown,
        platformProjectRoot = '',
    ) =>
        mod({
            name: 'pera',
            slug: 'pera',
            modResults,
            modRequest: {
                platform: 'android',
                platformProjectRoot,
                projectRoot: platformProjectRoot,
                introspect: false,
            },
        })

    const androidManifest = () => ({
        manifest: {
            application: [{ $: { 'android:name': '.MainApplication' } }],
        },
    })

    it('does not check the build URLs when the plugin is applied', () => {
        expect(() => applyPlugin([undefined], true)).not.toThrow()
    })

    it('fails the iOS and Android prebuild when coverage is required and a URL is unpinned', async () => {
        const config = applyPlugin(['https://mainnet-api.algonode.cloud'], true)

        await expect(runMod(config.mods.ios.infoPlist!, {})).rejects.toThrow(
            /algonode/,
        )
        await expect(
            runMod(config.mods.android.manifest!, androidManifest()),
        ).rejects.toThrow(/algonode/)
    })

    it('lets an unpinned URL through when coverage is not required', async () => {
        const config = applyPlugin(
            ['https://mainnet-api.algonode.cloud'],
            false,
        )

        const { modResults } = await runMod(config.mods.ios.infoPlist!, {})

        expect(Object.keys(pinnedDomainsOf(modResults as InfoPlist))).toEqual([
            ...PINNED_DOMAINS,
        ])
    })

    it('writes the strict config to main and the cleartext one to the debug build types', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tls-pinning-'))
        tempDirs.push(root)
        const config = applyPlugin(PINNED_BUILD_URLS, true)

        await runMod(config.mods.android.dangerous!, null, root)

        const read = (sourceSet: string) =>
            fs.readFileSync(
                path.join(
                    root,
                    'app/src',
                    sourceSet,
                    'res/xml/network_security_config.xml',
                ),
                'utf8',
            )
        expect(read('main')).toBe(
            buildNetworkSecurityConfigXml({ allowCleartext: false }),
        )
        expect(read('debug')).toBe(
            buildNetworkSecurityConfigXml({ allowCleartext: true }),
        )
        expect(read('debugOptimized')).toBe(
            buildNetworkSecurityConfigXml({ allowCleartext: true }),
        )
    })

    it('sets the manifest attribute', async () => {
        const config = applyPlugin(PINNED_BUILD_URLS, true)

        const { modResults } = await runMod(
            config.mods.android.manifest!,
            androidManifest(),
        )

        expect(
            (modResults as ReturnType<typeof androidManifest>).manifest
                .application[0]!.$,
        ).toMatchObject({
            'android:networkSecurityConfig': '@xml/network_security_config',
        })
    })
})

describe('widget extension Info.plist', () => {
    // An extension's requests follow its own Info.plist, not the app's.
    it('pins the same hosts and keys as the app', () => {
        const infoPlist = fs.readFileSync(
            path.resolve(__dirname, '../../targets/widget/Info.plist'),
            'utf8',
        )
        const pinsIn = (xml: string) =>
            Array.from(
                xml.matchAll(
                    /<key>SPKI-SHA256-BASE64<\/key>\s*<string>([^<]+)</g,
                ),
                match => match[1],
            )
        const [, ...domains] = infoPlist.split(
            /<key>(?=[^<]+<\/key>\s*<dict>\s*<key>NSIncludesSubdomains<\/key>\s*<true\/>)/,
        )

        expect(
            Object.fromEntries(
                domains.map(xml => [xml.split('<')[0], pinsIn(xml)]),
            ),
        ).toEqual(
            Object.fromEntries(
                PINNED_DOMAINS.map(domain => [domain, PINNED_ROOT_SPKI_HASHES]),
            ),
        )
    })
})
