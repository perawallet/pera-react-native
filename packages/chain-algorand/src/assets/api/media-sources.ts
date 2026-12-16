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
    isUrlFromApprovedSource,
    type ApprovedUrlSource,
    type Maybe,
    type Optional,
} from '@perawallet/wallet-core-shared'

// The Pera API serves collectible media from its own thumbnails, CDNs and IPFS
// gateway, never the host an ASA's metadata names, which would learn the
// holder's IP on every view.
export const ALGORAND_COLLECTIBLE_MEDIA_SOURCES: readonly ApprovedUrlSource[] =
    [
        { host: 'perawallet.app', includeSubdomains: true },
        // b-cdn.net is shared, so each Pera zone is listed by exact host.
        { host: 'algorand-wallet-mainnet.b-cdn.net' },
        { host: 'algorand-wallet-testnet.b-cdn.net' },
        { host: 'algorand-wallet-staging-mainnet.b-cdn.net' },
        { host: 'algorand-wallet-staging-testnet.b-cdn.net' },
        { host: 'ipfs-pera.algonode.dev' },
    ]

export const approvedCollectibleMediaUrlOf = (
    url: Maybe<string>,
): Optional<string> =>
    url && isUrlFromApprovedSource(url, ALGORAND_COLLECTIBLE_MEDIA_SOURCES)
        ? url
        : undefined

// Screens fall back to a collectible's logo when its image is dropped, so the
// logo gets the same gate. A fungible token's logo is left as it is.
export const collectibleSafeLogoOf = (
    logo: Maybe<string>,
    isCollectible: boolean,
): Maybe<string> =>
    isCollectible && logo ? (approvedCollectibleMediaUrlOf(logo) ?? null) : logo
