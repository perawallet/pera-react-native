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
import { RuleTester } from 'oxlint/plugins-dev'
import { seedEntropyGuardedRead } from '../rules/seed-entropy-guarded-read.js'
import { overridesWith, readOxlintConfig } from './helpers.js'

RuleTester.describe = describe
RuleTester.it = it

const RULE = 'pera/seed-entropy-guarded-read'

const tester = new RuleTester({
    languageOptions: { sourceType: 'module', parserOptions: { lang: 'ts' } },
})

tester.run(RULE, seedEntropyGuardedRead, {
    valid: [
        `kmsCore.withSeedEntropy(seedKeyId, SIGNING_ACCESS_DOMAIN, entropy => use(entropy))`,
        `withSecret(PIN_RECORD_KEY_ID, parsePinRecord)`,
        // Knowing whether the record exists, or handing its id to the
        // keystore, reads no bytes.
        `const hasEntropy = entropyChildIdOf(seedKeyId, keys) !== undefined`,
        `const parentKeyId = entropyChildIdOf(seedKeyId, keys)
        keystore.generate({ params: { parentKeyId } })
        withSecret(PIN_RECORD_KEY_ID, parsePinRecord)`,
    ],
    invalid: [
        `withSecret(entropyChildIdOf(seedKeyId, keys), read)`,
        `const entropyId = entropyChildIdOf(seedKeyId, keys)
        withSecret(entropyId, read)`,
        `const entropyId = entropyChildIdOf(seedKeyId, keys)!
        const run = async () => kms.withSecret(entropyId as string, read)`,
        `const entropyId = entropyChildIdOf(seedKeyId, keys) ?? ''
        withSecret(entropyId!, read)`,
    ].map(code => ({ code, errors: [{ messageId: 'unguarded' }] })),
})

describe(`${RULE} config`, () => {
    it.each([
        [
            '.oxlintrc.json',
            ['apps/*/src/**', 'packages/*/src/**', 'extensions/*/src/**'],
        ],
        ['apps/mobile/.oxlintrc.json', ['src/**']],
    ])('covers every source file in %s but those in kms', (path, files) => {
        const [override, ...rest] = overridesWith(readOxlintConfig(path), RULE)

        expect(rest).toEqual([])
        expect(override.files).toEqual(files)
        expect(
            (override.excludeFiles ?? []).filter(glob => !glob.includes('**/')),
        ).toEqual(path === '.oxlintrc.json' ? ['packages/kms/src/**'] : [])
    })
})
