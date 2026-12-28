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

import type { HdPathPosition, HdPathTemplate } from './models/hd-path'
import type { ChainId, ChainScope } from './models/identity'

/**
 * A chain's selected network changed between capturing a scope and using it.
 * Thrown so the caller aborts instead of acting on the wrong network.
 */
// oxlint-disable-next-line pera/typed-domain-errors -- wallet-core-shared depends on chain-contract, so AppError is out of reach here
export class ScopeChangedError extends Error {
    readonly expected: ChainScope
    readonly actual: ChainScope

    constructor(expected: ChainScope, actual: ChainScope) {
        // Plain interpolation, not toScopeKey: building this error must never throw.
        super(
            `Scope changed: expected ${expected.chainId}/${expected.networkId} but the active scope is ${actual.chainId}/${actual.networkId}`,
        )
        this.name = 'ScopeChangedError'
        this.expected = expected
        this.actual = actual
    }
}

// oxlint-disable-next-line pera/typed-domain-errors -- wallet-core-shared depends on chain-contract, so AppError is out of reach here
export class InvalidScopeKeyError extends Error {
    readonly key: string

    constructor(key: string) {
        super(`Invalid chain scope key: "${key}"`)
        this.name = 'InvalidScopeKeyError'
        this.key = key
    }
}

// oxlint-disable-next-line pera/typed-domain-errors -- wallet-core-shared depends on chain-contract, so AppError is out of reach here
export class ChainAdapterNotRegisteredError extends Error {
    readonly feature: string
    readonly chainId: ChainId

    constructor(feature: string, chainId: ChainId) {
        super(`No ${feature} adapter is registered for chain "${chainId}"`)
        this.name = 'ChainAdapterNotRegisteredError'
        this.feature = feature
        this.chainId = chainId
    }
}

// oxlint-disable-next-line pera/typed-domain-errors -- wallet-core-shared depends on chain-contract, so AppError is out of reach here
export class DuplicateChainAdapterError extends Error {
    readonly feature: string
    readonly chainId: ChainId

    constructor(feature: string, chainId: ChainId) {
        super(
            `A different ${feature} adapter is already registered for chain "${chainId}"`,
        )
        this.name = 'DuplicateChainAdapterError'
        this.feature = feature
        this.chainId = chainId
    }
}

// oxlint-disable-next-line pera/typed-domain-errors -- wallet-core-shared depends on chain-contract, so AppError is out of reach here
export class HdPathPositionError extends Error {
    readonly position: HdPathPosition

    constructor(position: HdPathPosition) {
        super(
            `No HD path holds account ${position.account}, key index ${position.keyIndex}`,
        )
        this.name = 'HdPathPositionError'
        this.position = position
    }
}

// oxlint-disable-next-line pera/typed-domain-errors -- wallet-core-shared depends on chain-contract, so AppError is out of reach here
export class HdPathUnsupportedError extends Error {
    readonly chainId: ChainId
    readonly hdPath: HdPathTemplate

    constructor(chainId: ChainId, hdPath: HdPathTemplate) {
        super(
            `Chain "${chainId}" does not derive on HD path m/${hdPath.purpose}'/${hdPath.coinType}'`,
        )
        this.name = 'HdPathUnsupportedError'
        this.chainId = chainId
        this.hdPath = hdPath
    }
}
