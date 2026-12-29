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

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
    AccountKind,
    CapturePlatform,
} from '../release-fixtures/drivers/contract.js'
import {
    STABLE_TAG_PATTERN,
    parseManifest,
} from '../release-fixtures/manifest.js'
import { parsePera6Manifest } from '../release-fixtures/pera6Manifest.js'

export interface UpgradeFixtureSet {
    /** `<tag>/<platform>/<scenario>`, `stepped/<from>-to-<tag>/<platform>/<scenario>` or `pera6/<platform>/<state>`. */
    id: string
    platform: CapturePlatform
    /** Absolute directory holding the set's fixture files. */
    dir: string
    kinds: readonly AccountKind[]
    /** The older tag a stepped set started on; absent for every other set. */
    from?: string
}

const STEPPED_DIR = 'stepped'
const STEPPED_PATTERN = /^v\d+\.\d+\.\d+-to-v\d+\.\d+\.\d+$/
const PERA6_DIR = 'pera6'
const MANIFEST_FILE = 'manifest.json'

const directoriesIn = (path: string, pattern: RegExp): string[] =>
    existsSync(path)
        ? readdirSync(path, { withFileTypes: true })
              .filter(entry => entry.isDirectory() && pattern.test(entry.name))
              .map(entry => entry.name)
        : []

const readManifest = (dir: string): string =>
    readFileSync(join(dir, MANIFEST_FILE), 'utf8')

const releaseSets = (
    setsRoot: string,
    release: string,
): UpgradeFixtureSet[] => {
    const dir = join(setsRoot, release)
    const { from, sets } = parseManifest(readManifest(dir))
    return sets.map(set => ({
        id: `${release}/${set.platform}/${set.scenario}`,
        platform: set.platform,
        dir: join(dir, set.platform, set.scenario),
        kinds: set.present,
        ...(from !== undefined && { from }),
    }))
}

const pera6Sets = (setsRoot: string): UpgradeFixtureSet[] => {
    const dir = join(setsRoot, PERA6_DIR)
    if (!existsSync(dir)) return []
    return parsePera6Manifest(readManifest(dir)).sets.map(set => ({
        id: `${PERA6_DIR}/${set.platform}/${set.state}`,
        platform: set.platform,
        dir: join(dir, set.platform, set.state),
        kinds: set.present,
    }))
}

/** Every set under `setsRoot`, sorted by id; a bad manifest throws `ManifestError`. */
export const listUpgradeFixtureSets = (
    setsRoot: string,
): UpgradeFixtureSet[] => {
    const releases = [
        ...directoriesIn(setsRoot, STABLE_TAG_PATTERN),
        ...directoriesIn(join(setsRoot, STEPPED_DIR), STEPPED_PATTERN).map(
            name => `${STEPPED_DIR}/${name}`,
        ),
    ]
    return [
        ...releases.flatMap(release => releaseSets(setsRoot, release)),
        ...pera6Sets(setsRoot),
    ].sort((a, b) => a.id.localeCompare(b.id, 'en'))
}
