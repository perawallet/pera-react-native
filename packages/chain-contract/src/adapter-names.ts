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

/**
 * Every feature registry a chain can hold an adapter in. A closed list, so a
 * new registry can't appear without the chain fixture failing to compile.
 */
export const CHAIN_ADAPTER_NAMES = [
    'addressCodec',
    'keyDerivation',
    'transactionPlanner',
    'transactionReviewer',
    'accounts',
    'account-presentation',
    'assets',
    'backup',
    'card',
    'custom node',
    'node endpoint',
    'dapp-request',
    'deeplink',
    'device',
    'ledger app driver',
    'migration',
    'multisig',
    'name service',
    'ramp',
    'nodeErrors',
    'broadcaster',
    'local-key signer',
    'message signer',
    'planner',
    'reviewer',
    'swap',
    'send flow',
    'transaction history',
    'transfer',
] as const

export type ChainAdapterName = (typeof CHAIN_ADAPTER_NAMES)[number]
