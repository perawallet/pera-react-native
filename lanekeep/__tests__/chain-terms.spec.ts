/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHAIN_FAMILIES } from '../../packages/chain-contract/src/models/identity.js'
import { PROSE_CHECKED_PATH } from '../rules/no-algorand-terms-in-chain-neutral-packages.js'
import {
    CHAIN_TERMS,
    CHAIN_TERM_EXCEPTIONS,
    CONTRACT_TRAITS,
    chainTermsIn,
} from '../shared/chain-terms.js'
import { REPO_ROOT } from './helpers.js'

const exceptedWords = CHAIN_TERM_EXCEPTIONS.flatMap(({ file, words }) =>
    words.map(word => ({ file, word })),
)

const COMMENTS = /\/\*[\s\S]*?\*\/|(?<![:\\])\/\/.*$/gm

// Only what the rule would report keeps an exception alive: not a contract
// trait's name, nor a comment outside the prose-checked packages.
const excusableText = (file: string): string => {
    const source = readFileSync(resolve(REPO_ROOT, file), 'utf8')
    return [...CONTRACT_TRAITS].reduce(
        (text, trait) => text.replaceAll(trait, ''),
        PROSE_CHECKED_PATH.test(file) ? source : source.replace(COMMENTS, ''),
    )
}

describe('lanekeep chain terms', () => {
    it('brings words for every chain family, and no other', () => {
        expect(Object.keys(CHAIN_TERMS)).toEqual(CHAIN_FAMILIES)
        expect(
            Object.values(CHAIN_TERMS).filter(
                words => Object.keys(words).length === 0,
            ),
        ).toEqual([])
    })

    it.each([
        [
            'microAlgo',
            [
                'microAlgo',
                'microAlgos',
                'MicroAlgo',
                'totalFeeMicroAlgos',
                'micro_algos',
                'MICRO_ALGO',
                'MICROALGOS',
            ],
        ],
        [
            'Algo',
            [
                'Algo',
                "'ALGO'",
                'Algos',
                'shouldClaimAlgo',
                'algoAmount',
                'AlgoAsset',
                'minAlgos',
                'ALGO_ASSET_ID',
                'MIN_ALGO',
                'MIN_ALGO_BALANCE',
            ],
        ],
        [
            'round',
            [
                'round',
                'Round',
                'rounds',
                'tx.round',
                'confirmedRound',
                'observedRounds',
                'roundTime',
                'roundNumber',
                'round_time',
                'round-time',
                'last_round',
                'first-round',
                'MAX_ROUNDS',
            ],
        ],
        [
            'opt-in',
            [
                'opt-in',
                'optIn',
                'OptIn',
                'opted-in',
                'optedIn',
                'opt in',
                'optInSteps',
                'assetOptIn',
                'totalAssetsOptedIn',
                'asset_opt_in',
                'ASSET_OPT_IN',
                'OPTED_IN',
            ],
        ],
    ])('finds %s in every casing it is written in', (word, texts) => {
        expect(
            texts.filter(text => !chainTermsIn(text).includes(word)),
        ).toEqual([])
    })

    it.each([
        'algorithm',
        'HASH_ALGORITHM',
        'ROUND_DOWN_MODE',
        "'round-trip'",
        'background',
        'around',
        'rounded',
        'roundedCorners',
        'RoundedRect',
        'microsecond',
        'options',
        'adoptInput',
        'optOut',
        'optInfo',
        'ed25519',
        'Ed25519',
        'useNetworks',
    ])('leaves the look-alike %s alone', text => {
        expect(chainTermsIn(text)).toEqual([])
    })

    it('lists every word a text holds, in table order', () => {
        expect(chainTermsIn('algorandOptInRound')).toEqual([
            'algorand',
            'round',
            'opt-in',
        ])
    })

    it('gives every exception a reason', () => {
        expect(
            CHAIN_TERM_EXCEPTIONS.filter(
                entry => entry.reason.trim().length === 0,
            ),
        ).toEqual([])
    })

    it('excuses no file and word twice', () => {
        const pairs = exceptedWords.map(({ file, word }) => `${file} ${word}`)

        expect(new Set(pairs).size).toBe(pairs.length)
    })

    it('excuses only words the file still holds', () => {
        expect(
            exceptedWords.filter(
                ({ file, word }) =>
                    !chainTermsIn(excusableText(file)).includes(word),
            ),
        ).toEqual([])
    })
})
