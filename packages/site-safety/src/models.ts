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

import type { Optional, Maybe } from '@perawallet/wallet-core-shared'

export type ListedAddressFormat = { shape: RegExp; isCaseSensitive: boolean }

export type PhishingListSourceId = 'metamask' | 'polkadot' | 'mew-darklist'

export type PhishingListEntryKind = 'deny' | 'allow' | 'impersonation-target'

/** Hosts in ASCII (punycode) form, lowercased. */
export type PhishingListEntries = {
    deny: string[]
    allow: string[]
    impersonationTargets: string[]
    /** Scam addresses as `toListedAddressKey` keys. */
    addresses: string[]
}

export type PhishingListSource = {
    id: PhishingListSourceId
    url: string
    licence: string
    /** A download with fewer deny entries is treated as truncated. */
    minimumDenyEntries: number
    /** A download with fewer addresses is treated as truncated. */
    minimumAddressEntries: number
    parse(raw: unknown): Optional<PhishingListEntries>
}

/** Each value is newline-joined, so Hermes parses one string instead of 100k+ literals. */
export type PhishingListSnapshot = {
    generatedAt: string
    sources: Record<
        PhishingListSourceId,
        {
            deny: string
            allow: string
            impersonationTargets: string
            addresses: string
        }
    >
}

export type ActiveGenerations = Partial<Record<PhishingListSourceId, number>>

export type ImpersonationTarget = {
    name: string
    /** The domain a warning names; it and its subdomains are never flagged. */
    domain: string
    /** Other domains the same project runs, exempt the same way. */
    otherDomains?: readonly string[]
}

export type SiteHost = {
    ascii: string
    unicode: string
}

/**
 * `clear` means no list or look-alike warning, never that the site is safe.
 * `unchecked` means the lists couldn't be read, so it is neither `clear` nor a
 * warning about the site. `host` is the Unicode form, for display, except on
 * `unchecked`: there the user judges by the name alone, so it is punycode.
 */
export type SiteSafetyVerdict =
    | { kind: 'clear' }
    | { kind: 'unchecked'; host: string }
    | {
          kind: 'look-alike'
          host: string
          imitates: ImpersonationTarget
          /** Found while the lists couldn't be read. */
          isListUnread?: true
      }
    | {
          kind: 'blocked'
          host: string
          reason: 'phishing-list' | 'walletconnect-verify'
      }

export type PhishingListRefreshOutcome =
    | 'updated'
    | 'unchanged'
    | 'failed'
    | 'malformed'

export type AssessSiteSafetyParams = {
    urls: readonly Maybe<string>[]
    isFlaggedByWalletConnectVerify?: boolean
}
