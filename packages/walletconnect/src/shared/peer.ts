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

import type { ConnectionPeer } from '@perawallet/wallet-extension-connections'
import type { Optional } from '@perawallet/wallet-core-shared'
import { readString } from './read'

/** Upper bound on persisted peer icons; a peer's metadata is hostile input. */
const MAX_PEER_ICONS = 8

const MAX_PEER_NAME_LENGTH = 100
export const MAX_PEER_DESCRIPTION_LENGTH = 300
/** A longer url is dropped, not cut: a cut one names another page. */
const MAX_PEER_URL_LENGTH = 2048

const FALLBACK_PEER_NAME = 'Unknown dApp'

/** Never ends on half a surrogate pair, which renders as a broken character. */
const cut = (text: string, maxLength: number): string => {
    const head = text.slice(0, maxLength)
    const last = head.charCodeAt(head.length - 1)
    return last >= 0xd8_00 && last <= 0xdb_ff ? head.slice(0, -1) : head
}

const readTrimmed = (
    source: Record<string, unknown>,
    key: string,
): Optional<string> => readString(source, key)?.trim() || undefined

/**
 * Neither protocol validates the peer's self-description, so every field is
 * type-checked, and a peer with nothing usable is still nameable rather than refused.
 */
export const toPeer = (peerMeta: unknown): ConnectionPeer => {
    if (typeof peerMeta !== 'object' || peerMeta === null) {
        return { name: FALLBACK_PEER_NAME }
    }
    const source = peerMeta as Record<string, unknown>
    const rawUrl = readTrimmed(source, 'url')
    const url =
        rawUrl && rawUrl.length <= MAX_PEER_URL_LENGTH ? rawUrl : undefined
    const rawDescription = readTrimmed(source, 'description')
    const description =
        rawDescription && cut(rawDescription, MAX_PEER_DESCRIPTION_LENGTH)
    const rawName = readTrimmed(source, 'name')
    const urlAsName =
        url && url.length <= MAX_PEER_NAME_LENGTH ? url : undefined
    const name = rawName
        ? cut(rawName, MAX_PEER_NAME_LENGTH)
        : (urlAsName ?? FALLBACK_PEER_NAME)
    const icons = Array.isArray(source.icons)
        ? source.icons
              .filter(
                  (icon): icon is string =>
                      typeof icon === 'string' && icon.length > 0,
              )
              .slice(0, MAX_PEER_ICONS)
        : undefined

    return {
        name,
        ...(url ? { url } : {}),
        ...(description ? { description } : {}),
        ...(icons ? { icons } : {}),
    }
}
