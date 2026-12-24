/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    CHAIN_FAMILIES,
    CHAIN_IDS,
} from '../../packages/chain-contract/src/models/identity.js'
import {
    CHAIN_FAMILIES as RULE_CHAIN_FAMILIES,
    CHAIN_IDS as RULE_CHAIN_IDS,
    NOT_CHAIN_NAMES,
    isNotChainName,
} from '../shared/chain-ids.js'
import { COMMENTS, REPO_ROOT } from './helpers.js'

describe('lanekeep chain ids', () => {
    it('bans every ChainId', () => {
        expect(RULE_CHAIN_IDS).toEqual(CHAIN_IDS)
    })

    it('bans every chain family', () => {
        expect(RULE_CHAIN_FAMILIES).toEqual(CHAIN_FAMILIES)
    })

    it('gives every look-alike a reason', () => {
        expect(
            NOT_CHAIN_NAMES.filter(entry => entry.reason.trim().length === 0),
        ).toEqual([])
    })

    it('excuses only look-alikes the file still holds', () => {
        expect(
            NOT_CHAIN_NAMES.filter(({ file, word }) => {
                const source = readFileSync(resolve(REPO_ROOT, file), 'utf8')
                return !new RegExp(`(['"])${word}\\1`).test(
                    source.replace(COMMENTS, ''),
                )
            }),
        ).toEqual([])
    })

    it('excuses a look-alike only for that word in that file', () => {
        const file = 'packages/search/src/hooks/useGlobalSearch.ts'

        expect(isNotChainName(`/repo/${file}`, 'base')).toBe(true)
        expect(isNotChainName(file, 'algorand')).toBe(false)
        expect(isNotChainName('packages/search/src/index.ts', 'base')).toBe(
            false,
        )
    })
})
