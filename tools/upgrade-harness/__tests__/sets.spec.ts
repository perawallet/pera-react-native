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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
    ManifestError,
    serializeManifest,
} from '../../release-fixtures/manifest'
import type { ReleaseFixtureManifest } from '../../release-fixtures/manifest'
import { serializePera6Manifest } from '../../release-fixtures/pera6Manifest'
import { listUpgradeFixtureSets } from '../sets'

const HASH = 'a'.repeat(64)
const ALL = ['hd', 'algo25', 'watch', 'ledger', 'joint', 'passkey'] as const

const manifestFor = (
    tag: string,
    scenarios: readonly (typeof ALL)[number][],
): ReleaseFixtureManifest => ({
    formatVersion: 1,
    tag,
    version: tag.slice(1),
    commit: 'c'.repeat(40),
    capture: {
        command: 'pnpm capture:release-fixtures',
        driver: 'chain-canary21',
        clockEpochMs: 1_700_000_000_000,
    },
    sets: scenarios.map(scenario => ({
        platform: 'ios' as const,
        scenario,
        present: [scenario],
        absent: ALL.filter(kind => kind !== scenario),
        files: { [`ios/${scenario}/keychain.json`]: HASH },
    })),
})

const roots: string[] = []

const treeWith = (tags: Record<string, ReleaseFixtureManifest>): string => {
    const root = mkdtempSync(join(tmpdir(), 'upgrade-sets-'))
    roots.push(root)
    for (const [name, manifest] of Object.entries(tags)) {
        mkdirSync(join(root, name), { recursive: true })
        writeFileSync(
            join(root, name, 'manifest.json'),
            serializeManifest(manifest),
        )
    }
    return root
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true })
})

describe('listUpgradeFixtureSets', () => {
    it('lists the sets of every tag directory sorted by id', () => {
        const root = treeWith({
            'v8.0.0': manifestFor('v8.0.0', ['hd', 'watch']),
            'v7.2.3': manifestFor('v7.2.3', ['joint']),
        })

        const sets = listUpgradeFixtureSets(root)

        expect(sets.map(set => set.id)).toEqual([
            'v7.2.3/ios/joint',
            'v8.0.0/ios/hd',
            'v8.0.0/ios/watch',
        ])
        expect(sets[1]).toEqual({
            id: 'v8.0.0/ios/hd',
            platform: 'ios',
            dir: join(root, 'v8.0.0', 'ios', 'hd'),
            kinds: ['hd'],
        })
    })

    it('ignores a directory that is not a tag', () => {
        const root = treeWith({
            'v8.0.0': manifestFor('v8.0.0', ['hd']),
            notes: manifestFor('v9.9.9', ['hd']),
        })

        expect(listUpgradeFixtureSets(root).map(set => set.id)).toEqual([
            'v8.0.0/ios/hd',
        ])
    })

    it('lists a new tag with its manifest and no code change', () => {
        const root = treeWith({ 'v8.0.0': manifestFor('v8.0.0', ['hd']) })
        const before = listUpgradeFixtureSets(root).length

        mkdirSync(join(root, 'v8.1.0'))
        writeFileSync(
            join(root, 'v8.1.0', 'manifest.json'),
            serializeManifest(manifestFor('v8.1.0', ['passkey'])),
        )

        expect(listUpgradeFixtureSets(root)).toHaveLength(before + 1)
    })

    it('throws on a bad manifest', () => {
        const root = treeWith({})
        mkdirSync(join(root, 'v8.0.0'))
        writeFileSync(join(root, 'v8.0.0', 'manifest.json'), '{}')

        expect(() => listUpgradeFixtureSets(root)).toThrow(ManifestError)
    })

    it('reads the committed sets', () => {
        const sets = listUpgradeFixtureSets(
            resolve(import.meta.dirname, '../../../release-fixtures'),
        )

        expect(sets.map(set => set.id)).toContain('v8.0.0/ios/mix')
        expect(sets.map(set => set.id)).toContain('v7.2.3/android/hd')
    })

    it('lists stepped and Pera 6 sets beside the tags', () => {
        const root = treeWith({
            'v8.0.0': manifestFor('v8.0.0', ['hd']),
            'stepped/v7.2.3-to-v8.0.0': {
                ...manifestFor('v8.0.0', ['watch']),
                from: 'v7.2.3',
            },
            'stepped/notes': manifestFor('v9.9.9', ['hd']),
        })
        mkdirSync(join(root, 'pera6'))
        writeFileSync(
            join(root, 'pera6', 'manifest.json'),
            serializePera6Manifest({
                formatVersion: 1,
                source: 'written by this spec',
                sets: [
                    {
                        platform: 'android',
                        state: 'any-state',
                        present: ['hd'],
                        absent: ALL.filter(kind => kind !== 'hd'),
                        files: {},
                    },
                ],
            }),
        )

        const sets = listUpgradeFixtureSets(root)

        expect(sets.map(set => set.id)).toEqual([
            'pera6/android/any-state',
            'stepped/v7.2.3-to-v8.0.0/ios/watch',
            'v8.0.0/ios/hd',
        ])
        expect(sets[0]).toEqual({
            id: 'pera6/android/any-state',
            platform: 'android',
            dir: join(root, 'pera6', 'android', 'any-state'),
            kinds: ['hd'],
        })
        expect(sets[1]).toMatchObject({
            dir: join(root, 'stepped', 'v7.2.3-to-v8.0.0', 'ios', 'watch'),
            from: 'v7.2.3',
        })
    })

    it('lists the committed stepped set', () => {
        const committed = resolve(
            import.meta.dirname,
            '../../../release-fixtures',
        )

        expect(listUpgradeFixtureSets(committed).map(set => set.id)).toContain(
            'stepped/v7.2.3-to-v8.0.0/ios/mix',
        )
    })
})
