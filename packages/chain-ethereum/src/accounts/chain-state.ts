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

import { Decimal } from 'decimal.js'
import type { AccountsChainAdapter } from '@perawallet/wallet-core-accounts'

// Ethereum has no delegated authority, so an account known only by one reads
// as never synced; the next sync's snapshot carries the real nonce.
export const toEthereumChainState: AccountsChainAdapter['toChainState'] =
    () => ({ family: 'evm', nonce: { latest: 0, pending: 0 } })

// No reserve, and ERC-20 balances live in holdings rather than the chain state.
export const summarizeEthereumChainState: AccountsChainAdapter['summarizeChainState'] =
    () => ({ reserveBalance: new Decimal(0), heldTokenCount: 0 })

export const hasUnreadEthereumHoldings: NonNullable<
    AccountsChainAdapter['hasUnreadHoldings']
> = chainState =>
    chainState.family === 'evm' && chainState.tokenList === undefined
