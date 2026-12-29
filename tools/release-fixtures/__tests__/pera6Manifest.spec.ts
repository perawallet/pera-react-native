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

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import algosdk from 'algosdk'
import { describe, expect, it } from 'vitest'
import { lockHash } from '../../../lanekeep/shared/migration-lock'
import { summarizeLegacyStore } from '../../upgrade-harness/legacyStore'
import { listFiles } from '../compareSets'
import { ACCOUNT_KINDS } from '../drivers/contract'
import { ManifestError } from '../manifest'
import { parsePera6Manifest, serializePera6Manifest } from '../pera6Manifest'
import type { Pera6FixtureManifest } from '../pera6Manifest'
import { readSnapshot, serializeJson } from '../snapshot'
import {
    TEST_SEED_ALGO25_MNEMONIC,
    TEST_SEED_ALGORAND_ADDRESSES,
    TEST_SEED_ENTROPY_HEX,
} from '../testSeed'

const SAMPLE = resolve(
    import.meta.dirname,
    '../../upgrade-harness/__fixtures__/pera6-sample/pera6',
)

const manifest = (): Pera6FixtureManifest => ({
    formatVersion: 1,
    source: 'written by hand',
    sets: [
        {
            platform: 'ios',
            state: 'sample',
            present: ['hd'],
            absent: ACCOUNT_KINDS.filter(kind => kind !== 'hd'),
            files: { 'ios/sample/legacy/getLegacyData.json': 'a'.repeat(64) },
        },
    ],
})

const parseWith = (change: (value: Record<string, any>) => void): string => {
    const value = JSON.parse(serializePera6Manifest(manifest()))
    change(value)
    return JSON.stringify(value)
}

describe('parsePera6Manifest', () => {
    it('round-trips through serialize and parse', () => {
        expect(parsePera6Manifest(serializePera6Manifest(manifest()))).toEqual(
            manifest(),
        )
    })

    it.each<[string, (value: Record<string, any>) => void]>([
        ['formatVersion', value => (value.formatVersion = 2)],
        ['source', value => (value.source = '')],
        ['state', value => (value.sets[0].state = 'No Spaces')],
        ['platform', value => (value.sets[0].platform = 'web')],
        ['present', value => value.sets[0].absent.pop()],
    ])('names the field when %s is wrong', (field, change) => {
        const raw = parseWith(change)

        expect(() => parsePera6Manifest(raw)).toThrow(ManifestError)
        expect(() => parsePera6Manifest(raw)).toThrow(field)
    })
})

describe('the hand-built Pera 6 sample', () => {
    const parsed = parsePera6Manifest(
        readFileSync(join(SAMPLE, 'manifest.json'), 'utf8'),
    )

    it('holds exactly the files its manifest pins, each canonical and under its hash', () => {
        const pinned = parsed.sets.flatMap(set => Object.entries(set.files))

        expect(
            listFiles(SAMPLE).filter(file => file !== 'manifest.json'),
        ).toEqual(pinned.map(([file]) => file).sort())
        for (const [file, hash] of pinned) {
            const text = readFileSync(join(SAMPLE, file), 'utf8')
            expect([file, lockHash(text)]).toEqual([file, hash])
            expect(serializeJson(JSON.parse(text))).toBe(text)
        }
    })

    describe.each(parsed.sets)('$platform/$state', set => {
        const { legacy } = readSnapshot(join(SAMPLE, set.platform, set.state))
        const data = legacy!.data as {
            sourcePlatform: string
            accounts: { address: string; secretKey: { value?: string } }[]
            hdWallets: { entropy: { value?: string } }[]
        }

        it('holds the account kinds it declares, all expected to sign but the watch and Ledger ones', () => {
            const { accounts } = summarizeLegacyStore(legacy!)

            expect(
                ACCOUNT_KINDS.filter(kind =>
                    accounts.some(account => account.kind === kind),
                ),
            ).toEqual(set.present)
            expect(
                accounts
                    .filter(account => account.canSign)
                    .map(account => account.kind),
            ).toEqual(['hd', 'algo25', 'joint'])
            expect(data.sourcePlatform).toBe(set.platform)
        })

        it('holds no key material but the test seed', () => {
            const testKey = Buffer.from(
                algosdk.mnemonicToSecretKey(TEST_SEED_ALGO25_MNEMONIC).sk,
            ).toString('base64')
            const entropy = Buffer.from(TEST_SEED_ENTROPY_HEX, 'hex').toString(
                'base64',
            )

            for (const account of data.accounts) {
                expect([undefined, testKey]).toContain(account.secretKey.value)
            }
            for (const wallet of data.hdWallets) {
                expect(wallet.entropy.value).toBe(entropy)
            }
            expect(data.accounts[0].address).toBe(
                TEST_SEED_ALGORAND_ADDRESSES[0],
            )
        })
    })
})
