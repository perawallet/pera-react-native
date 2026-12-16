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
import { awaitProbePlugin, instrumentAwaits } from '../awaitProbePlugin'

describe('instrumentAwaits', () => {
    it('wraps the operand with its position and keeps the line count', () => {
        const code =
            'const f = async () => {\n  const v = await a(\n    1,\n  )\n}\n'

        const out = instrumentAwaits(code, 'p/x.ts')!

        expect(out).toContain('await __upgradeAwait("p/x.ts:2:13", a(')
        expect(out.split('\n')).toHaveLength(code.split('\n').length)
    })

    it('wraps nested awaits and keeps precedence', () => {
        const out = instrumentAwaits(
            'async function f() { return (await a) ?? (await (await b)) }',
            'p/x.ts',
        )!

        expect(out).toContain('(await __upgradeAwait("p/x.ts:1:30", a)) ??')
        expect(out).toContain(
            'await __upgradeAwait("p/x.ts:1:43", (await __upgradeAwait("p/x.ts:1:50", b)))',
        )
    })

    it('leaves for await alone and returns null without await', () => {
        expect(
            instrumentAwaits(
                'async function f() { for await (const x of y) {} }',
                'p/x.ts',
            ),
        ).toBeNull()
        expect(instrumentAwaits('const a: number = 1', 'p/x.ts')).toBeNull()
    })
})

describe('awaitProbePlugin', () => {
    const scope = { files: ['pkg/src/**'], excludeFiles: ['**/__tests__/**'] }
    const plugin = awaitProbePlugin({ repoRoot: '/repo', scope })
    const transform = (id: string) =>
        (
            plugin.transform as (
                code: string,
                id: string,
            ) => { code: string } | null
        ).call({}, 'async function f() { await a }', id)

    it('transforms migration code only', () => {
        expect(plugin.enforce).toBe('pre')
        expect(transform('/repo/pkg/src/m.ts?v=1')?.code).toContain(
            '__upgradeAwait("pkg/src/m.ts:1:22"',
        )
        expect(transform('/repo/pkg/src/__tests__/m.ts')).toBeNull()
        expect(transform('/repo/other/m.ts')).toBeNull()
        expect(transform('/elsewhere/m.ts')).toBeNull()
    })
})
