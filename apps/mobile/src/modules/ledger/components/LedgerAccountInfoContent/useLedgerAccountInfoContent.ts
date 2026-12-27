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

import { useMemo } from 'react'
import type { Decimal } from 'decimal.js'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    useLedgerAccountPreview,
    buildAccount,
    type AssetWithAccountBalance,
    type WalletAccount,
    type HardwareWalletAccount,
    type WatchAccount,
} from '@perawallet/wallet-core-accounts'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { AccountDisplayState } from '@components/AccountIcon'
import { useLanguage } from '@hooks/useLanguage'

export type LedgerInfoListItem =
    | { kind: 'sectionHeader'; key: string; title: string }
    | {
          kind: 'account'
          key: string
          account: WalletAccount
          /** Display units of the chain's native asset. */
          nativeBalance: Decimal
          /** `undefined` while the price is unknown. */
          nativeUsdPrice: Optional<Decimal>
          // Forced because the synth account isn't yet in the store, so
          // AccountIcon can't derive signability from canSignWith.
          displayStateOverride?: AccountDisplayState
      }
    | {
          kind: 'asset'
          key: string
          accountBalance: AssetWithAccountBalance
          /** `undefined` while the price is unknown. */
          usdPrice: Optional<Decimal>
          /** False when metadata is missing — the row shows no balance. */
          hasKnownDecimals: boolean
      }
    | {
          kind: 'authorityAccount'
          key: string
          account: WalletAccount
          displayStateOverride?: AccountDisplayState
      }
    | { kind: 'notice'; key: string; text: string }

type UseLedgerAccountInfoContentResult = {
    title: string
    items: LedgerInfoListItem[]
    isLoading: boolean
    isError: boolean
    refetch: () => void
}

const ledgerDisplayAccount = (
    address: string,
    accountIndex: number,
    chainId: ChainId,
): HardwareWalletAccount =>
    buildAccount({
        id: address,
        custody: {
            kind: 'hardware',
            device: {
                manufacturer: 'ledger',
                deviceId: '',
                deviceName: '',
                transportType: 'ble',
            },
            accountIndex,
        },
        chainId,
        chains: { [chainId]: { address } },
    })

const watchDisplayAccount = (address: string, chainId: ChainId): WatchAccount =>
    buildAccount({
        id: address,
        custody: { kind: 'watch' },
        chainId,
        chains: { [chainId]: { address } },
    })

export const useLedgerAccountInfoContent = (
    address: string,
    accountIndex: number,
    chainId: ChainId,
    /** When provided, used as the sheet title instead of the default `Ledger #N` label. */
    titleOverride?: string,
): UseLedgerAccountInfoContentResult => {
    const { t } = useLanguage()
    const scope = useSelectedScope(chainId)
    const { preview, isLoading, isError, refetch } = useLedgerAccountPreview(
        address,
        scope,
    )

    const items = useMemo<LedgerInfoListItem[]>(() => {
        if (!preview) return []

        // Build the synth account for the sheet's own address.
        // If the account is rekeyed to an auth address, render it as a watch
        // account (the preview records its authority). Otherwise render it as a hardware
        // Ledger account so AccountDisplay/AccountIcon show the correct icon.
        const synthAccount: WalletAccount =
            preview.delegation.kind === 'delegatedTo'
                ? watchDisplayAccount(preview.address, scope.chainId)
                : ledgerDisplayAccount(
                      preview.address,
                      accountIndex,
                      scope.chainId,
                  )

        const nativePreviewAsset = preview.assets.find(a => a.isNative)
        const nativeUsdPrice = nativePreviewAsset?.usdPrice

        const list: LedgerInfoListItem[] = [
            {
                kind: 'sectionHeader',
                key: 'h-details',
                title: t('ledger.account_info.account_details'),
            },
            {
                kind: 'account',
                key: 'account',
                account: synthAccount,
                nativeBalance: preview.nativeBalance,
                nativeUsdPrice,
                // For the rekeyed-to case the synth is a watch + rekey,
                // and the auth Ledger isn't in the store yet — force the
                // signable icon. For the plain Ledger case the base type
                // already yields the right icon, no override needed.
                ...(preview.delegation.kind === 'delegatedTo'
                    ? { displayStateOverride: 'rekeyedSignable' as const }
                    : {}),
            },
            {
                kind: 'sectionHeader',
                key: 'h-assets',
                title: t('ledger.account_info.assets'),
            },
            ...preview.assets.map((asset): LedgerInfoListItem => ({
                kind: 'asset',
                key: `asset-${asset.assetId}`,
                accountBalance: {
                    assetId: asset.assetId,
                    amount: asset.amount,
                    restriction: asset.restriction,
                    // Holding value in the native asset (display units):
                    // amount * usdPrice / nativeUsdPrice; unknown while the
                    // native USD price is.
                    nativeValue:
                        !asset.usdPrice ||
                        !nativeUsdPrice ||
                        nativeUsdPrice.isZero()
                            ? null
                            : asset.amount
                                  .times(asset.usdPrice)
                                  .div(nativeUsdPrice),
                    // This field is USD; the preview's is in the preferred currency.
                    fiatValue: null,
                } satisfies AssetWithAccountBalance,
                usdPrice: asset.usdPrice,
                hasKnownDecimals: asset.hasKnownDecimals,
            })),
        ]

        if (preview.delegation.kind === 'delegatedTo') {
            // Build a synth hardware account for the auth address (it's a Ledger
            // signing key). accountIndex 0 is a safe placeholder — AccountDisplay
            // only reads kind/address/name for display.
            const authSynthAccount = ledgerDisplayAccount(
                preview.delegation.authorityAddress,
                0,
                scope.chainId,
            )
            list.push(
                {
                    kind: 'sectionHeader',
                    key: 'h-rekey',
                    title: t('ledger.account_info.can_be_signed_by'),
                },
                {
                    kind: 'authorityAccount',
                    key: `rekey-${preview.delegation.authorityAddress}`,
                    account: authSynthAccount,
                    // synth is hardware — base icon resolves to Ledger.
                },
            )
        } else if (preview.delegation.kind === 'canSignFor') {
            list.push({
                kind: 'sectionHeader',
                key: 'h-rekey',
                title: t('ledger.account_info.can_sign_for'),
            })
            preview.delegation.addresses.forEach(addr => {
                // These rekeyed addresses are watch accounts (no key on this device).
                const watchSynth = watchDisplayAccount(addr, scope.chainId)
                list.push({
                    kind: 'authorityAccount',
                    key: `rekey-${addr}`,
                    account: watchSynth,
                    // Address is rekeyed to this Ledger — display as
                    // signable even though the synth carries no rekey.
                    displayStateOverride: 'rekeyedSignable',
                })
            })
        } else if (preview.delegation.kind === 'unknown') {
            list.push(
                {
                    kind: 'sectionHeader',
                    key: 'h-rekey',
                    title: t('ledger.account_info.can_sign_for'),
                },
                {
                    kind: 'notice',
                    key: 'rekey-unknown',
                    text: t('ledger.account_info.can_sign_for_unknown'),
                },
            )
        }

        return list
    }, [preview, t, accountIndex, scope.chainId])

    return {
        title:
            titleOverride ??
            t('ledger.account_info.default_title', { index: accountIndex }),
        items,
        isLoading,
        isError,
        refetch,
    }
}
