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

// @vitest-environment node

import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { WatchTransfer } from '../slot'
import {
    isWatchApprovableSigner,
    requestDigest,
    toWatchRequestSummary,
    type WatchRequestSummaryInput,
} from '../requests'

const mocks = vi.hoisted(() => ({ resolveSignerCredential: vi.fn() }))

// The global mock stubs the formatters; the summary's strings are the point here.
vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-shared')),
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    resolveSignerCredential: mocks.resolveSignerCredential,
}))

const SENDER = 'S'.repeat(58)
const RECEIVER = 'R'.repeat(58)

const transfer: WatchTransfer = {
    kind: 'asset-transfer',
    sender: SENDER,
    receiver: RECEIVER,
    signer: SENDER,
    isMultisig: false,
    assetId: '31566704',
    amount: new Decimal(12_500_000),
    fee: new Decimal(1000),
    fingerprint: 'TXID-1',
}

const input = (
    overrides: Partial<WatchRequestSummaryInput> = {},
): WatchRequestSummaryInput => ({
    id: 'dapp:r-1',
    source: 'dapp',
    createdAt: 1000,
    title: 'dApp request',
    accountName: 'Main',
    dappName: 'Example Swap',
    sharedAccountAddress: null,
    approval: { isApprovable: true, transfer },
    isSignerApprovable: true,
    asset: { name: 'USD Coin', unitName: 'USDC', decimals: 6 },
    nativeAsset: { name: 'Algo', unitName: 'ALGO', decimals: 6 },
    names: address => (address === SENDER ? 'Main' : null),
    locale: 'en',
    isPrivacyMode: false,
    ...overrides,
})

const account = { id: 'a' } as WalletAccount

describe('requestDigest', () => {
    it('is the hex SHA-256 of the id and fingerprints, one per line', () => {
        expect(requestDigest('dapp:r-1', ['TXID-1'])).toBe(
            createHash('sha256').update('dapp:r-1\nTXID-1').digest('hex'),
        )
    })

    it('digest changes when a fingerprint changes', () => {
        expect(requestDigest('dapp:r-1', ['TXID-1'])).not.toBe(
            requestDigest('dapp:r-1', ['TXID-2']),
        )
    })

    it('changes with the request id for the same transaction', () => {
        expect(requestDigest('dapp:r-1', ['TXID-1'])).not.toBe(
            requestDigest('dapp:r-2', ['TXID-1']),
        )
    })
})

describe('toWatchRequestSummary', () => {
    it('summary has approval for an approvable transfer and signer', () => {
        const summary = toWatchRequestSummary(input())

        expect(summary).toEqual({
            id: 'dapp:r-1',
            source: 'dapp',
            createdAt: 1000,
            title: 'dApp request',
            accountName: 'Main',
            dappName: 'Example Swap',
            sharedAccountAddress: null,
            amount: '12.5 USDC',
            approval: {
                digest: requestDigest('dapp:r-1', ['TXID-1', SENDER]),
                fromName: 'Main',
                fromAddress: 'SSSSS...SSSSS',
                toName: null,
                toAddress: 'RRRRR...RRRRR',
                fee: '0.001 ALGO',
            },
        })
    })

    // The fingerprint covers what is signed, not who signs it.
    it('digest changes when only the signer changes', () => {
        const rekeyed = toWatchRequestSummary(
            input({
                approval: {
                    isApprovable: true,
                    transfer: { ...transfer, signer: 'A'.repeat(58) },
                },
            }),
        )

        expect(rekeyed.approval?.digest).not.toBe(
            toWatchRequestSummary(input()).approval?.digest,
        )
    })

    it('names an unnamed sender by its shortened address', () => {
        const summary = toWatchRequestSummary(input({ names: () => null }))

        expect(summary.approval?.fromName).toBe('SSSSS...SSSSS')
    })

    it('no approval when the signer is a Ledger', () => {
        const summary = toWatchRequestSummary(
            input({ isSignerApprovable: false }),
        )

        expect(summary.approval).toBeNull()
        expect(summary.amount).toBe('12.5 USDC')
    })

    it('no approval or amount when the asset record is unknown', () => {
        const summary = toWatchRequestSummary(input({ asset: null }))

        expect(summary.approval).toBeNull()
        expect(summary.amount).toBeNull()
    })

    it('no approval or amount when the slot refuses the request', () => {
        const summary = toWatchRequestSummary(
            input({ approval: { isApprovable: false, reason: 'group' } }),
        )

        expect(summary.approval).toBeNull()
        expect(summary.amount).toBeNull()
        expect(summary.accountName).toBe('Main')
    })

    it('no approval when no chain slot read the request', () => {
        const summary = toWatchRequestSummary(input({ approval: null }))

        expect(summary.approval).toBeNull()
        expect(summary.amount).toBeNull()
    })

    it('no approval or names in privacy mode', () => {
        const summary = toWatchRequestSummary(
            input({
                isPrivacyMode: true,
                source: 'multisig',
                sharedAccountAddress: 'M'.repeat(58),
            }),
        )

        expect(summary).toEqual({
            id: 'dapp:r-1',
            source: 'multisig',
            createdAt: 1000,
            title: 'dApp request',
            accountName: null,
            dappName: null,
            sharedAccountAddress: null,
            amount: null,
            approval: null,
        })
    })
})

describe('isWatchApprovableSigner', () => {
    beforeEach(() => {
        mocks.resolveSignerCredential.mockReset()
    })

    it('accepts a local ed25519 key', () => {
        mocks.resolveSignerCredential.mockReturnValue({
            custody: 'local',
            scheme: 'ed25519',
        })

        expect(isWatchApprovableSigner(account, 'algorand')).toBe(true)
        expect(mocks.resolveSignerCredential).toHaveBeenCalledWith(
            account,
            'algorand',
        )
    })

    it('isWatchApprovableSigner rejects falcon-1024 and hardware', () => {
        mocks.resolveSignerCredential.mockReturnValueOnce({
            custody: 'local',
            scheme: 'falcon-1024',
        })
        mocks.resolveSignerCredential.mockReturnValueOnce({
            custody: 'hardware',
            scheme: 'ed25519',
        })

        expect(isWatchApprovableSigner(account, 'algorand')).toBe(false)
        expect(isWatchApprovableSigner(account, 'algorand')).toBe(false)
    })

    it('rejects an account with no signer', () => {
        mocks.resolveSignerCredential.mockImplementation(() => {
            throw new Error('No signing capability')
        })

        expect(isWatchApprovableSigner(account, 'algorand')).toBe(false)
    })
})
