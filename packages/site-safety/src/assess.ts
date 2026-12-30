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

import {
    logger,
    withTimeout,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    findAllowedDomains,
    findImpersonationTargetDomains,
    findListedDomains,
    hasDenyEntry,
    LIST_READ_TIMEOUT_MS,
} from './db/repository'
import { listLookupCandidates, registrableDomainOf, toSiteHost } from './host'
import { findImpersonatedTarget } from './lookAlike'
import type {
    ActiveGenerations,
    AssessSiteSafetyParams,
    ImpersonationTarget,
    SiteHost,
    SiteSafetyVerdict,
} from './models'
import { whenPhishingListsReady } from './seed'
import { PHISHING_LIST_SOURCES } from './sources'
import { selectActiveGenerations, usePhishingListStore } from './store/store'
import { isSiteOfDapp, PERA_DOMAIN, WELL_KNOWN_DAPPS } from './wellKnownDapps'

const uniqueHosts = (urls: AssessSiteSafetyParams['urls']): SiteHost[] => {
    const hosts = new Map<string, SiteHost>()
    for (const url of urls) {
        const host = toSiteHost(url)
        if (host && !hosts.has(host.ascii)) hosts.set(host.ascii, host)
    }
    return [...hosts.values()]
}

type ListContext = {
    allowDomains: string[]
    targets: ImpersonationTarget[]
}

const generationsKeyOf = (generations: ActiveGenerations): string =>
    Object.entries(generations)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([source, generation]) => `${source}:${generation}`)
        .join(',')

// The allow list and look-alike targets change only with a new copy of the
// lists, so they are read once per copy rather than on every check.
let cachedListContext: Optional<{ key: string; context: Promise<ListContext> }>

const listContextFor = (
    key: string,
    generations: ActiveGenerations,
): Promise<ListContext> => {
    if (cachedListContext?.key !== key) {
        const context = Promise.all([
            findAllowedDomains({ generations }),
            findImpersonationTargetDomains({ generations }),
        ]).then(([allowDomains, listedTargets]) => ({
            allowDomains,
            targets: impersonationTargets(listedTargets),
        }))
        cachedListContext = { key, context }
        context.catch(() => {
            if (cachedListContext?.context === context) {
                cachedListContext = undefined
            }
        })
    }
    return cachedListContext.context
}

const findListedHost = async (
    hosts: readonly SiteHost[],
    generations: ActiveGenerations,
): Promise<Optional<SiteHost>> => {
    for (const host of hosts) {
        const { denied, allowed } = await findListedDomains({
            generations,
            domains: listLookupCandidates(host.ascii),
        })
        if (denied.length > 0 && allowed.length === 0) return host
    }
    return undefined
}

// An empty or missing domain list says nothing about a site. Asked after the
// lookup and never remembered: another process can prune a copy at any time.
const hasEveryDomainList = async (
    generations: ActiveGenerations,
): Promise<boolean> => {
    for (const { id, minimumDenyEntries } of PHISHING_LIST_SOURCES) {
        if (minimumDenyEntries === 0) continue
        const generation = generations[id]
        if (generation === undefined) return false
        if (!(await hasDenyEntry({ source: id, generation }))) return false
    }
    return true
}

// Accounts are re-read on every eth_accounts poll; within one copy of the
// lists a site's verdict cannot change, so it is reused until the copy does.
const MAX_CACHED_VERDICTS = 500
const cachedVerdicts = new Map<string, SiteSafetyVerdict>()
let cachedVerdictsKey: Optional<string>

const rememberVerdict = (
    generationsKey: string,
    hostsKey: string,
    verdict: SiteSafetyVerdict,
): SiteSafetyVerdict => {
    if (cachedVerdictsKey !== generationsKey) {
        cachedVerdicts.clear()
        cachedVerdictsKey = generationsKey
    }
    if (cachedVerdicts.size >= MAX_CACHED_VERDICTS) cachedVerdicts.clear()
    cachedVerdicts.set(hostsKey, verdict)
    return verdict
}

const lookAlikeVerdictOf = (
    hosts: readonly SiteHost[],
    { allowDomains, targets }: ListContext,
): SiteSafetyVerdict => {
    for (const host of hosts) {
        const imitated = findImpersonatedTarget(host, targets, allowDomains)
        if (imitated) {
            return {
                kind: 'look-alike',
                host: host.unicode,
                imitates: imitated,
            }
        }
    }
    return { kind: 'clear' }
}

// A list target can name a subdomain (`launchpad.ethereum.org`); only its
// registrable domain is matched and named, so the subdomain's parent site is
// exempt rather than read as an imitation of itself.
const impersonationTargets = (
    listedTargets: readonly string[],
): ImpersonationTarget[] => {
    const known = new Set(
        WELL_KNOWN_DAPPS.flatMap(target => [
            target.domain,
            ...(target.otherDomains ?? []),
        ]),
    )
    const listed = new Set(listedTargets.map(registrableDomainOf))
    return [
        ...WELL_KNOWN_DAPPS,
        ...[...listed]
            .filter(domain => !known.has(domain))
            .map(domain => ({ name: domain, domain })),
    ]
}

const builtInListContext = (): ListContext => ({
    allowDomains: [],
    targets: impersonationTargets([]),
})

// The look-alike rules need no database, so they still run.
const unreadVerdictOf = (
    hosts: readonly SiteHost[],
    context: ListContext,
): SiteSafetyVerdict => {
    const lookAlike = lookAlikeVerdictOf(hosts, context)
    if (lookAlike.kind === 'look-alike') {
        return { ...lookAlike, isListUnread: true }
    }
    const unknown = hosts.find(
        host => !isSiteOfDapp(host.ascii, PERA_DOMAIN),
    )
    return unknown
        ? { kind: 'unchecked', host: unknown.ascii }
        : { kind: 'clear' }
}

/**
 * Checks every URL a surface knows for a dApp against the on-device lists and
 * the well-known dApps; the worst result wins, and among equals the first URL
 * given. Never rejects: lists that can't be read answer `unchecked`, or a
 * look-alike marked `isListUnread`. Nothing leaves the device.
 */
export const assessSiteSafety = async ({
    urls,
    isFlaggedByWalletConnectVerify = false,
}: AssessSiteSafetyParams): Promise<SiteSafetyVerdict> => {
    const hosts = uniqueHosts(urls)

    if (isFlaggedByWalletConnectVerify) {
        return {
            kind: 'blocked',
            host: hosts[0]?.unicode ?? '',
            reason: 'walletconnect-verify',
        }
    }
    if (hosts.length === 0) return { kind: 'clear' }

    const hostsKey = hosts.map(host => host.ascii).join('\n')
    let readContext: Optional<ListContext>
    try {
        await whenPhishingListsReady()
        const generations = selectActiveGenerations(
            usePhishingListStore.getState(),
        )
        const generationsKey = generationsKeyOf(generations)
        if (cachedVerdictsKey === generationsKey) {
            const cached = cachedVerdicts.get(hostsKey)
            if (cached) return cached
        }
        const read = async (): Promise<SiteSafetyVerdict> => {
            const listed = await findListedHost(hosts, generations)
            if (listed) {
                return {
                    kind: 'blocked',
                    host: listed.unicode,
                    reason: 'phishing-list',
                }
            }
            readContext = await listContextFor(generationsKey, generations)
            if (!(await hasEveryDomainList(generations))) {
                throw new Error('A domain list is missing or empty')
            }
            return lookAlikeVerdictOf(hosts, readContext)
        }
        const verdict = await withTimeout(
            read(),
            LIST_READ_TIMEOUT_MS,
            'Phishing list lookup',
        )
        return rememberVerdict(generationsKey, hostsKey, verdict)
    } catch (error) {
        logger.warn('[site-safety] phishing list lookup failed', { error })
        // A hung read would otherwise be reused for this copy from now on.
        cachedListContext = undefined
        return unreadVerdictOf(hosts, readContext ?? builtInListContext())
    }
}
