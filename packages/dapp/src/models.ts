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

import { isChainId, type ChainId } from '@perawallet/wallet-core-chain-contract'
import type {
    Connection,
    ConnectionId,
    ConnectionOrigin,
} from '@perawallet/wallet-extension-connections'
import type { Optional } from '@perawallet/wallet-core-shared'
import type {
    JsonRpcNotification,
    JsonRpcRequest,
    JsonRpcResponse,
} from './codec'
import { EIP1193_DAPP_KIND } from './eip1193Protocol'
import type { DAPP_KIND } from './protocol'

export type DappAccount = { address: string; name: string }

/**
 * How strongly the wallet warns about a site: on a phishing list (`blocked`),
 * imitating a known dApp (`look-alike`), impossible to check (`unchecked`), or
 * neither. `clear` never vouches.
 */
export type SiteWarningLevel = 'clear' | 'unchecked' | 'look-alike' | 'blocked'

// `unchecked` ranks with `clear`: a database problem must not hide accounts from
// every connected site, and any later real warning still ranks higher.
const SITE_WARNING_RANK: Record<SiteWarningLevel, number> = {
    clear: 0,
    unchecked: 0,
    'look-alike': 1,
    blocked: 2,
}

const isSiteWarningLevel = (value: unknown): value is SiteWarningLevel =>
    typeof value === 'string' && Object.hasOwn(SITE_WARNING_RANK, value)

/** Whether a site's warning got worse than the one the user accepted. */
export const isWorseSiteWarning = (
    current: SiteWarningLevel,
    acknowledged: SiteWarningLevel,
): boolean => SITE_WARNING_RANK[current] > SITE_WARNING_RANK[acknowledged]

/**
 * What the user accepted at approval. `shown` is the warning their surface
 * showed, which can differ from the one read here: the two read the lists
 * separately. Answers the milder of the two.
 */
export const acceptedSiteWarning = (
    read: SiteWarningLevel,
    shown: Optional<string>,
): SiteWarningLevel => {
    if (shown === undefined) return read
    if (!isSiteWarningLevel(shown)) return 'unchecked'
    return isWorseSiteWarning(read, shown) ? shown : read
}

/** Recorded at approval, so a warning the user accepted doesn't hide the site's accounts. */
export type SiteWarningMetadata = { acknowledgedSiteWarning?: SiteWarningLevel }

/** `clear` for a connection approved before any warning was recorded. */
export const acknowledgedSiteWarningOf = (
    connection: Connection,
): SiteWarningLevel => {
    const level = connection.metadata?.acknowledgedSiteWarning
    return isSiteWarningLevel(level) ? level : 'clear'
}

/** A check that fails is `unchecked`: nothing was found against the site. */
export const readSiteWarning = async (
    check: Optional<(origin: string) => Promise<SiteWarningLevel>>,
    origin: string,
): Promise<SiteWarningLevel> =>
    check ? check(origin).catch((): SiteWarningLevel => 'unchecked') : 'clear'

/**
 * A locked wallet, or a site flagged worse than at its approval, shows the
 * site no accounts. Locked short-circuits, so no site check runs.
 */
export const canSiteSeeAccounts = async (
    isWalletLocked: boolean,
    connection: Connection,
    origin: string,
    siteWarningOf: Optional<(origin: string) => Promise<SiteWarningLevel>>,
): Promise<boolean> =>
    !isWalletLocked &&
    !isWorseSiteWarning(
        await readSiteWarning(siteWarningOf, origin),
        acknowledgedSiteWarningOf(connection),
    )

export type DappConnection = Connection & { kind: typeof DAPP_KIND }

/** The site's own chain; its network is whichever one the wallet has selected for it. */
export type Eip1193ConnectionMetadata = SiteWarningMetadata & {
    chainId: ChainId
    /**
     * Chains the site may switch to without a prompt. Written at connect and on
     * every approved switch; absent on records written before it existed.
     */
    approvedChainIds?: ChainId[]
}

export type Eip1193Connection = Connection & {
    kind: typeof EIP1193_DAPP_KIND
    metadata: Eip1193ConnectionMetadata
    origin: ConnectionOrigin & { requesterOrigin: string }
}

export const isEip1193Connection = (
    connection: Connection,
): connection is Eip1193Connection =>
    connection.kind === EIP1193_DAPP_KIND &&
    typeof connection.metadata?.chainId === 'string' &&
    typeof connection.origin?.requesterOrigin === 'string'

/** The site's current chain first, then every other chain it was approved for. */
export const eip1193ApprovedChainIdsOf = (
    connection: Eip1193Connection,
): ChainId[] => {
    const { chainId, approvedChainIds } = connection.metadata
    const approved = Array.isArray(approvedChainIds)
        ? approvedChainIds.filter(isChainId)
        : []
    return [...new Set([chainId, ...approved])]
}

// Prefixed: the store is keyed by id across kinds, and the same site's
// `window.pera` record already holds the bare origin.
export const eip1193ConnectionIdOf = (origin: string): ConnectionId =>
    `${EIP1193_DAPP_KIND}:${origin}`

/** `origin` is verified by the transport (browser-stamped), never read off the payload. */
export type DappRequestContext = {
    origin: string
    hasUserActivation: boolean
    /** Read by the transport's privileged side, never taken from the page. */
    isWalletLocked: boolean
    /** Browser-supplied tab favicon; only a fallback when the page sends no usable icon. */
    faviconUrl?: string
    /**
     * Icon URLs the page lists for itself, unvalidated: a handler keeps only
     * what `sanitizeDappIcons` passes. Fills the role `faviconUrl` plays in the
     * extension, where the browser knows the tab's icon.
     */
    pageIcons?: string[]
}

/** What the wallet knows about an answer that the response does not carry. */
export type DappResponseDetails = {
    /** The transaction the result names may or may not have gone through. */
    isUnconfirmed?: true
}

/** Rejects when the page could not be reached, so the request stays answerable. */
export type DappRespond = (
    response: JsonRpcResponse,
    details?: DappResponseDetails,
) => Promise<void>

export interface DappTransport {
    onRequest(
        listener: (
            ctx: DappRequestContext,
            request: JsonRpcRequest,
            respond: DappRespond,
        ) => void,
    ): () => void
    notify(origin: string, notification: JsonRpcNotification): Promise<void>
}

/** For realms that construct the handler only to answer descriptors (UI). */
export const createNoopDappTransport = (): DappTransport => ({
    onRequest: () => () => {},
    notify: async () => {},
})
