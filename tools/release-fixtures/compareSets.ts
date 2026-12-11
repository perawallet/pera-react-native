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

/** Files under `dir`, as `/`-separated paths relative to it, sorted. */
export const listFiles = (dir: string): string[] => {
    const found: string[] = []
    const walk = (relative: string): void => {
        for (const entry of readdirSync(join(dir, relative), {
            withFileTypes: true,
        })) {
            const path =
                relative === '' ? entry.name : `${relative}/${entry.name}`
            if (entry.isDirectory()) walk(path)
            else found.push(path)
        }
    }
    walk('')
    return found.sort()
}

/** `missing|extra|changed <path>` for every way `actualDir` differs from `expectedDir`, sorted. */
export const compareSets = (
    expectedDir: string,
    actualDir: string,
): string[] => {
    const expected = new Set(listFiles(expectedDir))
    const actual = new Set(listFiles(actualDir))
    const differences: string[] = []
    for (const path of expected) {
        if (!actual.has(path)) {
            differences.push(`missing ${path}`)
        } else if (
            !readFileSync(join(expectedDir, path)).equals(
                readFileSync(join(actualDir, path)),
            )
        ) {
            differences.push(`changed ${path}`)
        }
    }
    for (const path of actual) {
        if (!expected.has(path)) differences.push(`extra ${path}`)
    }
    return differences.sort()
}
