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

import { relative, sep } from 'node:path'
import { createRequire } from 'node:module'
import type { Plugin } from 'vitest/config'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { isMigrationCode, type MigrationScope } from './migrationScope'

// No `@types/babel__core` here, and only these two calls are used.
interface AwaitNode {
    argument: { start?: Nullable<number>; end?: Nullable<number> }
    loc?: Nullable<{ start: { line: number; column: number } }>
}
const babel = createRequire(import.meta.url)('@babel/core') as {
    parseSync(code: string, options: object): Nullable<object>
    traverse(
        ast: object,
        visitor: { AwaitExpression(path: { node: AwaitNode }): void },
    ): void
}

export const AWAIT_PROBE_GLOBAL = '__upgradeAwait'

/**
 * Wraps every `await` operand in a call to the probe hook. Insertions only, so
 * line numbers stay and operator precedence is untouched.
 */
export const instrumentAwaits = (
    code: string,
    repoPath: string,
): Nullable<string> => {
    // The `typescript` package is the native compiler and has no parsing API.
    const ast = babel.parseSync(code, {
        filename: repoPath,
        configFile: false,
        babelrc: false,
        sourceType: 'module',
        parserOpts: {
            plugins: ['typescript', 'jsx'],
            createParenthesizedExpressions: true,
        },
    })
    if (ast === null) return null

    const inserts: { at: number; text: string }[] = []
    babel.traverse(ast, {
        AwaitExpression(path) {
            const { argument, loc } = path.node
            if (loc === null || loc === undefined) return
            const site = `${repoPath}:${loc.start.line}:${loc.start.column + 1}`
            inserts.push(
                {
                    at: argument.start!,
                    text: `${AWAIT_PROBE_GLOBAL}(${JSON.stringify(site)}, `,
                },
                { at: argument.end!, text: ')' },
            )
        },
    })
    if (inserts.length === 0) return null

    // Same-position inserts are all closers or one opener, so their order is free.
    let out = code
    for (const { at, text } of inserts.sort((a, b) => b.at - a.at)) {
        out = out.slice(0, at) + text + out.slice(at)
    }
    return out
}

export const awaitProbePlugin = (input: {
    repoRoot: string
    scope: MigrationScope
}): Plugin => ({
    name: 'upgrade-await-probe',
    enforce: 'pre',
    transform(code, id) {
        const path = id.replace(/\?.*$/, '')
        const repoPath = relative(input.repoRoot, path).split(sep).join('/')
        if (repoPath.startsWith('..') || repoPath === path) return null
        if (!isMigrationCode(input.scope, repoPath)) return null
        const instrumented = instrumentAwaits(code, repoPath)
        return instrumented === null ? null : { code: instrumented, map: null }
    },
})
