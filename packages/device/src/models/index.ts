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

import type {
    ChainId,
    ChainScopeKey,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import type {
    BaseStoreState,
    Nullable,
    Optional,
} from '@perawallet/wallet-core-shared'
import type { DevicePlatform } from '@perawallet/wallet-extension-platform'

/** One account as registration reports it. Domain shape, camelCase. */
export type DeviceAccountRegistration = {
    /** Resolved to the wire `chain` only when sent, for the deployment it goes to. */
    chainId: ChainId
    address: string
    /** The devices API `account_type`, as the account's chain spells it. */
    accountType: string
    /**
     * Which of two registrations of one address the backend is told about:
     * higher wins. Registering `watch` for what is really a signing account
     * makes the backend price it as the wrong kind.
     */
    rank: number
    receiveNotifications: boolean
}

/**
 * Version-neutral registration payload. Every consumer above the endpoint
 * layer speaks this; only `serializers.ts` knows the wire shape.
 *
 * `pushToken` is a required string, not an optional one: the API has no
 * "omit to keep the stored value" path, and `''` clears the token.
 */
export type DeviceRegistration = {
    /** Omit to create a device; supply to update THIS device. */
    id?: string
    pushToken: string
    platform: DevicePlatform
    locale: string
    appVersion: string
    /**
     * The user's fiat display-currency id, exactly as `/v1/currencies/`
     * returns it ('USD', 'TRY'). The backend renders push copy and notification
     * text in it, and falls back to USD for a device that never sent one.
     * Independent of `locale`.
     */
    currency?: string
    accounts: DeviceAccountRegistration[]
    /**
     * Chains on which this device gets no transfer push. Full replacement per
     * registration, so `[]` unmutes every chain.
     */
    mutedChainIds: readonly ChainId[]
}

export type DeviceAccountRequest = {
    address: string
    /** CAIP-2 id of the network the address is followed on. */
    chain: string
    account_type: string
    receive_notifications: boolean
}

export type DeviceRegistrationRequest = {
    id?: string
    push_token: string
    platform: DevicePlatform
    locale: string
    app_version: string
    /** Max 8 characters; over-length 422s the whole registration. */
    currency?: string
    accounts: DeviceAccountRequest[]
    /** CAIP-2 ids on the target deployment; the backend replaces the device's set with it. */
    muted_chains: string[]
}

/** The v3 devices API names no chain, so it only takes the chains it always carried. */
export type V3DeviceAccountRequest = Omit<DeviceAccountRequest, 'chain'>

export type V3DeviceRegistrationRequest = Omit<
    DeviceRegistrationRequest,
    'accounts' | 'muted_chains'
> & { accounts: V3DeviceAccountRequest[] }

/** `id` wins when both identifiers are present; a blank token is rejected. */
export type DeviceDeleteRequest =
    | { id: string }
    | { push_token: string; platform: DevicePlatform }

/** A wallet key as the proof routes name it; `chain` can cover several chain ids. */
export type ProofKey = { chain: string; address: string }

export type KeyProofChallengeRequest = {
    secret_hash: string
    keys: readonly ProofKey[]
}

export type KeyProofChallenge = { nonce: string; missing: ProofKey[] }

export type KeyProof = ProofKey & {
    format: 'normal' | 'ledger'
    signature: string
}

export type KeyProofsRequest = { nonce: string; proofs: readonly KeyProof[] }

export type KeyProofResult = ProofKey & {
    result: 'proven' | 'invalid_signature' | 'key_held_in_app' | 'too_many_keys'
}

export type DeviceResponse = {
    id?: string
    push_token?: string
    platform: DevicePlatform
    locale?: string
    app_version?: string
    accounts?: DeviceAccountRequest[]
}

/**
 * Provenance of a deployment's device id: 'migrated' while the id written by
 * migrateDeviceIdentifiers is still the active one, 'recreated' once the
 * registration recreate-fallback replaced it (device-keyed server state such
 * as Discover favorites is orphaned at that point). Absent = the id never
 * came from migration.
 */
export type DeviceIdOrigin = 'migrated' | 'recreated'

export type DeviceReplacement = { at: number; givenUpId?: string }

export type DeviceState = BaseStoreState & {
    pushToken: Nullable<string>
    /** Read through `deviceIdForDeployment`; the setters take a deployment. */
    deviceIDs: Map<ChainScopeKey, Nullable<string>>
    /** Deployments whose last registration attempt failed and awaits a retry. */
    pendingRegistrationDeployments: WalletMode[]
    deviceIdOrigins: Partial<Record<ChainScopeKey, DeviceIdOrigin>>
    /** Chains the user turned push notifications off for on this device. */
    mutedChainIds: ChainId[]
    /**
     * What the last accepted registration on each deployment carried, after any
     * chain narrowing. Not persisted: the first registration of a launch fills it.
     */
    registeredAccounts: Partial<
        Record<WalletMode, readonly DeviceAccountRegistration[]>
    >
    /** Deployments that have had a device secret; tells a lost one from none. */
    secretDeployments: WalletMode[]
    /** The key store that each secret was made in; a replacement store lacks it. */
    secretKeystores: Partial<Record<WalletMode, string>>
    /**
     * When each hardware key was proven, keyed like `deviceIDs`; `provenAt` is
     * keyed `${chain}:${address}`, in milliseconds.
     */
    hardwareProofs: Partial<
        Record<string, { deviceId: string; provenAt: Record<string, number> }>
    >
    /**
     * Why one more registration with the secret is needed. Persisted: another
     * window, or the next launch, may have to send it.
     */
    secretRegistration: Partial<Record<WalletMode, 'awaitingProof' | 'due'>>
    /** Deployments whose backend refused this device's secret. Not persisted. */
    refusedSecretDeployments: WalletMode[]
    /** Bumped to ask for one more registration attempt. Not persisted. */
    registrationRequests: number
    /**
     * When `replaceDevice` last gave a deployment's device up, in milliseconds,
     * and its id until another one is stored.
     */
    deviceReplacedAt: Partial<Record<WalletMode, DeviceReplacement>>
    setPushToken: (token: Nullable<string>) => void
    setDeviceID: (deployment: WalletMode, id: Nullable<string>) => void
    setRegistrationPending: (deployment: WalletMode, isPending: boolean) => void
    /** Asks the mounted registrar for one more registration. */
    requestRegistration: () => void
    setDeviceReplacedAt: (
        deployment: WalletMode,
        replacement: Optional<DeviceReplacement>,
    ) => void
    setDeviceIdOrigin: (deployment: WalletMode, origin: DeviceIdOrigin) => void
    setChainMuted: (chainId: ChainId, isMuted: boolean) => void
    /** Always writes a new object, so a subscriber sees every accepted registration. */
    setRegisteredAccounts: (
        deployment: WalletMode,
        accounts: readonly DeviceAccountRegistration[],
    ) => void
    markDeviceSecretMade: (deployment: WalletMode, keystore?: string) => void
    markDeviceSecretForgotten: (deployment: WalletMode) => void
    /** Does nothing once another device id replaced the refused one. */
    markDeviceSecretRefused: (
        deployment: WalletMode,
        deviceId: Nullable<string>,
    ) => void
    /** The server showed that it holds this secret for `deviceId`. */
    markDeviceSecretHeld: (deployment: WalletMode, deviceId: string) => void
    /** `keyIds` are spelled like the `provenAt` keys. */
    forgetHardwareProofs: (
        deployment: WalletMode,
        deviceId: string,
        keyIds: readonly string[],
    ) => void
    /** `settlesDue`: it carried the secret and started while it was `due`. */
    markRegistrationAccepted: (
        deployment: WalletMode,
        settlesDue: boolean,
    ) => void
}
