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

import type { PeraAsset } from '@perawallet/wallet-core-assets'
import { ETHEREUM_CHAIN_ID, evmChainOf } from './chains/table'
import './family'

export {
    createEthereumAccountStateOps,
    InvalidPrivateKeyError,
    parseEthereumPrivateKey,
    revealEthereumPrivateKey,
    type EthereumAccountStateOps,
} from './accounts'
export { createEthereumAssetsAdapter } from './assets'
export {
    createEvmClient,
    EVM_NFT_STANDARD_LABELS,
    EvmError,
    EvmErrorCode,
    evmHttpTransport,
    InvalidCaip19Error,
    isEvmError,
    parseEvmNftAssetId,
    toEvmError,
    toEvmNftAssetId,
    UnconfiguredEvmRpcError,
    UnknownEvmNetworkError,
    type EvmErrorParams,
    type EvmNftStandard,
} from './blockchain'
export {
    ETHEREUM_CHAIN_ID,
    EVM_CHAINS,
    evmChainOf,
    evmChainOfEip155Id,
} from './chains/table'
export {
    useEvmContractAbiQuery,
    type UseEvmContractAbiQueryParams,
    type UseEvmContractAbiQueryResult,
} from './contracts/hooks/useEvmContractAbiQuery'
export {
    useEvmContractMetadataQuery,
    type UseEvmContractMetadataQueryParams,
    type UseEvmContractMetadataQueryResult,
} from './contracts/hooks/useEvmContractMetadataQuery'
export type {
    EvmAbiArgument,
    EvmAbiValue,
    EvmContractAbiAnswer,
    EvmContractMetadata,
    EvmVerifiedAbi,
    EvmVerifiedCall,
} from './contracts/types'
export { decodeEvmVerifiedCall } from './contracts/verified-calls'
export {
    useEvmTransactionSimulationQuery,
    type UseEvmTransactionSimulationQueryParams,
    type UseEvmTransactionSimulationQueryResult,
} from './simulation/hooks/useEvmTransactionSimulationQuery'
export { simulationRequestOf } from './simulation/request'
export { knownEvmContractLabelOf } from './signing/known-contract-label'
export { decodeKnownEvmContractCall } from './signing/known-contract-calls'
export { hasEvmApprovalsService } from './approvals/service'
export { spentFirst } from './history/spent-first'
export type {
    EvmApprovalChange,
    EvmAssetChange,
    EvmSimulationRequest,
    EvmTransactionSimulation,
} from './simulation/types'
export type { EvmChain, EvmChainRow, EvmFeeStrategy } from './chains/types'
export { createEvmChainModule, ethereumModule, evmChainModules } from './module'
export { spendApprovalOfCall, toAllowanceAmount } from './signing/allowance'
export {
    contractActionTitleKeyOf,
    hidesUnknownContractNotice,
} from './signing/contract-actions'
export type {
    EvmActionAsset,
    EvmContractAction,
    EvmContractLabel,
    EvmLiquidityPosition,
    EvmSwapFee,
    EvmSwapLeg,
} from './signing/contract-action-types'
export type { EvmNftItem, EvmStandardCall } from './signing/standard-call-types'
export { readEvmRecordNft, type EvmRecordNft } from './history/record-nft'
export { readEvmRecordGas, type EvmRecordGas } from './history/record-gas'
export { isEvmApprovalCall } from './signing/standard-calls'
export {
    readEthereumNative,
    toEthereumNative,
    type EthereumMinedView,
    type EthereumTransactionView,
} from './signing/transaction-view'
export {
    ethereumBatchBalanceChangeOf,
    ethereumBatchMaxFeeOf,
    netEvmBalanceMoves,
    type EvmBalanceAsset,
    type EvmBalanceMove,
    type EvmBatchBalanceChange,
    type EvmBatchBalanceChangeOptions,
} from './signing/batch-review'

/** Ethereum's native coin, for the Ethereum UI module. */
export const ETHEREUM_NATIVE_ASSET: PeraAsset =
    evmChainOf(ETHEREUM_CHAIN_ID).nativeAsset
