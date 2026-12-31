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
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import {
    buildAccount,
    chainAccountOf,
    findAddressHolder,
    findHardwareHolder,
    hardwareJoinCandidates,
    withEnablement,
} from '../credentials'
import { DuplicateAccountError, InvalidChainAddressError } from '../errors'
import type {
    ChainEnabledBy,
    HardwareWalletDetails,
    WalletAccount,
} from '../models'
import { boundToDevice } from '../store/accountListRules'
import { isSameAddress } from '../utils'
import type { AccountUseCaseDeps } from './types'

export const addHardwareChainAccount = (
    deps: Pick<AccountUseCaseDeps, 'store' | 'scopeOn'>,
    details: HardwareWalletDetails,
    chainId: ChainId,
    address: string,
    name?: string,
    enabledBy: ChainEnabledBy = 'created',
    joinId?: string,
): WalletAccount => {
    const scope = deps.scopeOn(chainId)
    const codec = addressCodecs.get(chainId)
    if (!codec.isValid(address, scope.networkId)) {
        throw new InvalidChainAddressError(chainId)
    }
    const normalized = codec.normalize(address)
    const { accounts } = deps.store()
    const current = findHardwareHolder(
        accounts.filter(account => {
            const held = chainAccountOf(account, chainId)
            return (
                held !== undefined &&
                isSameAddress(chainId, held.address, normalized)
            )
        }),
        details,
    )
    if (current) return current
    const addressHolder = findAddressHolder(accounts, scope, normalized)
    if (addressHolder) {
        throw new DuplicateAccountError(normalized, addressHolder)
    }
    const holder =
        joinId === undefined
            ? undefined
            : hardwareJoinCandidates(accounts, details, [chainId]).find(
                  account => account.id === joinId,
              )
    const entry = withEnablement({ address: normalized }, enabledBy)
    if (!holder) {
        const { accountIndex, ...device } = details
        const account = buildAccount({
            name,
            custody: { kind: 'hardware', device, accountIndex },
            chainId,
            chains: { [chainId]: entry },
        })
        return deps.store().addAccount(account)
    }
    const updated = {
        ...boundToDevice(holder, details),
        chains: { ...holder.chains, [chainId]: entry },
    }
    deps.store().setAccounts(
        accounts.map(a => (a.id === holder.id ? updated : a)),
    )
    return updated
}
