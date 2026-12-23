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

import { queryClient, type Nullable } from '@perawallet/wallet-core-shared'
import type {
    ChainId,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type {
    DeviceDeleteRequest,
    DeviceRegistration,
    DeviceRegistrationRequest,
    DeviceResponse,
    KeyProofChallenge,
    KeyProofChallengeRequest,
    KeyProofResult,
    KeyProofsRequest,
    ProofKey,
    V3DeviceRegistrationRequest,
} from '../models'
import {
    deviceChainAdapters,
    type DeviceChainMuteChannel,
    type DeviceRegistrableAccount,
} from '../registrations/chain-adapter'
import { registrationChainOf } from '../registrations/registrationChain'
import { isDeviceRegistrationV4Enabled } from './registrationApi'
import {
    toDeviceRegistrationRequest,
    toV3DeviceRegistrationRequest,
} from './serializers'

// The backend's devices contract adds no v4 delete; its v3 delete removes the same device row v4 writes.
const REGISTER_DEVICE_PATH = 'api/v4/devices/'
/** No trailing slash — the v3 routes differ from v1 and v4 in this. */
const V3_DEVICES_PATH = 'api/v3/devices'

export const isOnV3DevicesApi = (chainId: ChainId): boolean =>
    deviceChainAdapters.has(chainId) &&
    deviceChainAdapters.get(chainId).isOnV3DevicesApi === true

const isChainSentInRegistration = (
    chainId: ChainId,
    deployment: WalletMode,
    isV4: boolean,
): boolean =>
    isV4
        ? registrationChainOf(getProvider().chains, chainId, deployment) !==
          null
        : isOnV3DevicesApi(chainId)

/**
 * Whether registering on `deployment` sends the account's address on `chainId`,
 * so a push can reach it there. The chain's `notifications` capability plays no
 * part: a device adapter registers whatever it says. A hook passes `isV4` from
 * `useIsDeviceRegistrationV4Enabled` so its memo recomputes when it changes.
 */
export const isSentInDeviceRegistration = (
    account: DeviceRegistrableAccount,
    chainId: ChainId,
    deployment: WalletMode,
    isV4: boolean = isDeviceRegistrationV4Enabled(),
): boolean => {
    if (account.chains[chainId] === undefined) return false
    if (!deviceChainAdapters.has(chainId)) return false
    if (deviceChainAdapters.get(chainId).accountTypeOf(account) === null) {
        return false
    }
    return isChainSentInRegistration(chainId, deployment, isV4)
}

/**
 * How this registration can mute `chainId` on `deployment`, or null when it
 * can't: the chain must be sent in it, and `muted_chains` exists only on v4.
 */
export const deviceMuteChannelOf = (
    chainId: ChainId,
    deployment: WalletMode,
    isV4: boolean = isDeviceRegistrationV4Enabled(),
): Nullable<DeviceChainMuteChannel> => {
    if (!deviceChainAdapters.has(chainId)) return null
    const channel = deviceChainAdapters.get(chainId).muteChannel
    if (channel === undefined) return null
    if (channel === 'mutedChains' && !isV4) return null
    return isChainSentInRegistration(chainId, deployment, isV4) ? channel : null
}

/**
 * Create or update a device. There is no separate update verb: a payload
 * carrying `id` updates that device, one without creates a new one.
 */
export const registerDevice = async (
    deployment: WalletMode,
    registration: DeviceRegistration,
): Promise<DeviceResponse> => {
    const isV4 = isDeviceRegistrationV4Enabled()
    const muteChannelOf = (chainId: ChainId) =>
        deviceMuteChannelOf(chainId, deployment, isV4)
    const response = await queryClient<
        DeviceResponse,
        DeviceRegistrationRequest | V3DeviceRegistrationRequest
    >({
        backend: 'pera',
        deployment,
        method: 'POST',
        url: isV4 ? REGISTER_DEVICE_PATH : V3_DEVICES_PATH,
        // Without an id there is no device to lose, so nothing may hold it up.
        deviceSecret: registration.id === undefined ? 'ifReadable' : 'required',
        data: isV4
            ? toDeviceRegistrationRequest(
                  registration,
                  chainId =>
                      registrationChainOf(
                          getProvider().chains,
                          chainId,
                          deployment,
                      ),
                  muteChannelOf,
              )
            : toV3DeviceRegistrationRequest(
                  registration,
                  isOnV3DevicesApi,
                  muteChannelOf,
              ),
    })

    return response.data
}

/** Takes the secret as text: a wipe empties the key store before it sends this. */
export const deleteDevice = async (
    deployment: WalletMode,
    data: DeviceDeleteRequest,
    deviceSecret: Nullable<string>,
): Promise<void> => {
    await queryClient<string, DeviceDeleteRequest>({
        backend: 'pera',
        deployment,
        method: 'DELETE',
        url: V3_DEVICES_PATH,
        data,
        responseType: 'text',
        ...(deviceSecret !== null && { deviceSecret: { text: deviceSecret } }),
    })
}

const KEY_PROOF_REFUSAL_CODES = [
    'unknown_device',
    'invalid_nonce',
    'device_secret_mismatch',
]

/** Asks which of 1 to 500 `keys` are not proven yet; the nonce signs once, for 5 minutes. */
export const requestKeyProofChallenge = async (
    deployment: WalletMode,
    deviceId: string,
    { secretHash, keys }: { secretHash: string; keys: readonly ProofKey[] },
): Promise<KeyProofChallenge> => {
    const response = await queryClient<
        KeyProofChallenge,
        KeyProofChallengeRequest
    >({
        backend: 'pera',
        deployment,
        method: 'POST',
        url: `${REGISTER_DEVICE_PATH}${deviceId}/key-proofs/challenge/`,
        data: { secret_hash: secretHash, keys },
        expectedErrorCodes: KEY_PROOF_REFUSAL_CODES,
    })
    return response.data
}

/** Submits 1 to 20 proofs and, with them, the device secret. */
export const submitKeyProofs = async (
    deployment: WalletMode,
    deviceId: string,
    proofs: KeyProofsRequest,
): Promise<KeyProofResult[]> => {
    const response = await queryClient<
        { results: KeyProofResult[] },
        KeyProofsRequest
    >({
        backend: 'pera',
        deployment,
        method: 'POST',
        url: `${REGISTER_DEVICE_PATH}${deviceId}/key-proofs/`,
        deviceSecret: 'required',
        data: proofs,
        expectedErrorCodes: KEY_PROOF_REFUSAL_CODES,
    })
    return response.data.results
}
