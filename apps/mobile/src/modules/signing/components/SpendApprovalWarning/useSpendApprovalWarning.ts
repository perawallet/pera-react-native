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
import {
    i18nKey,
    type I18nKey,
    type SpendApproval,
} from '@perawallet/wallet-core-chain-contract'
import type { SignRequestSource } from '@perawallet/wallet-core-signing'
import { formatDatetime, type Optional } from '@perawallet/wallet-core-shared'
import type { IconName } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import {
    isFlaggedByVerify,
    spenderSiteMismatchOf,
} from '../../utils/knownContractSite'

export type SpendApprovalWarningRow = {
    type:
        | 'site-mismatch'
        | 'spend'
        | 'unlimited'
        | 'no-expiry'
        | 'long-lived'
        | 'long-lived-signature'
        | 'collection'
    icon: IconName
    message: string
    emphasis?: string
    caption?: string
}

export type SpendApprovalRequestKind = 'transaction' | 'signature'

export type SpendApprovalContext = {
    requestKind: SpendApprovalRequestKind
    source?: SignRequestSource
    /** Origin the platform observed (never dApp-asserted). */
    verifiedOrigin?: string
}

export type UseSpendApprovalWarningResult = {
    rows: SpendApprovalWarningRow[]
    spenderLabelKey: I18nKey
    /** When the allowance lapses, or "Never". */
    deadlineText: string
    /** Set for a permit whose signature has its own deadline apart from the allowance's. */
    signatureDeadlineText?: string
    /** Set when the spender is a well-known contract, even one asked for from another site. */
    knownSpenderName?: string
    /** A well-known spender, no attested other site and no Verify flag: the panel reads as information, not danger. */
    isTrusted: boolean
    /** A signed permit carries a deadline; an on-chain `approve` has none to show. */
    showsDeadline: boolean
    /** An on-chain approve's review already warns about an unlimited amount in its permission card. */
    showsUnlimitedWarning: boolean
    isUnlimited: boolean
}

type RowCopy = {
    icon: IconName
    message: I18nKey
    emphasis?: I18nKey
}

// A collection approval has no allowance; its own hook builds that row.
type SpendRowType = Exclude<
    SpendApprovalWarningRow['type'],
    'collection' | 'site-mismatch'
>

const ROW_COPY: Record<SpendRowType, RowCopy> = {
    spend: {
        icon: 'outflow',
        message: i18nKey('signing.spend_approval.spend_warning'),
        emphasis: i18nKey('signing.spend_approval.spend_warning_bold'),
    },
    unlimited: {
        icon: 'warning',
        message: i18nKey('signing.spend_approval.unlimited_warning'),
    },
    'no-expiry': {
        icon: 'pending',
        message: i18nKey('signing.spend_approval.no_deadline_warning'),
    },
    'long-lived': {
        icon: 'pending',
        message: i18nKey('signing.spend_approval.long_deadline_warning'),
    },
    'long-lived-signature': {
        icon: 'pending',
        message: i18nKey(
            'signing.spend_approval.signature_long_deadline_warning',
        ),
    },
}

const NFT_SPEND_MESSAGE = i18nKey('signing.spend_approval.nft_spend_warning')

// A transaction's approval reaches this panel only from a fungible approve or increaseAllowance;
// setApprovalForAll and an NFT approve review as their own kinds, so the NFT copy stays signature-only.
const TRANSACTION_SPEND_MESSAGE = i18nKey(
    'signing.spend_approval.spend_warning_transaction',
)

// A registry contract moves tokens only inside a call or signature the signer
// approves, so the "anyone can drain you" copy would overstate the risk.
const KNOWN_SPENDER_COPY: Partial<Record<SpendRowType, RowCopy>> = {
    spend: {
        icon: 'outflow',
        message: i18nKey('signing.spend_approval.known_spend_note'),
    },
    unlimited: {
        icon: 'info',
        message: i18nKey('signing.spend_approval.known_unlimited_note'),
    },
}

type SpenderCopy = { label: I18nKey; caption: I18nKey; message?: I18nKey }

const SPENDER_COPY: SpenderCopy = {
    label: i18nKey('signing.spend_approval.spender_label'),
    caption: i18nKey('signing.spend_approval.spender_caption'),
}

const TRANSFER_COPY: SpenderCopy = {
    label: i18nKey('signing.address_safety.role.recipient'),
    caption: i18nKey('signing.spend_approval.recipient_caption'),
    message: i18nKey('signing.spend_approval.transfer_warning'),
}

const COLLECTION_COPY: SpenderCopy = {
    label: i18nKey('signing.collection_approval.operator_label'),
    caption: i18nKey('signing.collection_approval.operator_caption'),
    message: i18nKey('signing.collection_approval.warning'),
}

const spenderCopyOf = ({
    isTransfer,
    allowances,
}: SpendApproval): SpenderCopy => {
    if (isTransfer) return TRANSFER_COPY
    return allowances.some(allowance => allowance.isEntireCollection)
        ? COLLECTION_COPY
        : SPENDER_COPY
}

export const useSpendApprovalWarning = (
    approval: SpendApproval,
    { requestKind, source, verifiedOrigin }: SpendApprovalContext,
): UseSpendApprovalWarningResult => {
    const { t } = useLanguage()

    return useMemo(() => {
        const {
            spender,
            knownSpender,
            allowances,
            deadline,
            isLongLived,
            signature,
        } = approval
        const mismatchedSite = knownSpender
            ? spenderSiteMismatchOf(
                  knownSpender.projectDomain,
                  source,
                  verifiedOrigin,
              )
            : undefined
        const copy = spenderCopyOf(approval)
        // The well-known contract copy is about a token it may only move when
        // asked, which neither a payment nor a whole collection is.
        const isTrusted =
            copy === SPENDER_COPY &&
            !!knownSpender &&
            !mismatchedSite &&
            !isFlaggedByVerify(source)
        const isNftOnly = allowances.every(allowance => !!allowance.nft)
        const types: SpendRowType[] = ['spend']
        const isUnlimited = allowances.some(
            allowance =>
                allowance.amount === undefined && !allowance.isEntireCollection,
        )
        if (isUnlimited) {
            types.push('unlimited')
        }
        if (isLongLived && approval.isTransfer) {
            types.push('long-lived-signature')
        } else if (isLongLived) {
            types.push(deadline === undefined ? 'no-expiry' : 'long-lived')
        }
        if (signature?.isLongLived) {
            types.push('long-lived-signature')
        }

        const spendMessage = (defaultMessage: I18nKey): I18nKey => {
            if (copy.message) return copy.message
            if (isNftOnly) return NFT_SPEND_MESSAGE
            return requestKind === 'transaction'
                ? TRANSACTION_SPEND_MESSAGE
                : defaultMessage
        }

        const spendRows = types.map((type): SpendApprovalWarningRow => {
            const known = isTrusted && KNOWN_SPENDER_COPY[type]
            if (known && knownSpender) {
                return {
                    type,
                    icon: known.icon,
                    message: t(known.message, { name: knownSpender.name }),
                    caption:
                        type === 'spend'
                            ? t(copy.caption, {
                                  address: spender,
                              })
                            : undefined,
                }
            }
            const { icon, message, emphasis } = ROW_COPY[type]
            return {
                type,
                icon,
                message: t(type === 'spend' ? spendMessage(message) : message),
                emphasis: emphasis ? t(emphasis) : undefined,
                caption:
                    type === 'spend'
                        ? t(copy.caption, {
                              address: spender,
                          })
                        : undefined,
            }
        })

        const rows: SpendApprovalWarningRow[] =
            knownSpender && mismatchedSite
                ? [
                      {
                          type: 'site-mismatch',
                          icon: 'warning',
                          message: t(
                              'signing.spend_approval.known_site_mismatch',
                              {
                                  name: knownSpender.name,
                                  domain: knownSpender.projectDomain,
                                  site: mismatchedSite,
                              },
                          ),
                      },
                      ...spendRows,
                  ]
                : spendRows

        const dateText = (ms: Optional<number>) =>
            ms === undefined
                ? t('signing.spend_approval.never')
                : formatDatetime(new Date(ms))

        return {
            rows,
            spenderLabelKey: copy.label,
            deadlineText: dateText(deadline),
            ...(signature && {
                signatureDeadlineText: dateText(signature.deadline),
            }),
            isTrusted,
            showsDeadline: requestKind === 'signature',
            showsUnlimitedWarning: requestKind === 'signature',
            isUnlimited,
            ...(knownSpender && { knownSpenderName: knownSpender.name }),
        }
    }, [approval, requestKind, source, verifiedOrigin, t])
}
