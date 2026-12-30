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

import { describe, expect, it, vi } from 'vitest'
import { noAccountAppendBySpread } from '../rules/no-account-append-by-spread.js'
import {
    call,
    id,
    member,
    overridesWith,
    readOxlintConfig,
    withParents,
    type Node,
} from './helpers.js'

const RULE = 'pera/no-account-append-by-spread'

const spread = (name: string): Node => ({
    type: 'SpreadElement',
    argument: id(name),
})
const array = (...elements: Node[]): Node => ({
    type: 'ArrayExpression',
    elements,
})

const lintCall = (node: Node) => {
    const report = vi.fn()
    noAccountAppendBySpread.create({ report }).CallExpression(withParents(node))
    return report
}

// `<kind> next = <init>` followed by one read of `next` inside `useOf(next)`,
// which the mocked scope manager hands back as a reference.
const lintAlias = (kind: string, init: Node, useOf: (ref: Node) => Node) => {
    const report = vi.fn()
    const reference = id('next')
    withParents(useOf(reference))
    const getDeclaredVariables = vi.fn(() => [
        { references: [{ identifier: reference, isRead: () => true }] },
    ])
    noAccountAppendBySpread
        .create({ report, sourceCode: { getDeclaredVariables } })
        .VariableDeclaration({
            type: 'VariableDeclaration',
            kind,
            declarations: [
                { type: 'VariableDeclarator', id: id('next'), init },
            ],
        })
    return { report, reference }
}

const appended = () => array(spread('accounts'), id('added'))

describe(RULE, () => {
    it.each([
        ['setAccounts([...accounts, added])', id('setAccounts'), appended()],
        [
            'store.setAccounts([...accounts, added])',
            member(id('store'), 'setAccounts'),
            appended(),
        ],
        [
            'setAccounts([...accounts, ...added])',
            id('setAccounts'),
            array(spread('accounts'), spread('added')),
        ],
        [
            'setAccounts([added, ...accounts])',
            id('setAccounts'),
            array(id('added'), spread('accounts')),
        ],
    ])('reports %s', (_label, callee, argument) => {
        expect(
            lintCall(call(callee, [argument])),
        ).toHaveBeenCalledExactlyOnceWith({
            node: argument,
            messageId: 'appendBySpread',
        })
    })

    it.each([
        [
            'a state updater function',
            id('setAccounts'),
            { type: 'ArrowFunctionExpression', body: appended() },
        ],
        ['a lone spread', id('setAccounts'), array(spread('remaining'))],
        [
            'a mapped list',
            id('setAccounts'),
            call(member(id('accounts'), 'map'), [id('rename')]),
        ],
        [
            'a filtered list',
            id('setAccounts'),
            call(member(id('accounts'), 'filter'), [id('isKept')]),
        ],
        ['a literal without a spread', id('setAccounts'), array(id('a'))],
        ['another function', id('setOrder'), appended()],
    ])('allows %s', (_label, callee, argument) => {
        expect(lintCall(call(callee, [argument]))).not.toHaveBeenCalled()
    })

    it('reports a const appending list where it is written', () => {
        const { report, reference } = lintAlias('const', appended(), ref =>
            call(member(id('store'), 'setAccounts'), [ref]),
        )
        expect(report).toHaveBeenCalledExactlyOnceWith({
            node: reference,
            messageId: 'appendBySpread',
        })
    })

    it.each([
        ['a const passed elsewhere', 'const', appended(), 'planRemoval'],
        ['a let', 'let', appended(), 'setAccounts'],
        ['a const lone spread', 'const', array(spread('a')), 'setAccounts'],
    ])('allows %s', (_label, kind, init, callee) => {
        const { report } = lintAlias(kind, init, ref => call(id(callee), [ref]))
        expect(report).not.toHaveBeenCalled()
    })

    it('is an error in every production source that can reach the store', () => {
        const root = readOxlintConfig('.oxlintrc.json')
        const mobile = readOxlintConfig('apps/mobile/.oxlintrc.json')

        expect(
            overridesWith(root, RULE).map(o => [o.files, o.rules[RULE]]),
        ).toEqual([
            [
                [
                    'packages/*/src/**',
                    'extensions/*/src/**',
                    'apps/browser/src/**',
                    'apps/benchmarks/src/**',
                ],
                'error',
            ],
        ])
        expect(
            overridesWith(mobile, RULE).map(o => [o.files, o.rules[RULE]]),
        ).toEqual([[['src/**'], 'error']])
    })
})
