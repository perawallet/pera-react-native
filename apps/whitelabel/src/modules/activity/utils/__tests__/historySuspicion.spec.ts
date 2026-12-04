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

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import {
    i18nKey,
    type BalanceChange,
    type ChainId,
    type TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import { createChainProvider } from '@test-utils/chainProvider'
import {
    historySuspicionOf,
    type HistorySuspicionParams,
} from '../historySuspicion'

const provider = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider.current,
}))
beforeAll(() => {
    provider.current = createChainProvider()
})

vi.mock('@perawallet/wallet-core-currencies', () => ({
    imitatedTickerOf: (_ref: unknown, unitName?: string) =>
        unitName === 'USDꓚ' ? 'USDC' : null,
}))

vi.mock('@perawallet/wallet-core-assets', async () => ({
    ...(await vi.importActual<object>('@packages/assets/src/spam-text')),
    PeraAssetVerificationTier: {
        verified: 'verified',
        unverified: 'unverified',
        suspicious: 'suspicious',
    },
}))

const ME = '0xme'
const OTHER = '0xother'
const USDC = '0xusdc'

const transfer = (
    direction: TransactionSummary['direction'],
    value: number,
    symbol = 'USDC',
    chainId: ChainId = 'ethereum',
): TransactionSummary => ({
    kind: 'token-transfer',
    title: { key: i18nKey('transactions.list_item.send') },
    icon: direction === 'in' ? 'receive' : 'send',
    direction,
    amount: {
        assetRef: { chainId, assetId: USDC },
        value: new Decimal(value),
        display: { symbol, decimals: 6 },
    },
})

const assess = (overrides: Partial<HistorySuspicionParams>) =>
    historySuspicionOf({
        summary: transfer('out', 5),
        signer: ME,
        isSignedElsewhere: undefined,
        accountAddress: ME,
        chainId: 'ethereum',
        isSuspectedPoisoning: false,
        storedAssets: undefined,
        ...overrides,
    })

const stored = (asset: Partial<PeraAsset>) =>
    new Map([[USDC, { assetId: USDC, ...asset } as PeraAsset]])

describe('historySuspicionOf', () => {
    it('leaves the account’s own send alone', () => {
        expect(assess({})).toBeNull()
    })

    it('leaves a real token another address sent from the account alone', () => {
        expect(assess({ signer: OTHER })).toBeNull()
    })

    it.each([
        ['signed by another address', { signer: OTHER }],
        [
            'known only from a transfer log',
            { signer: undefined, isSignedElsewhere: true },
        ],
    ])('reads a zero send %s as spoofed', (_label, overrides) => {
        expect(assess({ ...overrides, summary: transfer('out', 0) })).toEqual({
            kind: 'spoofed',
        })
    })

    it('names a look-alike token another address sent as imitated', () => {
        expect(
            assess({ signer: OTHER, summary: transfer('out', 5, 'USDꓚ') }),
        ).toEqual({ kind: 'imitated', code: 'USDC' })
    })

    it('reads a look-alike past the visible amounts that another address sent as spoofed', () => {
        const leg = (assetId: string, symbol: string): BalanceChange => ({
            assetRef: { chainId: 'ethereum', assetId },
            value: new Decimal(-1),
            display: { symbol, decimals: 0 },
        })

        expect(
            assess({
                signer: OTHER,
                summary: {
                    ...transfer('out', 1),
                    balanceChanges: [
                        leg('0xa', 'AAA'),
                        leg('0xb', 'BBB'),
                        leg('0xc', 'USDꓚ'),
                    ],
                },
            }),
        ).toEqual({ kind: 'spoofed' })
    })

    it('never reads an Algorand send another address signed as spoofed, as 0-ALGO sends are routine', () => {
        expect(
            assess({
                chainId: 'algorand',
                signer: OTHER,
                summary: transfer('out', 0, 'ALGO', 'algorand'),
            }),
        ).toBeNull()
    })

    it('puts suspected poisoning ahead of a look-alike', () => {
        expect(
            assess({
                isSuspectedPoisoning: true,
                signer: OTHER,
                summary: transfer('out', 5, 'USDꓚ'),
            }),
        ).toEqual({ kind: 'poisoning' })
    })

    it('flags a received token Pera marks suspicious', () => {
        expect(
            assess({
                summary: transfer('in', 1),
                storedAssets: stored({
                    peraMetadata: { verificationTier: 'suspicious' },
                } as Partial<PeraAsset>),
            }),
        ).toEqual({ kind: 'flagged-token' })
    })

    it('flags a received token whose symbol calls to claim', () => {
        expect(
            assess({ summary: transfer('in', 1, 'Claim reward at x.com') }),
        ).toEqual({ kind: 'flagged-token' })
    })

    it('leaves a scam-named asset alone on a chain where the user opts in to each asset', () => {
        expect(
            assess({
                chainId: 'algorand',
                summary: transfer('in', 1, 'Claim reward', 'algorand'),
            }),
        ).toBeNull()
    })

    it('judges only the visible amounts for a flagged token', () => {
        const leg = (assetId: string, symbol: string): BalanceChange => ({
            assetRef: { chainId: 'ethereum', assetId },
            value: new Decimal(1),
            display: { symbol, decimals: 0 },
        })

        expect(
            assess({
                summary: {
                    ...transfer('none', 1),
                    kind: 'contract-call',
                    balanceChanges: [
                        leg('0xa', 'AAA'),
                        leg('0xb', 'BBB'),
                        leg('0xc', 'Claim now'),
                    ],
                },
            }),
        ).toBeNull()
    })
})
