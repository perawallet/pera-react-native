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

import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { TransactionWarning } from '@perawallet/wallet-core-signing'
import de from '@i18n/locales/de.json'
import en from '@i18n/locales/en.json'
import es from '@i18n/locales/es.json'
import fr from '@i18n/locales/fr.json'
import ptBR from '@i18n/locales/pt-BR.json'
import tr from '@i18n/locales/tr.json'
import { useWarningItem } from '../useWarningItem'

const LOCALES = { de, en, es, fr, 'pt-BR': ptBR, tr }

const mockT = vi.hoisted(() => vi.fn((key: string) => key))
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: mockT }),
}))

const ETH_SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'sepolia' }
const ALGO_SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const closeAccount: TransactionWarning = {
    type: 'close-account',
    senderAddress: 'SENDER',
    targetAddress: 'TARGET',
}

describe('useWarningItem', () => {
    beforeEach(() => {
        mockT.mockClear()
    })

    it('shows an EVM high fee in ETH with 18 decimals', () => {
        const warning: TransactionWarning = {
            type: 'high-fee',
            totalFee: 1_500_000_000_000_000_000n,
        }

        const { result } = renderHook(() =>
            useWarningItem({ warning, isGroup: false, scope: ETH_SCOPE }),
        )

        expect(result.current.icon).toBe('info')
        expect(mockT).toHaveBeenCalledWith(
            'transactions.warning.high_fee_warning',
            { fee: '1.50 ETH' },
        )
    })

    it('shows an Algorand high fee in ALGO with 6 decimals', () => {
        const warning: TransactionWarning = {
            type: 'high-fee',
            totalFee: 2_000_000n,
        }

        renderHook(() =>
            useWarningItem({ warning, isGroup: false, scope: ALGO_SCOPE }),
        )

        expect(mockT).toHaveBeenCalledWith(
            'transactions.warning.high_fee_warning',
            { fee: '2.00 ALGO' },
        )
    })

    it('uses the single-transaction copy for a close-account warning', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: closeAccount,
                isGroup: false,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current.icon).toBe('trash')
        expect(mockT).toHaveBeenCalledWith(
            'transactions.warning.close_account_warning',
            { address: 'TARGET' },
        )
        expect(mockT).toHaveBeenCalledWith(
            'transactions.warning.from_account',
            { address: 'SENDER' },
        )
    })

    it('uses the close-asset copy and icon for a close-asset warning', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: { ...closeAccount, type: 'close-asset' },
                isGroup: false,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current.icon).toBe('unlink')
        expect(result.current.emphasis).toBeUndefined()
        expect(mockT).toHaveBeenCalledWith(
            'transactions.warning.close_asset_warning',
            { address: 'TARGET' },
        )
    })

    it('names the asset beside the account it leaves', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: { ...closeAccount, type: 'close-asset', assetId: '7' },
                isGroup: true,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current.caption).toBe(
            'transactions.warning.from_account\ntransactions.common.asset_id 7',
        )
    })

    it.each(Object.entries(LOCALES))(
        'names the target address in the %s group copy',
        (_locale, { transactions: { warning } }) => {
            for (const copy of [
                warning.close_account_group_warning,
                warning.close_asset_group_warning,
                warning.rekey_group_warning,
                warning.asset_freeze_group_warning,
            ]) {
                expect(copy).toContain('{{address}}')
            }
        },
    )

    it('emphasises the freeze warning for an asset freeze', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: { ...closeAccount, type: 'asset-freeze' },
                isGroup: false,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current.icon).toBe('snowflake')
        expect(result.current.emphasis).toBe(
            'transactions.warning.asset_freeze_warning_bold',
        )
    })

    it.each([
        ['app-clear', 'app_clear'],
        ['app-update', 'app_update'],
        ['app-delete', 'app_delete'],
        ['asset-roles', 'asset_roles'],
        ['asset-destroy', 'asset_destroy'],
    ] as const)(
        'names the application or asset in a %s warning',
        (type, key) => {
            const subject = { senderAddress: 'SENDER', targetId: '1234' }
            const warning: TransactionWarning =
                type === 'asset-roles'
                    ? { type, ...subject, roles: {} }
                    : { type, ...subject }

            const { result } = renderHook(() =>
                useWarningItem({ warning, isGroup: false, scope: ALGO_SCOPE }),
            )
            expect(result.current.message).toBe(
                `transactions.warning.${key}_warning`,
            )
            expect(mockT).toHaveBeenCalledWith(
                `transactions.warning.${key}_warning`,
                { id: '1234' },
            )

            const { result: group } = renderHook(() =>
                useWarningItem({ warning, isGroup: true, scope: ALGO_SCOPE }),
            )
            expect(group.current.message).toBe(
                `transactions.warning.${key}_group_warning`,
            )
            expect(group.current.caption).toContain(
                key.startsWith('app_')
                    ? 'transactions.summary.app_id'
                    : 'transactions.common.asset_id 1234',
            )
        },
    )

    it('lists the new and the cleared roles of an asset in a group', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: {
                    type: 'asset-roles',
                    senderAddress: 'SENDER',
                    targetId: '7',
                    roles: { manager: 'NEW_MANAGER', clawback: 'NEW_CLAWBACK' },
                },
                isGroup: true,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current.caption?.split('\n').slice(1)).toEqual([
            'transactions.common.asset_id 7',
            'transactions.asset_config.manager: NEW_MANAGER',
            'transactions.asset_config.reserve: transactions.asset_config.no_role',
            'transactions.asset_config.freeze_addr: transactions.asset_config.no_role',
            'transactions.asset_config.clawback: NEW_CLAWBACK',
        ])
    })

    it('emphasises that a non-participation key registration is permanent', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: { ...closeAccount, type: 'non-participation' },
                isGroup: false,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current).toMatchObject({
            message: 'transactions.warning.non_participation_warning',
            emphasis: 'transactions.warning.non_participation_warning_bold',
        })
    })

    it('uses the group copy for a close-account warning in a group', () => {
        renderHook(() =>
            useWarningItem({
                warning: closeAccount,
                isGroup: true,
                scope: ALGO_SCOPE,
            }),
        )

        expect(mockT).toHaveBeenCalledWith(
            'transactions.warning.close_account_group_warning',
            { address: 'TARGET' },
        )
    })

    it('emphasises the rekey warning for a delegation', () => {
        const { result } = renderHook(() =>
            useWarningItem({
                warning: { ...closeAccount, type: 'delegation' },
                isGroup: false,
                scope: ALGO_SCOPE,
            }),
        )

        expect(result.current.emphasis).toBe(
            'transactions.warning.rekey_warning_bold',
        )
    })
})
