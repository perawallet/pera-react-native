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
    buildAccount,
    withMultisigParameters,
    type HardwareWalletAccount,
    type MultiSigAccount,
    type WatchAccount,
} from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { multisigChainAdapters } from '@perawallet/wallet-core-multisig'
import type { Maybe } from '@perawallet/wallet-core-shared'
import type {
    HardwareAddressPayload,
    MultisigAddressPayload,
    WatchAddressPayload,
} from '../models'

export const assertValidAddress = (chainId: ChainId, address: string): void => {
    if (!addressCodecs.get(chainId).isValid(address)) {
        throw new Error(`Invalid ${chainId} address: ${address}`)
    }
}

export const nameField = (
    customName: Maybe<string>,
): { name: string } | Record<string, never> =>
    customName ? { name: customName } : {}

export const buildHardwareAccount = (
    chainId: ChainId,
    payload: HardwareAddressPayload,
): HardwareWalletAccount => {
    assertValidAddress(chainId, payload.address)
    return buildAccount({
        custody: {
            kind: 'hardware',
            device: {
                manufacturer: payload.manufacturer,
                deviceId: payload.deviceId,
                deviceName: payload.deviceName,
                transportType: payload.transportType,
            },
            accountIndex: payload.accountIndex,
        },
        chainId,
        chains: { [chainId]: { address: payload.address } },
        ...nameField(payload.customName),
    })
}

export const buildWatchAccount = (
    chainId: ChainId,
    payload: WatchAddressPayload,
): WatchAccount => {
    assertValidAddress(chainId, payload.address)
    return buildAccount({
        custody: { kind: 'watch' },
        chainId,
        chains: { [chainId]: { address: payload.address } },
        ...nameField(payload.customName),
    })
}

export const buildMultisigAccount = (
    chainId: ChainId,
    payload: MultisigAddressPayload,
): MultiSigAccount => {
    const multisig = multisigChainAdapters.get(chainId)
    const parameters = {
        version: payload.version,
        threshold: payload.threshold,
        addresses: payload.participantAddresses,
    }
    const derived = multisig.deriveAddress(parameters)
    if (derived !== payload.address) {
        throw new Error(
            `Multisig address mismatch: derived ${derived} != backup ${payload.address}`,
        )
    }
    return withMultisigParameters(
        buildAccount({
            custody: { kind: 'multisig' },
            chainId,
            chains: { [chainId]: { address: payload.address } },
            ...nameField(payload.customName),
        }),
        chainId,
        parameters,
    )
}
