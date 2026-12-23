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

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import type { DeviceIdOrigin, DeviceState, ProofKey } from '../models'
import {
    networkTierForMode,
    scopeFromNetworkColumn,
    scopeKeyLegacyNetworkRecord,
    toScopeKey,
    type ChainId,
    type ChainScopeKey,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import {
    guardedPersist,
    registerStore,
    type WithPersist,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'

const STORE_NAME = 'device-store'

const objectToDeviceIDs = (
    object: Optional<Partial<Record<string, Nullable<string>>>>,
): Map<ChainScopeKey, Nullable<string>> =>
    new Map(Object.entries(object ?? {}) as [ChainScopeKey, Nullable<string>][])

type PersistedDeviceState = {
    deviceIDs?: Partial<Record<string, Nullable<string>>>
    pushToken?: Nullable<string>
    deviceIdOrigins?: Partial<Record<string, DeviceIdOrigin>>
    mutedChainIds?: ChainId[]
    secretDeployments?: DeviceState['secretDeployments']
    secretKeystores?: DeviceState['secretKeystores']
    hardwareProofs?: DeviceState['hardwareProofs']
    secretRegistration?: DeviceState['secretRegistration']
    deviceReplacedAt?: DeviceState['deviceReplacedAt']
}

/**
 * v1 keyed `deviceIDs` and `deviceIdOrigins` by the bare network; v2 keys them
 * by ChainScopeKey. Ids are carried over unchanged: losing one makes the next
 * registration mint a new backend device and orphans the old one's push
 * token and device-keyed server state.
 */
export const migrateDeviceState = (
    persistedState: unknown,
    version: number,
): PersistedDeviceState => {
    let state = (persistedState ?? {}) as PersistedDeviceState
    if (version < 2) {
        state = {
            ...state,
            deviceIDs: scopeKeyLegacyNetworkRecord(state.deviceIDs),
            deviceIdOrigins: scopeKeyLegacyNetworkRecord(state.deviceIdOrigins),
        }
    }
    return state
}

// Ids keep the key the v2 migration gave them: the deployment's legacy-chain scope key.
const deviceStorageKey = (deployment: WalletMode): ChainScopeKey =>
    toScopeKey(scopeFromNetworkColumn(networkTierForMode(deployment)))

/** A device id belongs to a Pera deployment, never a chain. */
export const deviceIdForDeployment = (
    state: Pick<DeviceState, 'deviceIDs'>,
    deployment: WalletMode,
): Nullable<string> =>
    state.deviceIDs?.get(deviceStorageKey(deployment)) ?? null

export const deviceIdOriginFor = (
    state: Pick<DeviceState, 'deviceIdOrigins'>,
    deployment: WalletMode,
): Optional<DeviceIdOrigin> =>
    state.deviceIdOrigins[deviceStorageKey(deployment)]

/** The `provenAt` key of a wallet key. */
export const proofKeyIdOf = ({ chain, address }: ProofKey): string =>
    `${chain}:${address}`

const hardwareProofDatesOf = (
    state: Pick<DeviceState, 'deviceIDs' | 'hardwareProofs'>,
    deployment: WalletMode,
): Record<string, number> => {
    const proofs = state.hardwareProofs[deviceStorageKey(deployment)]
    if (proofs?.deviceId !== deviceIdForDeployment(state, deployment)) return {}
    return proofs?.provenAt ?? {}
}

/** When a hardware key was proven to the current device id, in ms. */
export const hardwareProofDateOf = (
    state: Pick<DeviceState, 'deviceIDs' | 'hardwareProofs'>,
    deployment: WalletMode,
    key: ProofKey,
): Nullable<number> =>
    hardwareProofDatesOf(state, deployment)[proofKeyIdOf(key)] ?? null

/** The hardware keys with a proof date for the current device id, however old. */
export const verifiedHardwareKeysOf = (
    state: Pick<DeviceState, 'deviceIDs' | 'hardwareProofs'>,
    deployment: WalletMode,
): ProofKey[] =>
    Object.keys(hardwareProofDatesOf(state, deployment)).map(id => {
        const separator = id.indexOf(':')
        return {
            chain: id.slice(0, separator),
            address: id.slice(separator + 1),
        }
    })

const without = (
    deployments: readonly WalletMode[],
    deployment: WalletMode,
): WalletMode[] => deployments.filter(each => each !== deployment)

const initialState = {
    deviceIDs: new Map<ChainScopeKey, Nullable<string>>(),
    pushToken: null as Nullable<string>,
    pendingRegistrationDeployments: [] as WalletMode[],
    deviceIdOrigins: {} as Partial<Record<ChainScopeKey, DeviceIdOrigin>>,
    mutedChainIds: [] as ChainId[],
    registeredAccounts: {} as DeviceState['registeredAccounts'],
    secretDeployments: [] as WalletMode[],
    secretKeystores: {} as DeviceState['secretKeystores'],
    hardwareProofs: {} as DeviceState['hardwareProofs'],
    secretRegistration: {} as DeviceState['secretRegistration'],
    refusedSecretDeployments: [] as WalletMode[],
    registrationRequests: 0,
    deviceReplacedAt: {} as DeviceState['deviceReplacedAt'],
}

export const useDeviceStore: UseBoundStore<
    WithPersist<StoreApi<DeviceState>, unknown>
> = create<DeviceState>()(
    guardedPersist(
        (set, get) => ({
            ...initialState,
            setPushToken: (token: Nullable<string>) => {
                set({ pushToken: token })
            },
            setDeviceID: (deployment: WalletMode, id: Nullable<string>) => {
                const state = get()
                const deviceIDs = new Map(state.deviceIDs)
                deviceIDs.set(deviceStorageKey(deployment), id)
                if (id === deviceIdForDeployment(state, deployment)) {
                    set({ deviceIDs })
                    return
                }
                // The server knows neither the secret nor a refusal of it for
                // another device.
                const needsProof =
                    id !== null && state.secretDeployments.includes(deployment)
                const replacement = state.deviceReplacedAt[deployment]
                set({
                    deviceIDs,
                    // The id given up is answered for; the time still counts.
                    ...(id !== null &&
                        replacement && {
                            deviceReplacedAt: {
                                ...state.deviceReplacedAt,
                                [deployment]: { at: replacement.at },
                            },
                        }),
                    refusedSecretDeployments: without(
                        state.refusedSecretDeployments,
                        deployment,
                    ),
                    ...(needsProof && {
                        secretRegistration: {
                            ...state.secretRegistration,
                            [deployment]: 'awaitingProof',
                        },
                    }),
                })
            },
            setRegistrationPending: (
                deployment: WalletMode,
                isPending: boolean,
            ) => {
                const current = get().pendingRegistrationDeployments
                if (isPending === current.includes(deployment)) return
                set({
                    pendingRegistrationDeployments: isPending
                        ? [...current, deployment]
                        : current.filter(pending => pending !== deployment),
                })
            },
            requestRegistration: () =>
                set(({ registrationRequests }) => ({
                    registrationRequests: registrationRequests + 1,
                })),
            setDeviceReplacedAt: (deployment, replacement) =>
                set(({ deviceReplacedAt }) => ({
                    deviceReplacedAt: {
                        ...deviceReplacedAt,
                        [deployment]: replacement,
                    },
                })),
            setDeviceIdOrigin: (
                deployment: WalletMode,
                origin: DeviceIdOrigin,
            ) => {
                set({
                    deviceIdOrigins: {
                        ...get().deviceIdOrigins,
                        [deviceStorageKey(deployment)]: origin,
                    },
                })
            },
            setChainMuted: (chainId: ChainId, isMuted: boolean) => {
                const current = get().mutedChainIds
                if (isMuted === current.includes(chainId)) return
                set({
                    mutedChainIds: isMuted
                        ? [...current, chainId]
                        : current.filter(muted => muted !== chainId),
                })
            },
            setRegisteredAccounts: (deployment, accounts) =>
                set({
                    registeredAccounts: {
                        ...get().registeredAccounts,
                        [deployment]: accounts,
                    },
                }),
            markDeviceSecretMade: (deployment, keystore) => {
                const { secretDeployments, secretRegistration } = get()
                set({
                    secretDeployments: secretDeployments.includes(deployment)
                        ? secretDeployments
                        : [...secretDeployments, deployment],
                    secretKeystores: {
                        ...get().secretKeystores,
                        [deployment]: keystore,
                    },
                    secretRegistration: {
                        ...secretRegistration,
                        [deployment]: 'awaitingProof',
                    },
                })
            },
            markDeviceSecretForgotten: deployment => {
                const { [deployment]: _forgotten, ...secretRegistration } =
                    get().secretRegistration
                const { [deployment]: _keystore, ...secretKeystores } =
                    get().secretKeystores
                set({
                    secretDeployments: get().secretDeployments.filter(
                        marked => marked !== deployment,
                    ),
                    secretKeystores,
                    secretRegistration,
                })
            },
            markDeviceSecretRefused: (deployment, deviceId) => {
                const state = get()
                if (deviceIdForDeployment(state, deployment) !== deviceId) {
                    return
                }
                set({
                    refusedSecretDeployments: [
                        ...without(state.refusedSecretDeployments, deployment),
                        deployment,
                    ],
                    secretRegistration: {
                        ...state.secretRegistration,
                        [deployment]: 'awaitingProof',
                    },
                })
            },
            markDeviceSecretHeld: (deployment, deviceId) => {
                const state = get()
                if (
                    deviceIdForDeployment(state, deployment) !== deviceId ||
                    state.secretRegistration[deployment] !== 'awaitingProof'
                ) {
                    return
                }
                set({
                    secretRegistration: {
                        ...state.secretRegistration,
                        [deployment]: 'due',
                    },
                })
            },
            forgetHardwareProofs: (deployment, deviceId, keyIds) => {
                const { hardwareProofs } = get()
                const key = deviceStorageKey(deployment)
                const proofs = hardwareProofs[key]
                if (
                    proofs?.deviceId !== deviceId ||
                    !keyIds.some(id => id in proofs.provenAt)
                ) {
                    return
                }
                set({
                    hardwareProofs: {
                        ...hardwareProofs,
                        [key]: {
                            deviceId,
                            provenAt: Object.fromEntries(
                                Object.entries(proofs.provenAt).filter(
                                    ([id]) => !keyIds.includes(id),
                                ),
                            ),
                        },
                    },
                })
            },
            markRegistrationAccepted: (deployment, settlesDue) => {
                const { refusedSecretDeployments, secretRegistration } = get()
                if (refusedSecretDeployments.includes(deployment)) {
                    set({
                        refusedSecretDeployments: without(
                            refusedSecretDeployments,
                            deployment,
                        ),
                    })
                }
                if (settlesDue && secretRegistration[deployment] === 'due') {
                    const { [deployment]: _settled, ...others } =
                        secretRegistration
                    set({ secretRegistration: others })
                }
            },
            resetState: () =>
                set({
                    ...initialState,
                    deviceIDs: new Map(),
                    deviceIdOrigins: {},
                    mutedChainIds: [],
                    registeredAccounts: {},
                }),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 2,
            migrate: migrateDeviceState,
            // pendingRegistrationDeployments is deliberately not persisted: the
            // mount effect re-registers on every cold start anyway, and a
            // rehydrated pending flag would arm the retry subscriptions before
            // that first attempt resolves.
            partialize: state => ({
                deviceIDs: Object.fromEntries(state.deviceIDs),
                pushToken: state.pushToken,
                deviceIdOrigins: state.deviceIdOrigins,
                mutedChainIds: state.mutedChainIds,
                secretDeployments: state.secretDeployments,
                secretKeystores: state.secretKeystores,
                hardwareProofs: state.hardwareProofs,
                secretRegistration: state.secretRegistration,
                deviceReplacedAt: state.deviceReplacedAt,
            }),
            // The Map is rebuilt here, not in onRehydrateStorage: after a
            // migration zustand writes the merged state back through
            // partialize before that callback runs, and partialize needs a Map.
            merge: (persistedState, currentState) => {
                if (!persistedState) return currentState
                const persisted = persistedState as PersistedDeviceState
                const deviceIDs = objectToDeviceIDs(persisted.deviceIDs)
                return {
                    ...currentState,
                    ...persisted,
                    deviceIDs,
                    // Another window may have replaced the refused device; the
                    // old refusal would get the new, healthy one replaced too.
                    refusedSecretDeployments:
                        currentState.refusedSecretDeployments.filter(
                            deployment =>
                                deviceIdForDeployment(
                                    { deviceIDs },
                                    deployment,
                                ) ===
                                deviceIdForDeployment(currentState, deployment),
                        ),
                    deviceIdOrigins: persisted.deviceIdOrigins ?? {},
                    mutedChainIds: persisted.mutedChainIds ?? [],
                    secretDeployments: persisted.secretDeployments ?? [],
                    secretKeystores: persisted.secretKeystores ?? {},
                    hardwareProofs: persisted.hardwareProofs ?? {},
                    secretRegistration: persisted.secretRegistration ?? {},
                    deviceReplacedAt: persisted.deviceReplacedAt ?? {},
                }
            },
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useDeviceStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useDeviceStore.getState().resetState(),
})
