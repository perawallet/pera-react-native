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

import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
    CaptureArgsError,
    ExistingSetError,
    captureRelease,
    parseCaptureArgs,
    publishSet,
    sanitizedEnv,
    setPathOf,
} from '../capture'
import { compareSets } from '../compareSets'
import { UnsupportedTagError, driverForTag } from '../drivers/index'

describe('parseCaptureArgs', () => {
    it('reads the tag and defaults to a capture into release-fixtures', () => {
        expect(parseCaptureArgs(['--tag', 'v8.0.0'])).toEqual({
            tag: 'v8.0.0',
            from: null,
            isVerify: false,
            outRoot: 'release-fixtures',
        })
    })

    it('takes the older tag a stepped set starts from', () => {
        expect(
            parseCaptureArgs(['--tag', 'v8.0.0', '--from', 'v7.2.3']),
        ).toMatchObject({ tag: 'v8.0.0', from: 'v7.2.3' })
    })

    it('rejects a --from that is not an older stable tag', () => {
        for (const from of ['v8.0.0', 'v8.1.0', 'v7.2.3-rc.1']) {
            expect(() =>
                parseCaptureArgs(['--tag', 'v8.0.0', '--from', from]),
            ).toThrow(CaptureArgsError)
        }
        expect(() => parseCaptureArgs(['--tag', 'v8.0.0', '--from'])).toThrow(
            /--from needs a value/,
        )
    })

    it('takes --verify and --out', () => {
        expect(
            parseCaptureArgs([
                '--tag',
                'v8.0.0',
                '--verify',
                '--out',
                'elsewhere',
            ]),
        ).toEqual({
            tag: 'v8.0.0',
            from: null,
            isVerify: true,
            outRoot: 'elsewhere',
        })
    })

    it('rejects a missing tag, a pre-release tag and an unknown flag', () => {
        expect(() => parseCaptureArgs([])).toThrow(CaptureArgsError)
        expect(() => parseCaptureArgs(['--tag', 'v8.0.0-rc.1'])).toThrow(
            CaptureArgsError,
        )
        expect(() => parseCaptureArgs(['--tag', 'v8.0.0', '--force'])).toThrow(
            /unknown argument/,
        )
    })
})

describe('setPathOf', () => {
    it('names a tag set by its tag and a stepped set by both tags', () => {
        expect(setPathOf({ tag: 'v8.0.0', from: null })).toBe('v8.0.0')
        expect(setPathOf({ tag: 'v8.0.0', from: 'v7.2.3' })).toBe(
            'stepped/v7.2.3-to-v8.0.0',
        )
    })
})

describe('sanitizedEnv', () => {
    it('drops what changes generated config and keeps what starts the toolchain', () => {
        const env = sanitizedEnv({
            PATH: '/usr/bin',
            HOME: '/home/dev',
            CHAINS: 'algorand,ethereum',
            APP_ENV: 'production',
        })

        expect(env).toEqual({
            PATH: '/usr/bin',
            HOME: '/home/dev',
            CI: '1',
            TZ: 'UTC',
            LANG: 'C.UTF-8',
        })
    })
})

describe('driverForTag', () => {
    it('maps both released tags to the chain-canary21 driver', () => {
        expect(driverForTag('v7.2.3').id).toBe('chain-canary21')
        expect(driverForTag('v8.0.0').id).toBe('chain-canary21')
    })

    it('throws, naming the covered tags, for a tag no driver covers', () => {
        expect(() => driverForTag('v9.9.9')).toThrow(UnsupportedTagError)
        expect(() => driverForTag('v9.9.9')).toThrow(/v7\.2\.3, v8\.0\.0/)
    })
})

describe('captureRelease before any worktree exists', () => {
    let root: string

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'capture-spec-'))
    })

    afterEach(() => {
        rmSync(root, { recursive: true, force: true })
    })

    it('fails on a tag no driver covers', async () => {
        await expect(
            captureRelease({
                tag: 'v9.9.9',
                from: null,
                isVerify: false,
                outRoot: root,
            }),
        ).rejects.toThrow(UnsupportedTagError)
    })

    it('refuses to write into an existing set and leaves it as it was', async () => {
        const set = join(root, 'v8.0.0')
        mkdirSync(set)
        writeFileSync(join(set, 'manifest.json'), '{}')

        await expect(
            captureRelease({
                tag: 'v8.0.0',
                from: null,
                isVerify: false,
                outRoot: root,
            }),
        ).rejects.toThrow(ExistingSetError)
        expect(readdirSync(set)).toEqual(['manifest.json'])
    })

    it('has nothing to verify without a committed set', async () => {
        await expect(
            captureRelease({
                tag: 'v8.0.0',
                from: null,
                isVerify: true,
                outRoot: root,
            }),
        ).rejects.toThrow(CaptureArgsError)
    })

    it('cannot step from a tag that has no committed set', async () => {
        await expect(
            captureRelease({
                tag: 'v8.0.0',
                from: 'v7.0.0',
                isVerify: false,
                outRoot: root,
            }),
        ).rejects.toThrow(/v7\.0\.0.*not captured/)
    })
})

describe('compareSets', () => {
    let expected: string
    let actual: string

    beforeEach(() => {
        expected = mkdtempSync(join(tmpdir(), 'compare-expected-'))
        actual = mkdtempSync(join(tmpdir(), 'compare-actual-'))
    })

    afterEach(() => {
        rmSync(expected, { recursive: true, force: true })
        rmSync(actual, { recursive: true, force: true })
    })

    it('lists missing, extra and changed files, sorted', () => {
        mkdirSync(join(expected, 'ios'))
        mkdirSync(join(actual, 'ios'))
        writeFileSync(join(expected, 'ios', 'same.json'), 'a')
        writeFileSync(join(actual, 'ios', 'same.json'), 'a')
        writeFileSync(join(expected, 'ios', 'changed.json'), 'a')
        writeFileSync(join(actual, 'ios', 'changed.json'), 'b')
        writeFileSync(join(expected, 'ios', 'missing.json'), 'a')
        writeFileSync(join(actual, 'ios', 'extra.json'), 'a')

        expect(compareSets(expected, actual)).toEqual([
            'changed ios/changed.json',
            'extra ios/extra.json',
            'missing ios/missing.json',
        ])
    })

    it('is empty for identical sets', () => {
        writeFileSync(join(expected, 'a.json'), 'x')
        writeFileSync(join(actual, 'a.json'), 'x')

        expect(compareSets(expected, actual)).toEqual([])
    })
})

describe('publishSet', () => {
    let root: string

    beforeEach(() => {
        root = mkdtempSync(join(tmpdir(), 'publish-set-spec-'))
    })

    afterEach(() => {
        rmSync(root, { recursive: true, force: true })
    })

    it('moves the staged set into a new directory', () => {
        const staged = join(root, 'staging')
        mkdirSync(staged)
        writeFileSync(join(staged, 'manifest.json'), 'new')

        publishSet(staged, join(root, 'out', 'v8.0.0'))

        expect(
            readFileSync(join(root, 'out', 'v8.0.0', 'manifest.json'), 'utf8'),
        ).toBe('new')
    })

    it('refuses a set that appeared in the meantime and leaves it untouched', () => {
        const staged = join(root, 'staging')
        mkdirSync(staged)
        writeFileSync(join(staged, 'manifest.json'), 'new')
        const existing = join(root, 'v8.0.0')
        mkdirSync(existing)
        writeFileSync(join(existing, 'manifest.json'), 'committed')

        expect(() => publishSet(staged, existing)).toThrow(ExistingSetError)
        expect(readFileSync(join(existing, 'manifest.json'), 'utf8')).toBe(
            'committed',
        )
    })
})
