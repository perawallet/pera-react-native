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

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import {
    writeSnapshot,
    type CapturedSnapshot,
} from '../../../../../../tools/release-fixtures/snapshot'
import { BOOT_REQUEST_ENV, type BootRequest } from '../../bootContract'

/** Seeds a fresh boot request from `snapshot` and drops the stand-ins' module cache. */
export const seedBoot = (snapshot: CapturedSnapshot): string => {
    const root = mkdtempSync(join(tmpdir(), 'stand-in-'))
    const setDir = join(root, 'set')
    writeSnapshot(setDir, snapshot)
    const request: BootRequest = {
        setId: 'test/ios/hd',
        platform: 'ios',
        setDir,
        seedDir: null,
        outDir: join(root, 'out'),
        signers: [],
        probe: { dumpStops: false, fault: null },
        clockEpochMs: 0,
        knownBug: null,
    }
    const requestPath = join(root, 'request.json')
    writeFileSync(requestPath, JSON.stringify(request))
    process.env[BOOT_REQUEST_ENV] = requestPath
    vi.resetModules()
    return root
}
