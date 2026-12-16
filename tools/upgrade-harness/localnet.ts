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

import { AlgorandClient, microAlgo } from '@algorandfoundation/algokit-utils'
import algosdk from 'algosdk'

export { assertLocalNetReachable } from '../../conformance/src/harness/localnet.js'

const FUNDING_CHUNK = 16

/** Tops up each address from the LocalNet dispenser, only when it holds less than `microAlgos`. */
export const fundSignableAddresses = async (
    addresses: readonly string[],
    microAlgos: bigint,
): Promise<void> => {
    const algorand = AlgorandClient.defaultLocalNet()
    const dispenser = await algorand.account.localNetDispenser()
    const wanted = [...new Set(addresses)]
    for (let start = 0; start < wanted.length; start += FUNDING_CHUNK) {
        const group = wanted.slice(start, start + FUNDING_CHUNK)
        for (const address of group) {
            if (!algosdk.isValidAddress(address)) continue
            const info = await algorand.account.getInformation(address)
            const balance = BigInt(info.balance.microAlgos)
            if (balance >= microAlgos) continue
            await algorand.send.payment({
                sender: dispenser.addr,
                receiver: address,
                amount: microAlgo(microAlgos - balance),
            })
        }
    }
}
