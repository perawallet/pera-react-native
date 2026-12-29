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

import { describe, expect, it } from 'vitest'
import { ManifestError, parseManifest, serializeManifest } from '../manifest'
import type { ReleaseFixtureManifest } from '../manifest'

const HASH = 'a'.repeat(64)

const manifest = (): ReleaseFixtureManifest => ({
    formatVersion: 1,
    tag: 'v8.0.0',
    version: '8.0.0',
    commit: 'c'.repeat(40),
    capture: {
        command: 'pnpm capture:release-fixtures',
        driver: 'chain-canary21',
        clockEpochMs: 1_700_000_000_000,
    },
    sets: [
        {
            platform: 'ios',
            scenario: 'hd',
            present: ['hd'],
            absent: ['algo25', 'watch', 'ledger', 'joint', 'passkey'],
            files: { 'ios/hd/keychain.json': HASH },
        },
    ],
})

const parseWith = (change: (value: Record<string, any>) => void): string => {
    const value = JSON.parse(serializeManifest(manifest()))
    change(value)
    return JSON.stringify(value)
}

describe('manifest', () => {
    it('keeps the tag a stepped set started from', () => {
        const stepped = { ...manifest(), from: 'v7.2.3' }

        expect(parseManifest(serializeManifest(stepped))).toEqual(stepped)
    })

    it('rejects a from that is not an older stable tag', () => {
        for (const from of ['v8.0.0', 'v8.0.1', 'v10.0.0', 'v7.2.3-rc1', 7]) {
            const raw = parseWith(value => {
                value.from = from
            })

            expect(() => parseManifest(raw)).toThrow(/from/)
        }
    })

    it('round-trips through serialize and parse', () => {
        const text = serializeManifest(manifest())

        expect(parseManifest(text)).toEqual(manifest())
        expect(serializeManifest(parseManifest(text))).toBe(text)
    })

    it('names the field when the version is not the tag minus its v', () => {
        const raw = parseWith(value => {
            value.version = '8.0.1'
        })

        expect(() => parseManifest(raw)).toThrow(ManifestError)
        expect(() => parseManifest(raw)).toThrow(/version/)
    })

    it('rejects a commit that is not 40 hex characters', () => {
        const raw = parseWith(value => {
            value.commit = 'abc123'
        })

        expect(() => parseManifest(raw)).toThrow(/commit/)
    })

    it('rejects present and absent that do not partition the account kinds', () => {
        const overlapping = parseWith(value => {
            value.sets[0].absent.push('hd')
        })
        const missing = parseWith(value => {
            value.sets[0].absent.pop()
        })

        expect(() => parseManifest(overlapping)).toThrow(/present/)
        expect(() => parseManifest(missing)).toThrow(/present/)
    })

    it('rejects a file hash that is not a sha256', () => {
        const raw = parseWith(value => {
            value.sets[0].files['ios/hd/keychain.json'] = 'nope'
        })

        expect(() => parseManifest(raw)).toThrow(/files/)
    })
})
