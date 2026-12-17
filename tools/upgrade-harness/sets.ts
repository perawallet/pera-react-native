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

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
    AccountKind,
    CapturePlatform,
} from '../release-fixtures/drivers/contract.js'
import { parseManifest } from '../release-fixtures/manifest.js'

export interface UpgradeFixtureSet {
    /** `<tag>/<platform>/<scenario>`, for example `v8.0.0/ios/mix`. */
    id: string
    platform: CapturePlatform
    /** Absolute directory holding the set's fixture files. */
    dir: string
    kinds: readonly AccountKind[]
}

const TAG_PATTERN = /^v\d+\.\d+\.\d+$/
const MANIFEST_FILE = 'manifest.json'

/** Every set of every tag directory under `setsRoot`, sorted by id; a bad manifest throws `ManifestError`. */
export const listUpgradeFixtureSets = (
    setsRoot: string,
): UpgradeFixtureSet[] => {
    const sets: UpgradeFixtureSet[] = []
    for (const entry of readdirSync(setsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !TAG_PATTERN.test(entry.name)) continue
        const manifest = parseManifest(
            readFileSync(join(setsRoot, entry.name, MANIFEST_FILE), 'utf8'),
        )
        for (const set of manifest.sets) {
            sets.push({
                id: `${entry.name}/${set.platform}/${set.scenario}`,
                platform: set.platform,
                dir: join(setsRoot, entry.name, set.platform, set.scenario),
                kinds: set.present,
            })
        }
    }
    return sets.sort((a, b) => a.id.localeCompare(b.id, 'en'))
}
