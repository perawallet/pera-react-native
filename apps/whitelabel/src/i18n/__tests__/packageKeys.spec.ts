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
const CALL_PATTERN = /i18nKey\(\s*([^)]*)/g
const LITERAL_PATTERN = /^(['"`])([^'"`]+)\1/

const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            return ['__tests__', 'test-utils', 'node_modules'].includes(
                entry.name,
            )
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

const collect = (): { keys: string[]; dynamic: string[] } => {
    const keys: string[] = []
    const dynamic: string[] = []
    fs.readdirSync(packagesDir)
        .map(pkg => path.join(packagesDir, pkg, 'src'))
        .filter(dir => fs.existsSync(dir))
        .flatMap(sourceFiles)
        .forEach(file => {
            for (const [, arg] of fs
                .readFileSync(file, 'utf8')
                .matchAll(CALL_PATTERN)) {
                const literal = LITERAL_PATTERN.exec(arg.trim())
                if (literal && !literal[2].includes('${')) keys.push(literal[2])
                else
                    dynamic.push(
                        `${path.relative(packagesDir, file)}: ${arg.trim()}`,
                    )
            }
        })
    return { keys, dynamic }
}

describe('package i18n keys', () => {
    it('resolve in the base locale', () => {
        const { keys } = collect()

        expect(keys.length).toBeGreaterThan(0)
        expect(keys.filter(key => !resolves(key))).toEqual([])
    })

    it('have no dynamic i18nKey calls the test cannot check', () => {
        expect(collect().dynamic).toEqual([])
    })
})
