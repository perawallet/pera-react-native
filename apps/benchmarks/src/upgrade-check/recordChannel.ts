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

import { File, Paths } from 'expo-file-system'
import {
    UPGRADE_CHECK_LOG_FILE,
    formatRecord,
    type UpgradeCheckRecord,
} from './protocol'

// The file holds this launch's lines only, so the host reads it after each
// relaunch without sorting old records from new ones.
const lines: string[] = []

const mirrorToFile = (): void => {
    try {
        const file = new File(Paths.document, UPGRADE_CHECK_LOG_FILE)
        file.create({ overwrite: true })
        file.writeSync(lines.join('\n'))
    } catch {
        // The device log still carries the line; a missing file only loses the iOS mirror.
    }
}

/** Returns the line it printed, so a caller can show it without formatting twice. */
export const emitRecord = (record: UpgradeCheckRecord): string => {
    const line = formatRecord(record)
    lines.push(line)
    // oxlint-disable-next-line no-console -- the device log is a channel the host reads
    console.log(line)
    mirrorToFile()
    return line
}
