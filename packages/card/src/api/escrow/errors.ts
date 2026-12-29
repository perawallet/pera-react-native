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

import type { NetworkId } from '@perawallet/wallet-core-chain-contract'
import {
    AppError,
    ErrorCategory,
    ErrorSeverity,
} from '@perawallet/wallet-core-shared'

/** The on-chain ids the escrow card flows need are missing from the build. */
export class CardEscrowNotConfiguredError extends AppError {
    constructor() {
        super('Pera Card chain config is incomplete (contract or asset ids)', {
            category: ErrorCategory.BLOCKCHAIN,
            recoverable: false,
        })
        this.name = 'CardEscrowNotConfiguredError'
    }
}

/** The recorded card belongs to another network than the one selected. */
export class CardEscrowOtherNetworkError extends AppError {
    constructor() {
        super('The card was not set up on this network', {
            category: ErrorCategory.BLOCKCHAIN,
            recoverable: false,
        })
        this.name = 'CardEscrowOtherNetworkError'
    }
}

/**
 * The card address the backend named is not, on chain, a card the funding
 * account owns, so nothing may be stored for it or sent to it.
 */
export class CardOwnerMismatchError extends AppError {
    constructor() {
        super('Card address is not owned on chain by the funding account', {
            severity: ErrorSeverity.HIGH,
            category: ErrorCategory.BLOCKCHAIN,
            recoverable: false,
        })
        this.name = 'CardOwnerMismatchError'
    }
}

/** The card's on-chain owner could not be read yet; retrying may succeed. */
export class CardOwnerUnconfirmedError extends AppError {
    constructor() {
        super('Card owner is not yet visible on chain', {
            category: ErrorCategory.BLOCKCHAIN,
            recoverable: true,
        })
        this.name = 'CardOwnerUnconfirmedError'
    }
}

/** The bundled AutoDraw template does not match the build-time pin. */
export class AutoDrawTealUnverifiedError extends AppError {
    constructor() {
        super('AutoDraw TEAL template does not match the pinned hash', {
            severity: ErrorSeverity.HIGH,
            category: ErrorCategory.BLOCKCHAIN,
            recoverable: false,
        })
        this.name = 'AutoDrawTealUnverifiedError'
    }
}

/** The compiled AutoDraw program doesn't match the network's pinned hash. */
export class AutoDrawProgramUnverifiedError extends AppError {
    constructor(networkId: NetworkId) {
        super(
            `AutoDraw program for ${networkId} does not match the pinned hash`,
            {
                severity: ErrorSeverity.HIGH,
                category: ErrorCategory.BLOCKCHAIN,
                recoverable: false,
                params: { network: networkId },
            },
        )
        this.name = 'AutoDrawProgramUnverifiedError'
    }
}
