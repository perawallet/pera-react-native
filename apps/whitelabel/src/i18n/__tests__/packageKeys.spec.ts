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

import fs from 'fs'
import path from 'path'
import base from '../locales/en.json'

const packagesDir = path.resolve(__dirname, '../../../../../packages')
const KEY_PATTERN = /i18nKey\(\s*'([^']+)'/g

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === 'node_modules'
                ? []
                : sourceFiles(full)
        }
        return /\.tsx?$/.test(entry.name) ? [full] : []
    })

const resolves = (key: string): boolean =>
    typeof key
        .split('.')
        .reduce<unknown>(
            (node, part) =>
                (node as Record<string, unknown> | undefined)?.[part],
            base,
        ) === 'string'

describe('package i18n keys', () => {
    it('resolve in the base locale', () => {
        const keys = fs
            .readdirSync(packagesDir)
            .map(pkg => path.join(packagesDir, pkg, 'src'))
            .filter(dir => fs.existsSync(dir))
            .flatMap(sourceFiles)
            .flatMap(file =>
                [...fs.readFileSync(file, 'utf8').matchAll(KEY_PATTERN)].map(
                    m => m[1],
                ),
            )

        expect(keys.length).toBeGreaterThan(0)
        expect(keys.filter(key => !resolves(key))).toEqual([])
    })
})
