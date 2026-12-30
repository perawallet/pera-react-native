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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    migrations,
    runMigrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import { assessSiteSafety } from '../assess'
import {
    deleteOtherGenerations,
    findImpersonationTargetDomains,
    findListedDomains,
    LIST_READ_TIMEOUT_MS,
} from '../db/repository'
import { ensurePhishingListsSeeded } from '../seed'
import { usePhishingListStore } from '../store/store'
import { FIXTURE_SNAPSHOT } from './fixtures'

const database = vi.hoisted(() => ({ current: null as Database | null }))
vi.mock('@perawallet/wallet-core-database', async importOriginal => ({
    ...(await importOriginal<object>()),
    getDatabase: () => database.current,
}))
vi.mock('../db/repository', async importOriginal => {
    const actual = await importOriginal<typeof import('../db/repository')>()
    return {
        ...actual,
        findListedDomains: vi.fn(actual.findListedDomains),
        findImpersonationTargetDomains: vi.fn(
            actual.findImpersonationTargetDomains,
        ),
    }
})

const sourcesNow = () => usePhishingListStore.getState().sources

const activateEmptyCopy = (source: 'metamask' | 'polkadot') =>
    usePhishingListStore.getState().activateGeneration(source, {
        generation: 1,
        refreshedAt: 1,
        origin: 'downloaded',
    })

const afterReadTimeout = async <T>(run: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers()
    try {
        const pending = run()
        await vi.advanceTimersByTimeAsync(LIST_READ_TIMEOUT_MS)
        return await pending
    } finally {
        vi.useRealTimers()
    }
}

describe('assessSiteSafety', () => {
    let teardown: () => void

    beforeEach(async () => {
        const test = createTestDatabase()
        database.current = test.db
        teardown = test.teardown
        await runMigrations(test.db, migrations)
        usePhishingListStore.getState().resetState()
        await ensurePhishingListsSeeded({
            loadSnapshot: async () => FIXTURE_SNAPSHOT,
        })
    })

    afterEach(() => {
        teardown()
        vi.unstubAllGlobals()
    })

    it.each([
        ['an exact entry', 'https://bundled-phish.example'],
        [
            'a subdomain of an entry',
            'https://app.bundled-phish.example/connect',
        ],
        ['an entry from the second list', 'https://bundled-dot.example'],
    ])('blocks %s', async (_case, url) => {
        expect(await assessSiteSafety({ urls: [url] })).toMatchObject({
            kind: 'blocked',
            reason: 'phishing-list',
        })
    })

    it('lets an allowed domain through, and never vouches for it', async () => {
        await database.current!.run(
            "INSERT INTO phishing_list_domains (source, generation, kind, domain) VALUES ('metamask', " +
                usePhishingListStore.getState().sources.metamask!.generation +
                ", 'deny', 'allowed.example')",
        )

        expect(
            await assessSiteSafety({ urls: ['https://allowed.example'] }),
        ).toEqual({ kind: 'clear' })
    })

    it('blocks what WalletConnect Verify reports as a scam', async () => {
        expect(
            await assessSiteSafety({
                urls: ['https://clean.example'],
                isFlaggedByWalletConnectVerify: true,
            }),
        ).toEqual({
            kind: 'blocked',
            host: 'clean.example',
            reason: 'walletconnect-verify',
        })
    })

    it('flags a look-alike and names the site it imitates', async () => {
        expect(
            await assessSiteSafety({ urls: ['https://uniswap-app.org'] }),
        ).toEqual({
            kind: 'look-alike',
            host: 'uniswap-app.org',
            imitates: { name: 'Uniswap', domain: 'uniswap.org' },
        })
    })

    it('matches against the targets a list adds', async () => {
        expect(
            await assessSiteSafety({
                urls: ['https://cryptokitties-claim.io'],
            }),
        ).toMatchObject({
            kind: 'look-alike',
            imitates: { domain: 'cryptokitties.co' },
        })
    })

    it("matches a list target by its registrable domain and leaves that domain's own sites alone", async () => {
        await database.current!.run(
            "INSERT INTO phishing_list_domains (source, generation, kind, domain) VALUES ('metamask', " +
                usePhishingListStore.getState().sources.metamask!.generation +
                ", 'impersonation-target', 'launchpad.ethereum.org')",
        )

        expect(
            await assessSiteSafety({ urls: ['https://ethereum.org'] }),
        ).toEqual({ kind: 'clear' })
        expect(
            await assessSiteSafety({ urls: ['https://ethereum-airdrop.com'] }),
        ).toEqual({
            kind: 'look-alike',
            host: 'ethereum-airdrop.com',
            imitates: { name: 'ethereum.org', domain: 'ethereum.org' },
        })
    })

    it('reports the worst result across the urls it is given', async () => {
        expect(
            await assessSiteSafety({
                urls: [
                    'https://uniswap.org',
                    'https://uniswap-app.org',
                    'https://bundled-phish.example',
                ],
            }),
        ).toMatchObject({ kind: 'blocked', host: 'bundled-phish.example' })
    })

    it('is clear for an unlisted site or no url at all', async () => {
        expect(
            await assessSiteSafety({ urls: ['https://uniswap.org'] }),
        ).toEqual({ kind: 'clear' })
        expect(await assessSiteSafety({ urls: [undefined, null] })).toEqual({
            kind: 'clear',
        })
    })

    it('reuses a verdict until a new copy of the lists is active', async () => {
        const url = 'https://bundled-phish.example'
        expect(await assessSiteSafety({ urls: [url] })).toMatchObject({
            kind: 'blocked',
        })

        database.current = null
        expect(await assessSiteSafety({ urls: [url] })).toMatchObject({
            kind: 'blocked',
        })

        activateEmptyCopy('metamask')
        expect(await assessSiteSafety({ urls: [url] })).toEqual({
            kind: 'unchecked',
            host: 'bundled-phish.example',
        })
    })

    it('still flags look-alikes when the lists cannot be read', async () => {
        database.current = null

        expect(
            await assessSiteSafety({ urls: ['https://uniswap-app.org'] }),
        ).toMatchObject({ kind: 'look-alike', isListUnread: true })
    })

    it('answers unchecked, with the punycode host, when the read fails', async () => {
        const readable = database.current

        database.current = null
        expect(
            await assessSiteSafety({ urls: ['https://bücher.example'] }),
        ).toEqual({ kind: 'unchecked', host: 'xn--bcher-kva.example' })
        expect(
            await assessSiteSafety({ urls: ['https://bundled-phish.example'] }),
        ).toEqual({ kind: 'unchecked', host: 'bundled-phish.example' })

        database.current = readable
        expect(
            await assessSiteSafety({ urls: ['https://bundled-phish.example'] }),
        ).toMatchObject({ kind: 'blocked' })
    })

    it('stops waiting for a read that hangs, and reads again next time', async () => {
        const url = 'https://bundled-phish.example'
        vi.mocked(findListedDomains).mockReturnValueOnce(new Promise(() => {}))

        expect(
            await afterReadTimeout(() => assessSiteSafety({ urls: [url] })),
        ).toEqual({ kind: 'unchecked', host: 'bundled-phish.example' })
        expect(await assessSiteSafety({ urls: [url] })).toMatchObject({
            kind: 'blocked',
        })
    })

    it('does not keep a hung read of the look-alike targets', async () => {
        const url = 'https://cryptokitties-claim.io'
        vi.mocked(findImpersonationTargetDomains).mockReturnValueOnce(
            new Promise(() => {}),
        )

        expect(
            await afterReadTimeout(() => assessSiteSafety({ urls: [url] })),
        ).toEqual({ kind: 'unchecked', host: 'cryptokitties-claim.io' })
        expect(await assessSiteSafety({ urls: [url] })).toMatchObject({
            kind: 'look-alike',
        })
    })

    it.each([
        ['has no rows', () => activateEmptyCopy('metamask')],
        [
            'holds no deny entry',
            async () => {
                activateEmptyCopy('metamask')
                await database.current!.run(
                    "INSERT INTO phishing_list_domains (source, generation, kind, domain) VALUES ('metamask', 1, 'allow', 'allowed.example')",
                )
            },
        ],
        [
            'was pruned by another process',
            () =>
                deleteOtherGenerations({
                    source: 'metamask',
                    keepGeneration: -1,
                }),
        ],
        [
            'is missing',
            () =>
                usePhishingListStore.setState({
                    sources: { polkadot: sourcesNow().polkadot },
                }),
        ],
    ])(
        'does not clear a site when a domain list %s, but still blocks from the other',
        async (_case, breakList) => {
            await breakList()

            expect(
                await assessSiteSafety({ urls: ['https://clean.example'] }),
            ).toEqual({ kind: 'unchecked', host: 'clean.example' })
            expect(
                await assessSiteSafety({
                    urls: ['https://bundled-dot.example'],
                }),
            ).toMatchObject({ kind: 'blocked' })
        },
    )

    it('does not trust a list activated after the read started', async () => {
        const { polkadot, metamask } = sourcesNow()
        usePhishingListStore.setState({ sources: { metamask } })
        vi.mocked(findListedDomains).mockImplementationOnce(async () => {
            usePhishingListStore.setState({ sources: { metamask, polkadot } })
            return { denied: [], allowed: [] }
        })

        expect(
            await assessSiteSafety({ urls: ['https://clean.example'] }),
        ).toEqual({ kind: 'unchecked', host: 'clean.example' })
    })

    it('needs no address list to clear a site', async () => {
        const { metamask, polkadot } = sourcesNow()
        usePhishingListStore.setState({ sources: { metamask, polkadot } })

        expect(
            await assessSiteSafety({ urls: ['https://clean.example'] }),
        ).toEqual({ kind: 'clear' })
    })

    it('keeps the readable look-alike targets when one list is missing', async () => {
        usePhishingListStore.setState({
            sources: { metamask: sourcesNow().metamask },
        })

        expect(
            await assessSiteSafety({
                urls: ['https://cryptokitties-claim.io'],
            }),
        ).toMatchObject({
            kind: 'look-alike',
            imitates: { domain: 'cryptokitties.co' },
            isListUnread: true,
        })
    })

    it.each(['https://perawallet.app', 'https://web.perawallet.app/connect'])(
        "needs no list for Pera's own %s",
        async url => {
            database.current = null

            expect(await assessSiteSafety({ urls: [url] })).toEqual({
                kind: 'clear',
            })
        },
    )

    it.each([
        'https://perawallet.app.evil.example',
        'https://notperawallet.app',
    ])('does not take %s for Pera', async url => {
        database.current = null

        const verdict = await assessSiteSafety({ urls: [url] })

        expect(verdict.kind).not.toBe('clear')
    })

    it("names the other site when only one of them is Pera's", async () => {
        database.current = null

        expect(
            await assessSiteSafety({
                urls: ['https://perawallet.app', 'https://evil.example'],
            }),
        ).toEqual({ kind: 'unchecked', host: 'evil.example' })
    })

    it('sends nothing over the network', async () => {
        const fetchSpy = vi.fn()
        vi.stubGlobal('fetch', fetchSpy)

        await assessSiteSafety({
            urls: ['https://bundled-phish.example', 'https://uniswap-app.org'],
        })

        expect(fetchSpy).not.toHaveBeenCalled()
    })
})
