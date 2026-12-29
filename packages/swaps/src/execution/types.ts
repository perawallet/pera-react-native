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

import type { Decimal } from 'decimal.js'
import type {
    ChainId,
    ChainScope,
    I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { TransactionSignRequest } from '@perawallet/wallet-core-signing'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { SwapPartlySentError } from '../errors'
import type {
    SwapHandoffRecord,
    SwapOrder,
    SwapOrderReport,
    SwapQuote,
} from '../models'

/** The in-flight phases an execution reports through `onProgress`. */
export type SwapExecutionProgress =
    | 'preparing'
    | 'signing'
    | 'submitting'
    | 'updating-status'

/** Which of the wallet's own transactions a failure concerns. */
export type SwapTransactionStep = 'approval' | 'swap'

/**
 * Why an execution failed. Carries data, not copy: the display layer owns
 * the wording, so a raw `error` is kept only where it classifies itself
 * (backend 4xx, offline, unknown-outcome submission).
 */
export type SwapExecutionFailure =
    | { phase: 'prepare'; reason: 'asset-frozen'; assetId: string }
    | {
          phase: 'prepare'
          reason: 'insufficient-native-balance'
          /** The chain whose native asset is short. */
          chainId: ChainId
          /** Shortfall in base units of the native asset. */
          shortfall: Decimal
          step?: SwapTransactionStep
      }
    | {
          phase: 'prepare'
          reason: 'prepare-failed'
          error: unknown
          step?: SwapTransactionStep
      }
    | { phase: 'prepare'; reason: 'no-signable-steps' }
    // A step this client can't run, or one on another chain: refused whole.
    | { phase: 'prepare'; reason: 'unsupported-steps' }
    | { phase: 'prepare'; reason: 'quote-mismatch' }
    // A simulation showed the order taking more from the account than the swap.
    | {
          phase: 'prepare'
          reason: 'simulation-refused'
          /** The order's approval already landed, so it alone was signed. */
          isApprovalSent: boolean
          /** `'swap'` only after the approval, so the title reads as a failed swap. */
          step?: SwapTransactionStep
      }
    // A simulation showed the account receiving less than the quoted minimum.
    | {
          phase: 'prepare'
          reason: 'below-minimum'
          /** `'swap'` only after the approval, so the title reads as a failed swap. */
          step?: SwapTransactionStep
      }
    | { phase: 'signing'; reason: 'quantum-blocked'; translationKey: I18nKey }
    /** Nothing was signed: this device did not prove the proposer's key. */
    | { phase: 'signing'; reason: 'device-proof-failed'; error: unknown }
    | { phase: 'signing'; reason: 'signing-failed'; step?: SwapTransactionStep }
    | {
          phase: 'submission'
          reason: 'submission-failed'
          error: unknown
          step?: SwapTransactionStep
      }
    // Funds left with an earlier group; the order must not be tried again as is.
    | {
          phase: 'submission'
          reason: 'partly-sent'
          error: SwapPartlySentError
      }
    // Mined and reverted: a final failure, unlike a submit that got no answer.
    | {
          phase: 'submission'
          reason: 'reverted'
          error: unknown
          step?: SwapTransactionStep
      }

export type ExecuteSwapResult =
    | {
          kind: 'success'
          orderId: string
          txIds: string[]
          /** The provider pays out after the broadcast, as on a deposit. */
          isPaidOutLater?: boolean
          /** Broadcast, but its receipt was not read in time. */
          isUnconfirmed?: boolean
      }
    // Abandoned through `isCancelled` before anything was signed.
    | { kind: 'cancelled' }
    // The user declined the signing request (on screen or on a Ledger).
    | { kind: 'user-rejected' }
    // Shared-account swap proposed; the cosign resolver submits it later.
    | { kind: 'pending-cosign' }
    // The quote outlived its client TTL — the swap was never executed; the
    // caller re-quotes. If this run had landed an approval, it sets
    // `approvalTxId` when the swap is still unsigned, so a fresh quote can run
    // on it, and `isApprovalSent` once it is signed, when the user has to
    // confirm again.
    | { kind: 'stale-quote'; approvalTxId?: string; isApprovalSent?: boolean }
    // An earlier attempt for this sender is still open — no swap was signed or
    // broadcast.
    | { kind: 'verifying-previous' }
    | { kind: 'failed'; failure: SwapExecutionFailure }

export type ExecuteSwapParams = {
    quote: SwapQuote
    /** The selected account; the frozen and balance preflights need one. */
    account: Nullable<WalletAccount>
    /**
     * The resolved effective signer, not the account itself: a delegated
     * account signs with its authority's key and scheme.
     */
    signer: Nullable<WalletAccount>
    /** Localized source metadata shown on the signing request. */
    signingSource: { name: string; description: string }
    onProgress: (progress: SwapExecutionProgress) => void
    /**
     * Polled at the cancellable checkpoints, all before signing starts. The
     * last check must run synchronously before `onProgress('signing')`; once
     * it passes, the caller may already have closed.
     */
    isCancelled: () => boolean
    /**
     * The approval an earlier run of this confirmation landed. The run must not
     * send another: an order that needs one comes back as `stale-quote`.
     */
    approvalTxId?: string
}

export type ReportSwapOrderFn = (params: {
    orderId: string
    report: SwapOrderReport
}) => Promise<unknown>

/** The chain-neutral collaborators an execution needs from the app. */
export type SwapExecutionContext = {
    scope: ChainScope
    deviceId: Nullable<string>
    addSignRequest: (request: TransactionSignRequest) => void
    /** The order comes back with no opt-in step left: each ran already, or became an unsupported step. */
    createOrder: (quoteId: string) => Promise<SwapOrder>
    reportOrder: ReportSwapOrderFn
    registerHandoff: (record: SwapHandoffRecord) => void
    /** Called before the first broadcast: past it, a killed app or a submit with no node verdict can't say whether funds left. */
    onOrderSubmitting: (
        orderId: string,
        options?: { isPaidOutLater?: boolean },
    ) => void
    /** Called when a node refused the first group: nothing was broadcast, so no funds left. */
    onOrderRejected: (orderId: string) => void
}
