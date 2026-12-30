/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import type { Node, RuleContext } from 'lanekeep'
import {
    CHAIN_TERMS,
    CHAIN_TERMS_PATTERN,
    CHAIN_TERM_EXCEPTIONS,
    CONTRACT_TRAITS,
    chainTermsIn,
} from '../shared/chain-terms.js'
import { ownText, referencesQuery } from '../shared/references.js'
import { TEST_SUPPORT, withoutTests } from '../shared/scope.js'

// A package joins once its chain half sits behind adapters. These also keep
// their comments chain-free; the others explain adapter behaviour in prose, so
// only their names and literals are checked.
const PROSE_CHECKED_PACKAGES = [
    'backup',
    'conformance-core',
    'device',
    'migrate',
]
const CODE_CHECKED_PACKAGES = [
    'accounts',
    'app-integrity',
    'assets',
    'background',
    'banners',
    'chain-shared',
    'config',
    'connections',
    'currencies',
    'discover',
    'hardware-wallet',
    'ledger',
    'names',
    'projects',
    'remote-config',
    'search',
    'security',
    'settings',
    'signing',
    'staking',
    'swaps',
    'transactions',
]

export const CHAIN_NEUTRAL_PACKAGES: readonly string[] = [
    ...PROSE_CHECKED_PACKAGES,
    ...CODE_CHECKED_PACKAGES,
]

// "round" and "opt in" are also plain English, so prose may use them.
const PLAIN_ENGLISH_WORDS = new Set(['round', 'opt-in'])
const PROSE_WORDS = new Set(
    Object.keys(CHAIN_TERMS.algorand).filter(
        word => !PLAIN_ENGLISH_WORDS.has(word),
    ),
)

// A support or product page may carry a chain's name in its path.
const URL_LITERAL = /^(['"`])https?:\/\/\S*\1$/

const PROSE_KINDS = new Set(['comment', 'jsx_text'])
export const PROSE_CHECKED_PATH = new RegExp(
    `(^|/)packages/(${PROSE_CHECKED_PACKAGES.join('|')})/src/`,
)

// `Math.round(x)` and `amount.round()` are arithmetic, not a block.
const isRoundingCall = (ctx: RuleContext, token: Node): boolean => {
    if (ctx.text(token) !== 'round') return false
    if (ctx.kind(token) !== 'property_identifier') return false
    const member = ctx.parent(token)
    if (member === undefined || ctx.kind(member) !== 'member_expression') {
        return false
    }
    // Also passed uncalled: `amounts.map(Math.round)`.
    if (ctx.text(member) === 'Math.round') return true
    const call = ctx.parent(member)
    return call !== undefined && ctx.kind(call) === 'call_expression'
}

const exceptedWords = (filePath: string): ReadonlySet<string> =>
    new Set(
        CHAIN_TERM_EXCEPTIONS.filter(entry =>
            filePath.endsWith(entry.file),
        ).flatMap(entry => entry.words),
    )

export default defineRule({
    id: 'pera/no-algorand-terms-in-chain-neutral-packages',
    severity: 'error',
    card: {
        message: 'a chain-neutral package names a chain-specific concept',
        remediation:
            "Reach a chain through the package's chain adapter: put chain code in packages/chain-algorand or packages/chain-ethereum, or name the concept neutrally (delegation/authority for rekey, quantum or pq for falcon, node or network for algod, cursor for round, native or base units for Algo and microAlgo). A word that can't move, such as a persisted key or a wire field, takes an in-place suppression with its reason when it sits on one line, or is listed for its file in CHAIN_TERM_EXCEPTIONS in lanekeep/shared/chain-terms.ts when the file uses it throughout. App feature modules such as apps/mobile/src/modules/rekey are outside the rule and keep their product's word.",
        examples: {
            bad: 'export class RekeyError extends AppError {}',
            good: 'export class DelegationError extends AppError {}',
        },
    },
    gates: withoutTests({
        pathMatches: [
            `**/packages/{${CHAIN_NEUTRAL_PACKAGES.join(',')}}/src/**`,
        ],
        // A generated table holds what each chain package declares, as data.
        pathNotMatches: [...TEST_SUPPORT, '**/*.generated.ts'],
    }),
    query: referencesQuery(CHAIN_TERMS_PATTERN),
    check(ctx, m) {
        const token = m.token
        if (token === undefined) return
        const isProse = PROSE_KINDS.has(ctx.kind(token) ?? '')
        if (isProse && !PROSE_CHECKED_PATH.test(ctx.filePath)) return
        const text = ownText(ctx, token)
        if (CONTRACT_TRAITS.has(text) || isRoundingCall(ctx, token)) return
        if (URL_LITERAL.test(text)) return
        const excepted = exceptedWords(ctx.filePath)
        const word = chainTermsIn(text).find(
            term => !excepted.has(term) && (!isProse || PROSE_WORDS.has(term)),
        )
        if (word === undefined) return
        ctx.report(
            token,
            `"${word}" is a chain-specific term in a chain-neutral package`,
        )
    },
})
