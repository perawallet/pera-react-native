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

// Pera 6 has no release tag to capture from, so its sets name a device state
// instead of a scenario and say how their payloads were made.

import { ManifestError, parseManifestRoot, parseSetBase } from './manifest.js'
import type { ManifestSet } from './manifest.js'
import { serializeJson } from './snapshot.js'

export interface Pera6ManifestSet extends Omit<ManifestSet, 'scenario'> {
    state: string
}

export interface Pera6FixtureManifest {
    formatVersion: 1
    /** How the payloads were made. */
    source: string
    sets: Pera6ManifestSet[]
}

const STATE_PATTERN = /^[a-z0-9-]+$/

const parseSet = (value: unknown, index: number): Pera6ManifestSet => {
    const path = `sets[${index}]`
    const base = parseSetBase(value, path)
    const { state } = value as { state?: unknown }
    if (typeof state !== 'string' || !STATE_PATTERN.test(state)) {
        throw new ManifestError(
            `${path}.state`,
            'must be lower-case letters, digits and hyphens',
        )
    }
    return { ...base, state }
}

export const parsePera6Manifest = (raw: string): Pera6FixtureManifest => {
    const parsed = parseManifestRoot(raw)
    const { source, sets } = parsed
    if (typeof source !== 'string' || source === '') {
        throw new ManifestError('source', 'must be a non-empty string')
    }
    if (!Array.isArray(sets)) {
        throw new ManifestError('sets', 'must be an array')
    }
    return { formatVersion: 1, source, sets: sets.map(parseSet) }
}

export const serializePera6Manifest = (
    manifest: Pera6FixtureManifest,
): string => serializeJson(manifest)
