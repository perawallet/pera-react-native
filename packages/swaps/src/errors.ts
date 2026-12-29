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

import { i18nKey, type ChainId } from '@perawallet/wallet-core-chain-contract'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import { AppError, ErrorCategory } from '@perawallet/wallet-core-shared'

/** What the router answered or prepared spends more, or differently, than the app asked for. */
export class SwapQuoteMismatchError extends AppError {
    constructor(message: string) {
        super(message, { category: ErrorCategory.TRANSACTIONS })
        this.name = 'SwapQuoteMismatchError'
    }
}

/** Some of the order's groups were sent and a later one failed, so a second try could spend twice. */
export class SwapPartlySentError extends AppError {
    /** The transactions that were sent. */
    readonly txIds: string[]

    constructor(txIds: string[], originalError?: Error) {
        super(
            'Only part of the swap order was sent',
            {
                category: ErrorCategory.TRANSACTIONS,
                titleKey: i18nKey('swap.execution.partly_sent_title'),
                messageKey: i18nKey('swap.execution.partly_sent_body'),
            },
            originalError,
        )
        this.txIds = txIds
        this.name = 'SwapPartlySentError'
    }
}

/**
 * The order asked for its payout account to be opted in first, and that failed
 * or was declined, so nothing the order prepared was signed.
 */
export class SwapDestinationNotReadyError extends AppError {
    /** What readying the account threw; null when the user declined it. */
    readonly reason: unknown

    constructor(reason: unknown) {
        super(
            'The swap payout account could not be readied',
            { category: ErrorCategory.TRANSACTIONS },
            reason instanceof Error ? reason : undefined,
        )
        this.reason = reason
        this.name = 'SwapDestinationNotReadyError'
    }

    get isDeclined(): boolean {
        return this.reason === null
    }
}

/** The swap account's destination network couldn't be enabled, so the swap never started. */
export class SwapDestinationChainError extends AppError {
    readonly chainId: ChainId

    constructor(chainId: ChainId, originalError?: Error) {
        super(
            `Could not enable ${chainId} for the swap payout`,
            {
                category: ErrorCategory.ACCOUNTS,
                messageKey: i18nKey(
                    'swap.execution.enable_network_failed_body',
                ),
                params: { network: chainDisplayNameOf(chainId) ?? chainId },
            },
            originalError,
        )
        this.chainId = chainId
        this.name = 'SwapDestinationChainError'
    }
}
