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

import {
    chainAccountOf,
    findAccountByAddressOn,
    getAccountDisplayName,
    isSameAddress,
    resolveSignerForAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { getAssetsByIds } from '@perawallet/wallet-core-assets'
import type {
    ChainId,
    ChainScope,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    getChainDescriptor,
    getSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import type { Contact } from '@perawallet/wallet-core-contacts'
import {
    ACTIONABLE_SIGN_REQUEST_STATUSES,
    multisigAdapterFor,
    type MultisigSignRequest,
} from '@perawallet/wallet-core-multisig'
import {
    decodeFromBase64,
    truncateMiddle,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    chainIdOfSignRequest,
    isTransactionRequest,
    isUnsignedTransactionRequest,
    reviewGroupOf,
    type SignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import { chainUiFor } from '@modules/chain-ui'
import { localCosignersOf, validateCosignRequest } from '@modules/multisig'
import type { WatchRequestSummary } from './protocol'
import {
    dappRequestRow,
    isWatchApprovableSigner,
    multisigRequestRow,
    toWatchRequestSummary,
    type WatchAssetInfo,
} from './requests'
import { isRecipientClear, isSiteClear } from './requestSafety'
import {
    NATIVE_ASSET_ID,
    type WatchApprovalResult,
    type WatchTransfer,
} from './slot'

/**
 * Both the watch state and the approve handler build summaries from this, so
 * the digest the watch holds and the one the phone checks come from one place.
 */
export type SummaryContext = {
    accounts: WalletAccount[]
    contacts: Contact[]
    fallbackMultisigChainId: ChainId
    /** Reads `sharedAccountRequest` and `dappRequest` for the titles. */
    strings: Record<string, string>
    locale: string
    isPrivacyMode: boolean
}

const namesOn =
    (accounts: WalletAccount[], chainId: ChainId) =>
    (address: string): Nullable<string> => {
        const account = findAccountByAddressOn(accounts, chainId, address)
        return account ? getAccountDisplayName(account, chainId) : null
    }

const nativeAssetOf = (chainId: ChainId): WatchAssetInfo => {
    const { name, symbol, decimals } = getChainDescriptor(chainId).nativeAsset
    return { name, unitName: symbol, decimals }
}

const approvalOf = (
    transactions: readonly UnsignedTransaction[],
    chainId: ChainId,
): Nullable<WatchApprovalResult> =>
    chainUiFor(getChainDescriptor(chainId).family).watch?.approvalOf(
        transactions,
    ) ?? null

const transferAssetOf = async (
    approval: Nullable<WatchApprovalResult>,
    scope: ChainScope,
): Promise<Nullable<WatchAssetInfo>> => {
    if (!approval?.isApprovable) return null
    const { assetId } = approval.transfer
    if (assetId === NATIVE_ASSET_ID) return nativeAssetOf(scope.chainId)
    const assets = await getAssetsByIds({ assetIds: [assetId], scope })
    const asset = assets.find(candidate => candidate.assetId === assetId)
    return asset
        ? {
              name: asset.name ?? assetId,
              unitName: asset.unitName ?? '',
              decimals: asset.decimals,
          }
        : null
}

// Null when the request has no list or a payload isn't its chain's; the watch
// then lists the request with nothing to approve.
const cosignTransactionsOf = (
    signRequest: MultisigSignRequest,
    scope: ChainScope,
): Nullable<UnsignedTransaction[]> => {
    const rawTransactions = signRequest.transactionLists[0]?.rawTransactions
    if (!rawTransactions) return null
    const { version, threshold, participantAddresses } =
        signRequest.multisigAccount
    const multisig = { version, threshold, addresses: participantAddresses }
    try {
        const adapter = multisigAdapterFor(scope)
        return rawTransactions.map(base64 =>
            adapter.decodeTransaction(
                decodeFromBase64(base64),
                scope,
                multisig,
            ),
        )
    } catch {
        return null
    }
}

// The cosign builder refuses a request that fails this, so the watch mustn't
// offer it: a cosignature on a payment from a participant's own account would
// authorize that payment outright.
const isCosignable = (
    signRequest: MultisigSignRequest,
    accounts: WalletAccount[],
    scope: ChainScope,
): boolean => {
    try {
        validateCosignRequest(signRequest, accounts, scope)
        return true
    } catch {
        return false
    }
}

/** Null when the request isn't actionable or no local participant still has to sign. */
export const summarizeMultisigRequest = async (
    ctx: SummaryContext,
    signRequest: MultisigSignRequest,
): Promise<Nullable<WatchRequestSummary>> => {
    if (!ACTIONABLE_SIGN_REQUEST_STATUSES.has(signRequest.status)) return null
    const { chainId, localKey, hasHardware } = localCosignersOf(
        signRequest,
        ctx.accounts,
        ctx.fallbackMultisigChainId,
    )
    if (localKey.length === 0 && !hasHardware) return null

    const scope = getSelectedScope(chainId)
    const transactions = cosignTransactionsOf(signRequest, scope)
    const approval =
        transactions && isCosignable(signRequest, ctx.accounts, scope)
            ? approvalOf(transactions, chainId)
            : null
    const names = namesOn(ctx.accounts, chainId)
    const { address } = signRequest.multisigAccount
    // A participant's signature on a transaction its multisig doesn't sign
    // would be a whole signature on its own.
    const isSignedByMultisig =
        approval?.isApprovable === true && approval.transfer.isMultisig
    // A Ledger participant signs on the device in hand, so the phone keeps
    // the whole request rather than half of it going to the watch.
    const isSignerApprovable =
        isSignedByMultisig &&
        localKey.length > 0 &&
        !hasHardware &&
        localKey.every(account => isWatchApprovableSigner(account, chainId))

    return toWatchRequestSummary({
        ...multisigRequestRow(signRequest, ctx.strings),
        accountName: names(address) ?? truncateMiddle(address),
        dappName: null,
        sharedAccountAddress: address,
        approval,
        isSignerApprovable:
            isSignerApprovable &&
            (await isRecipientClear(approval.transfer.receiver, ctx, scope)),
        asset: await transferAssetOf(approval, scope),
        nativeAsset: nativeAssetOf(chainId),
        names,
        locale: ctx.locale,
        isPrivacyMode: ctx.isPrivacyMode,
    })
}

const isDappSignerApprovable = (
    transfer: WatchTransfer,
    signerOverrides: Optional<ReadonlyMap<number, string>>,
    accounts: WalletAccount[],
    chainId: ChainId,
): boolean => {
    // A request that names its own signer (a dApp's `authAddr` or `signers`),
    // or one a multisig signs, stays on the phone, where the review shows who
    // signs.
    if (signerOverrides !== undefined && signerOverrides.size > 0) return false
    if (transfer.isMultisig) return false
    const sender = findAccountByAddressOn(accounts, chainId, transfer.sender)
    if (!sender) return false
    // Follows a rekey, so an account rekeyed to a Ledger is refused here.
    const resolution = resolveSignerForAccount(sender, accounts, chainId)
    if (resolution.kind !== 'ok') return false
    // The payload's signer must be the key the wallet would pick for the sender.
    const signerAddress = chainAccountOf(resolution.signer, chainId)?.address
    return (
        signerAddress !== undefined &&
        isSameAddress(chainId, signerAddress, transfer.signer) &&
        isWatchApprovableSigner(resolution.signer, chainId)
    )
}

type DappTransfer = {
    approval: Nullable<WatchApprovalResult>
    isSignerApprovable: boolean
    asset: Nullable<WatchAssetInfo>
    senderName: Nullable<string>
}

const dappTransferOf = async (
    request: UnsignedTransactionSignRequest,
    ctx: SummaryContext,
    chainId: ChainId,
    names: (address: string) => Nullable<string>,
): Promise<DappTransfer> => {
    const { transactions, signerOverrides } = reviewGroupOf(request)
    const approval = approvalOf(transactions, chainId)
    if (!approval?.isApprovable) {
        return {
            approval,
            isSignerApprovable: false,
            asset: null,
            senderName: null,
        }
    }
    const { transfer } = approval
    const { scope } = request.txs[0]
    return {
        approval,
        isSignerApprovable:
            isDappSignerApprovable(
                transfer,
                signerOverrides,
                ctx.accounts,
                chainId,
            ) &&
            (await isSiteClear(request)) &&
            (await isRecipientClear(transfer.receiver, ctx, scope)),
        asset: await transferAssetOf(approval, scope),
        senderName: names(transfer.sender),
    }
}

export const summarizeDappRequest = async (
    ctx: SummaryContext,
    request: SignRequest,
    firstSeenAt: number,
): Promise<WatchRequestSummary> => {
    const chainId = chainIdOfSignRequest(request)
    const names = namesOn(ctx.accounts, chainId)
    const transfer =
        isTransactionRequest(request) && isUnsignedTransactionRequest(request)
            ? await dappTransferOf(request, ctx, chainId, names)
            : null

    return toWatchRequestSummary({
        ...dappRequestRow(request, firstSeenAt, ctx.strings),
        accountName: transfer?.senderName ?? null,
        dappName: request.sourceMetadata?.name ?? null,
        sharedAccountAddress: null,
        approval: transfer?.approval ?? null,
        isSignerApprovable: transfer?.isSignerApprovable ?? false,
        asset: transfer?.asset ?? null,
        nativeAsset: nativeAssetOf(chainId),
        names,
        locale: ctx.locale,
        isPrivacyMode: ctx.isPrivacyMode,
    })
}
