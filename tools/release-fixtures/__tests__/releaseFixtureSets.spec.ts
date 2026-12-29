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
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    lockHash,
    parseMigrationLock,
} from '../../../lanekeep/shared/migration-lock'
import { accountKindsOf, accountsOf, readAccountsBlob } from '../accountKinds'
import { setPathOf } from '../capture'
import { listFiles } from '../compareSets'
import { CAPTURE_PLATFORMS } from '../drivers/contract'
import {
    openSealed,
    masterKeyOf,
    readSnapshotRecords,
} from '../keystoreRecords'
import { STABLE_TAG_PATTERN, parseManifest } from '../manifest'
import { SCENARIOS } from '../scenarios'
import { readSnapshot, serializeJson } from '../snapshot'
import { restoreSqlite } from '../sqlDump'
import {
    TEST_SEED_ALGORAND_ADDRESSES,
    TEST_SEED_ENTROPY_HEX,
} from '../testSeed'
import { testSeedViolations } from '../testSeedMaterial'

const REPO_ROOT = resolve(import.meta.dirname, '../../..')
const SETS_ROOT = join(REPO_ROOT, 'release-fixtures')
const MANIFEST_FILE = 'manifest.json'

const lock = parseMigrationLock(
    readFileSync(join(REPO_ROOT, 'migrations.lock'), 'utf8'),
)
const lockedSqliteIds = lock.entries
    .filter(entry => entry.kind === 'sqlite')
    .map(entry => entry.id)

const directoriesIn = (path: string): string[] =>
    readdirSync(path, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()

const tags = directoriesIn(SETS_ROOT).filter(name =>
    STABLE_TAG_PATTERN.test(name),
)
const stepped = directoriesIn(join(SETS_ROOT, 'stepped')).map(
    name => `stepped/${name}`,
)

describe('committed release fixture sets', () => {
    it('has a set for every released layout the harness replays', () => {
        expect(tags).toEqual(expect.arrayContaining(['v7.2.3', 'v8.0.0']))
    })

    it('has a set taken through one release after another', () => {
        expect(stepped).toContain('stepped/v7.2.3-to-v8.0.0')
    })

    describe.each([...tags, ...stepped])('%s', name => {
        const dir = join(SETS_ROOT, name)
        const manifestText = readFileSync(join(dir, MANIFEST_FILE), 'utf8')
        const manifest = parseManifest(manifestText)

        it('names its own directory after the tags it was captured with', () => {
            expect(
                setPathOf({ tag: manifest.tag, from: manifest.from ?? null }),
            ).toBe(name)
        })

        it('is locked under the hash of its manifest', () => {
            const entry = lock.entries.find(
                candidate =>
                    candidate.kind === 'fixture' &&
                    candidate.id ===
                        `release-fixtures/${name}/${MANIFEST_FILE}`,
            )

            expect(entry?.hash).toBe(lockHash(manifestText))
        })

        it('holds exactly the files its manifest pins, each under its hash', () => {
            const pinned = manifest.sets.flatMap(set =>
                Object.entries(set.files),
            )
            const onDisk = listFiles(dir).filter(file => file !== MANIFEST_FILE)

            expect(onDisk).toEqual(pinned.map(([file]) => file).sort())
            for (const [file, hash] of pinned) {
                expect([
                    file,
                    lockHash(readFileSync(join(dir, file), 'utf8')),
                ]).toEqual([file, hash])
            }
        })

        it('stores every JSON file in the canonical text form', () => {
            const jsonFiles = listFiles(dir).filter(file =>
                file.endsWith('.json'),
            )

            expect(jsonFiles.length).toBeGreaterThan(1)
            for (const file of jsonFiles) {
                const text = readFileSync(join(dir, file), 'utf8')
                expect([file, serializeJson(JSON.parse(text))]).toEqual([
                    file,
                    text,
                ])
            }
        })

        it('covers every platform and scenario once, with the kinds the scenario names', () => {
            const expected = CAPTURE_PLATFORMS.flatMap(platform =>
                SCENARIOS.map(scenario => `${platform}/${scenario.id}`),
            )

            expect(
                manifest.sets
                    .map(set => `${set.platform}/${set.scenario}`)
                    .sort(),
            ).toEqual(expected.sort())
            for (const set of manifest.sets) {
                const scenario = SCENARIOS.find(
                    item => item.id === set.scenario,
                )
                expect(set.present).toEqual(scenario?.kinds)
            }
        })

        describe.each(manifest.sets)('$platform/$scenario', set => {
            const snapshot = readSnapshot(join(dir, set.platform, set.scenario))
            const records = readSnapshotRecords(snapshot)

            const { from } = manifest
            if (from !== undefined) {
                it('holds the accounts and keys of the set it was upgraded from', () => {
                    const source = readSnapshot(
                        join(SETS_ROOT, from, set.platform, set.scenario),
                    )
                    const heldBy = (accounts: typeof snapshot) =>
                        accountsOf(accounts).map(({ id, address }) => ({
                            id,
                            address,
                        }))
                    const ids = records.map(record => record.id)

                    expect(heldBy(snapshot)).toEqual(heldBy(source))
                    for (const record of readSnapshotRecords(source)) {
                        expect(ids).toContain(record.id)
                    }
                })
            }

            it('holds the account kinds it declares', () => {
                expect(accountKindsOf(snapshot, records)).toEqual(set.present)
            })

            it('stores accounts as a { state, version } blob', () => {
                const blob = readAccountsBlob(snapshot)

                expect(typeof blob?.version).toBe('number')
                expect(blob?.state.accounts).toHaveLength(
                    set.present.length -
                        (set.present.includes('passkey') ? 1 : 0),
                )
            })

            it('derives the HD account from the test seed', () => {
                if (!set.present.includes('hd')) return
                const addresses = (
                    readAccountsBlob(snapshot)?.state.accounts ?? []
                )
                    .filter(
                        account =>
                            (account.custody as { seed?: unknown }).seed ===
                            'bip39',
                    )
                    .flatMap(account =>
                        Object.values(
                            account.chains as Record<
                                string,
                                { address: string }
                            >,
                        ).map(chain => chain.address),
                    )

                expect(addresses).toContain(TEST_SEED_ALGORAND_ADDRESSES[0])
            })

            it('restores its database, whose migrations are a prefix of the locked ones', () => {
                const db = restoreSqlite(snapshot.databaseSql)
                const tagsApplied = (
                    db
                        .prepare(
                            'SELECT tag FROM __drizzle_migrations ORDER BY id',
                        )
                        .all() as { tag: string }[]
                ).map(row => row.tag)
                db.close()

                expect(tagsApplied).toEqual(
                    lockedSqliteIds.slice(0, tagsApplied.length),
                )
            })

            it('seals every keystore value under the set master key', () => {
                const keystore = snapshot.mmkv.keystore ?? {}
                if (Object.keys(keystore).length === 0) return
                const masterKey = masterKeyOf(snapshot.keychain)

                for (const [name, value] of Object.entries(keystore)) {
                    if (name.startsWith('m/')) {
                        expect(() =>
                            openSealed(masterKey, value as string),
                        ).not.toThrow()
                    }
                }
                expect(records.length).toBeGreaterThan(0)
            })

            it('keeps only the master key in the Keychain', () => {
                expect(
                    Object.keys(snapshot.keychain).filter(
                        service => service !== 'app-secret',
                    ),
                ).toEqual([])
            })

            it('holds no secret outside the test seed', () => {
                expect(
                    testSeedViolations(records, TEST_SEED_ENTROPY_HEX),
                ).toEqual([])
            })
        })
    })
})
