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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import { chainIdOfMultisigSignRequest } from './chainIdOfJointAccount'
import { getLocalUnsignedSigners } from './getLocalUnsignedSigners'
import { splitLocalUnsignedSigners } from './splitLocalUnsignedSigners'

export type LocalCosigners = {
    chainId: ChainId
    /** Unsigned participants this device holds a local key for. */
    localKey: WalletAccount[]
    /** An unsigned participant this device holds only on a hardware wallet. */
    hasHardware: boolean
}

export const localCosignersOf = (
    signRequest: MultisigSignRequest,
    accounts: WalletAccount[],
    fallbackChainId: ChainId,
): LocalCosigners => {
    const chainId =
        chainIdOfMultisigSignRequest(signRequest, accounts) ?? fallbackChainId
    const { localKey, hardware } = splitLocalUnsignedSigners(
        getLocalUnsignedSigners(signRequest, accounts, chainId),
        chainId,
    )
    return { chainId, localKey, hasHardware: hardware.size > 0 }
}
