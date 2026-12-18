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

import { isAddress } from 'viem'
import type { Hex } from 'viem'
import {
    isEvmChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { eip155ChainIdOfNetwork } from '../blockchain/utils/caip19'
import { evmChainOf } from '../chains/table'
import { decodeEvmVerifiedCall } from '../contracts/verified-calls'
import type { EvmVerifiedCall } from '../contracts/types'
import { findKnownEvmContract } from './known-contracts'
import {
    UNIVERSAL_ROUTER_EXECUTE_ABI,
    UNIVERSAL_ROUTER_MAX_TRAILING_BYTES,
} from './universal-router'

/**
 * A call to a registry contract with a bundled ABI, named without a lookup,
 * or undefined unless it decodes exactly. Never throws.
 */
export const decodeKnownEvmContractCall = (
    scope: ChainScope,
    address: string,
    data: Hex,
): Optional<EvmVerifiedCall> => {
    try {
        if (!isEvmChainId(scope.chainId) || !isAddress(address)) {
            return undefined
        }
        const eip155ChainId = eip155ChainIdOfNetwork(
            evmChainOf(scope.chainId),
            scope.networkId,
        )
        if (eip155ChainId === undefined) return undefined
        const contract = findKnownEvmContract(eip155ChainId, address)
        if (contract?.kind !== 'uniswap-universal-router') return undefined
        return decodeEvmVerifiedCall(
            data,
            { status: 'verified', abi: [...UNIVERSAL_ROUTER_EXECUTE_ABI] },
            UNIVERSAL_ROUTER_MAX_TRAILING_BYTES,
        )
    } catch {
        return undefined
    }
}
