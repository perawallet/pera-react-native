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

// The older set a stepped capture starts from. Read here and not with the tools'
// snapshot module, which does not travel into the release tag.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readCaptureRequest } from '../../contract'
import type { CaptureSeed } from '../../contract'

const MMKV_DIR = 'mmkv'
const MMKV_SUFFIX = '.json'

const readJson = <T>(path: string): T =>
    JSON.parse(readFileSync(path, 'utf8')) as T

/** A fresh read on every call: each stand-in owns and changes its copy. */
export const captureSeed = (): CaptureSeed | undefined => {
    const { seedDir } = readCaptureRequest()
    if (seedDir === undefined) return undefined
    const mmkv: CaptureSeed['mmkv'] = {}
    for (const name of readdirSync(join(seedDir, MMKV_DIR))) {
        if (!name.endsWith(MMKV_SUFFIX)) continue
        const id = decodeURIComponent(name.slice(0, -MMKV_SUFFIX.length))
        mmkv[id] = readJson(join(seedDir, MMKV_DIR, name))
    }
    return {
        mmkv,
        keychain: readJson(join(seedDir, 'keychain.json')),
        databaseSql: readFileSync(join(seedDir, 'database.sql'), 'utf8'),
    }
}
