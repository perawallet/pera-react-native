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

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { Decimal } from 'decimal.js'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import {
    baseUnitsToDisplayUnits,
    formatNumber,
    truncateAlgorandAddress,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    resolveSignerCredential,
    type SignRequest,
} from '@perawallet/wallet-core-signing'
import type { WatchRequestSummary } from './protocol'
import type { WatchApprovalResult } from './slot'

export type WatchAssetInfo = {
    name: string
    unitName: string
    /** Base units per display unit, as a power of ten. */
    decimals: number
}

/** What every listed request shows, whatever else is known about it. */
export type WatchRequestRow = Pick<
    WatchRequestSummary,
    'id' | 'source' | 'createdAt' | 'title'
>

export const multisigRequestRow = (
    signRequest: MultisigSignRequest,
    strings: Record<string, string>,
): WatchRequestRow => ({
    id: `multisig:${signRequest.id}`,
    source: 'multisig',
    createdAt: signRequest.createdAt.getTime(),
    title: strings.sharedAccountRequest ?? '',
})

export const dappRequestRow = (
    request: SignRequest,
    firstSeenAt: number,
    strings: Record<string, string>,
): WatchRequestRow => ({
    id: `dapp:${request.id}`,
    source: 'dapp',
    createdAt: firstSeenAt,
    title: strings.dappRequest ?? '',
})

/** Title and time only, with nothing to approve: the watch reads it as "Review on iPhone". */
export const bareWatchRequestSummary = ({
    id,
    source,
    createdAt,
    title,
}: WatchRequestRow): WatchRequestSummary => ({
    id,
    source,
    createdAt,
    title,
    accountName: null,
    dappName: null,
    sharedAccountAddress: null,
    amount: null,
    approval: null,
})

export type WatchRequestSummaryInput = WatchRequestRow & {
    accountName: Nullable<string>
    dappName: Nullable<string>
    sharedAccountAddress: Nullable<string>
    /** Null when no chain slot reads the request, or it isn't a transaction request. */
    approval: Nullable<WatchApprovalResult>
    isSignerApprovable: boolean
    /** The transfer's asset; null when its record isn't on the phone. */
    asset: Nullable<WatchAssetInfo>
    /** The chain's native asset, which pays the fee. */
    nativeAsset: WatchAssetInfo
    /** The local account name for an address, or null. */
    names: (address: string) => Nullable<string>
    locale: string
    isPrivacyMode: boolean
}

// The watch keeps it and hands it back on approve; the phone recomputes it
// from freshly read request data and signs only on a match.
export const requestDigest = (
    requestId: string,
    fingerprints: readonly string[],
): string =>
    bytesToHex(sha256(utf8ToBytes([requestId, ...fingerprints].join('\n'))))

/** False for anything but a local ed25519 key, the one signer a wrist approval may reach. */
export const isWatchApprovableSigner = (
    account: WalletAccount,
    chainId: ChainId,
): boolean => {
    try {
        const { custody, scheme } = resolveSignerCredential(account, chainId)
        return custody === 'local' && scheme === 'ed25519'
    } catch {
        return false
    }
}

const formatAmount = (
    baseUnits: Decimal,
    asset: WatchAssetInfo,
    locale: string,
): string => {
    const { sign, integer, fraction } = formatNumber(
        baseUnitsToDisplayUnits(baseUnits, asset.decimals),
        asset.decimals,
        locale,
        0,
    )
    // A whole amount leaves the separator alone in `fraction`.
    const number = `${sign}${integer}${fraction.length > 1 ? fraction : ''}`
    return `${number} ${asset.unitName || asset.name}`
}

export const toWatchRequestSummary = (
    input: WatchRequestSummaryInput,
): WatchRequestSummary => {
    const { id, source, createdAt, title, locale } = input
    if (input.isPrivacyMode) return bareWatchRequestSummary(input)

    const transfer = input.approval?.isApprovable
        ? input.approval.transfer
        : null
    const amount =
        transfer && input.asset
            ? formatAmount(transfer.amount, input.asset, locale)
            : null

    return {
        id,
        source,
        createdAt,
        title,
        accountName: input.accountName,
        dappName: input.dappName,
        sharedAccountAddress: input.sharedAccountAddress,
        amount,
        approval:
            transfer && amount !== null && input.isSignerApprovable
                ? {
                      // The fingerprint covers what is signed, so the signer
                      // is bound beside it.
                      digest: requestDigest(id, [
                          transfer.fingerprint,
                          transfer.signer,
                      ]),
                      fromName:
                          input.names(transfer.sender) ??
                          truncateAlgorandAddress(transfer.sender),
                      fromAddress: truncateAlgorandAddress(transfer.sender),
                      toName: input.names(transfer.receiver),
                      toAddress: truncateAlgorandAddress(transfer.receiver),
                      fee: formatAmount(
                          transfer.fee,
                          input.nativeAsset,
                          locale,
                      ),
                  }
                : null,
    }
}
