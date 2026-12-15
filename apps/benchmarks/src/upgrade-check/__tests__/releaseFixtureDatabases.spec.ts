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
import {
    RELEASE_FIXTURE_DATABASES,
    fixtureDatabasesFor,
} from '../releaseFixtureDatabases'

const manifests = import.meta.glob<{ tag: string }>(
    '../../../../../release-fixtures/*/manifest.json',
    { eager: true, import: 'default' },
)
const dumps = import.meta.glob<string>(
    '../../../../../release-fixtures/*/*/mix/database.sql',
    { eager: true, query: '?raw', import: 'default' },
)

const committedTags = (): string[] =>
    Object.values(manifests).map(({ tag }) => tag)

const dumpOnDisk = (tag: string, platform: string): string | undefined =>
    dumps[`../../../../../release-fixtures/${tag}/${platform}/mix/database.sql`]

describe('RELEASE_FIXTURE_DATABASES', () => {
    it('finds the committed release fixtures', () => {
        expect(committedTags().length).toBeGreaterThan(0)
    })

    it.each(['ios', 'android'] as const)(
        'has every committed tag for %s',
        platform => {
            const tags = fixtureDatabasesFor(platform).map(({ tag }) => tag)

            expect(tags.sort()).toEqual(committedTags().sort())
        },
    )

    it('holds each dump exactly as the file on disk', () => {
        for (const { tag, platform, dumpSql } of RELEASE_FIXTURE_DATABASES) {
            expect(dumpSql, `${tag} ${platform}`).toBe(
                dumpOnDisk(tag, platform),
            )
        }
    })
})
