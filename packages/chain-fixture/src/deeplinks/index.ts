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

import type { Maybe, Optional } from '@perawallet/wallet-core-shared'
import { Decimal } from 'decimal.js'
import {
    ChainActionBuildError,
    type DeeplinkChainAdapter,
    type DeeplinkParseResult,
} from '@perawallet/wallet-core-deeplinks'
import {
    i18nKey,
    type AssetRef,
    type ChainActionData,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { fixtureCodec } from '@perawallet/wallet-core-chain-contract/testing'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

const PREFIX = /^fixturehex:/i
const ASSET_ID = /^(fx|token-\d+)$/
const BASE_UNITS = /^\d+$/
const STAKE = 'stake'

const toAssetRef = (raw: string, chainId: ChainId): Optional<AssetRef> =>
    ASSET_ID.test(raw) ? { chainId, assetId: raw } : undefined

const toStake = (
    sender: string,
    validator: Maybe<string>,
): Optional<Extract<ChainActionData, { family: 'fixture' }>> =>
    validator && fixtureCodec.isValid(validator)
        ? { family: 'fixture', action: 'stake', sender, validator }
        : undefined

const malformed: DeeplinkParseResult = { ok: false, reason: 'malformed' }
const target = { chainId: FIXTURE_CHAIN_ID }

/**
 * `fixturehex:<address>[?amount=&asset=&label=&note=]`, or
 * `fixturehex:stake?sender=&validator=`.
 */
const parse = (input: string): DeeplinkParseResult => {
    if (!PREFIX.test(input)) return malformed
    const rest = input.replace(PREFIX, '')
    const queryAt = rest.indexOf('?')
    const address = queryAt === -1 ? rest : rest.slice(0, queryAt)
    const query = new URLSearchParams(
        queryAt === -1 ? '' : rest.slice(queryAt + 1),
    )

    if (address.includes('@')) {
        return { ok: false, reason: 'unsupported-network' }
    }
    if (address.includes('/')) {
        return { ok: false, reason: 'unsupported-action' }
    }
    if (address === STAKE) {
        const sender = query.get('sender')
        const chainData =
            sender && fixtureCodec.isValid(sender)
                ? toStake(sender, query.get('validator'))
                : undefined
        return chainData
            ? {
                  ok: true,
                  intent: { kind: 'chain-action', target, chainData },
              }
            : malformed
    }
    if (!fixtureCodec.isValid(address)) return malformed

    const amount = query.get('amount')
    const asset = query.get('asset')
    const label = query.get('label') ?? undefined
    if (amount === null && asset === null) {
        return {
            ok: true,
            intent: { kind: 'address', target, address, label },
        }
    }
    const assetRef =
        asset === null ? undefined : toAssetRef(asset, FIXTURE_CHAIN_ID)
    if (asset !== null && !assetRef) return malformed
    if (amount !== null && !BASE_UNITS.test(amount)) return malformed

    return {
        ok: true,
        intent: {
            kind: 'payment',
            target,
            recipient: { address },
            assetRef,
            amount: amount === null ? undefined : new Decimal(amount),
            label,
            note: query.get('note') ?? undefined,
        },
    }
}

export const fixtureDeeplinkAdapter: Complete<DeeplinkChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    schemes: ['fixturehex'],
    canParse: input => PREFIX.test(input),
    parse,
    toAssetRef,
    buildChainAction: async (chainData, { scope }) => {
        assertFixtureScope(scope)
        if (chainData.family !== 'fixture') {
            throw new ChainActionBuildError(
                'missing-fields',
                'The link carries no fixturehex action',
            )
        }
        return {
            scope,
            payload: {
                signer: chainData.sender,
                body: `call:stake:${chainData.validator}`,
            },
            summary: {
                kind: 'contract-call',
                title: { key: i18nKey('errors.general.title') },
                direction: 'none',
                icon: 'contract-call',
            },
            chainData: { family: 'fixture' },
        }
    },
    toPeraLinkAction: (sender, fields) => toStake(sender, fields.validator),
    toPeraLinkPaymentData: fields =>
        fields.xnote
            ? { family: 'fixture', reference: fields.xnote }
            : undefined,
}
