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

import ios723 from '../../../../release-fixtures/v7.2.3/ios/mix/database.sql?raw'
import android723 from '../../../../release-fixtures/v7.2.3/android/mix/database.sql?raw'
import ios800 from '../../../../release-fixtures/v8.0.0/ios/mix/database.sql?raw'
import android800 from '../../../../release-fixtures/v8.0.0/android/mix/database.sql?raw'

export type FixturePlatform = 'ios' | 'android'

export type ReleaseFixtureDatabase = {
    tag: string
    platform: FixturePlatform
    dumpSql: string
}

// The `mix` scenario's dump: every scenario shares one schema, and `mix` has
// every kind of account. A tag added under release-fixtures/ needs its entries
// here; the spec beside this file fails until it has them.
export const RELEASE_FIXTURE_DATABASES: readonly ReleaseFixtureDatabase[] = [
    { tag: 'v7.2.3', platform: 'ios', dumpSql: ios723 },
    { tag: 'v7.2.3', platform: 'android', dumpSql: android723 },
    { tag: 'v8.0.0', platform: 'ios', dumpSql: ios800 },
    { tag: 'v8.0.0', platform: 'android', dumpSql: android800 },
]

export const fixtureDatabasesFor = (
    platform: FixturePlatform,
): readonly ReleaseFixtureDatabase[] =>
    RELEASE_FIXTURE_DATABASES.filter(fixture => fixture.platform === platform)
