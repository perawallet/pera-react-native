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

import { create } from 'zustand'
import {
    guardedPersist,
    registerStore,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    MigrationStepName,
    MigrationStepVersions,
} from '@perawallet/wallet-extension-platform'
import type { LegacyAccountImportResults } from '../migrate/types'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { holdsLegacyAccountKey } from '../migrate/legacyAccountKey'

const STORE_NAME = 'migration-gate-store'

/** A refused legacy wipe: it is re-checked once a step version moves or nothing it names blocks any more. */
export type LegacyWipeBlock = {
    versions: MigrationStepVersions
    /** Addresses whose secrets are held as watch, are missing from the keystore, or lack an import result that proves them. */
    addresses: string[]
    /** Addresses blocking only for want of a proving import result; the check never reads their secrets. */
    unprovenAddresses?: string[]
    /** Pera 6 passkeys that are not on this device, by standard-base64 credential id. */
    passkeys?: { credentialId: string; address: string }[]
}

type MigrationGateState = {
    /** A gate decision is owed. */
    isChecking: boolean
    needsMigration: boolean
    dismissed: boolean
    /** The import itself has started this session; set by the splash only. */
    hasStarted: boolean
    /** A gate check is running; dedupes concurrent subscribers. */
    isCheckInFlight: boolean
    /** The last decision was made with the flag off, so it is re-made when the flag activates. */
    isWaitingOnFlag: boolean
    skipped: boolean
    legacyWipeBlock: Nullable<LegacyWipeBlock>
    /** Addresses the accounts step must leave alone once the user removes them. */
    removedAccountAddresses: string[]
    /** Removed addresses whose signing material was present in the new keystore. */
    removedKeyAddresses: string[]
    /** Url-safe credential ids of the passkeys the user removed; neither imported again nor kept for. */
    removedPasskeyIds: string[]
    /** False on a wallet whose passkeys came over before `removedPasskeyIds` was kept: one missing there may be a removal nobody noted. */
    arePasskeyRemovalsRecorded: boolean
    /** How the accounts step left each Pera 6 address on its last run; the wipe's proof. Addresses and result names only. */
    legacyImportResults: LegacyAccountImportResults
    /** Import runs put off because the Pera 6 account names could not be read. */
    accountNamesDeferrals: number
    /** Runs of each extras step put off because its Pera 6 source could not be read. */
    extrasReadDeferrals: Partial<Record<MigrationStepName, number>>
    /**
     * Steps whose marker advanced though their Pera 6 source was never read,
     * with the version each held before. The step is owed and the wipe refuses while any is set.
     */
    stepsWithoutData: MigrationStepVersions
    /**
     * Client ids of the WalletConnect sessions left for a retried account;
     * `null` until the step has decided every session once.
     */
    waitingWalletConnectSessions: Nullable<string[]>
    /** Pera 6 account rows and keys the accounts step could not use; `null` until a run has counted them. */
    skippedLegacyAccountRows: Nullable<number>
}

type MigrationGateActions = {
    setLegacyImportResults: (results: LegacyAccountImportResults) => void
    recordAccountNamesDeferral: () => void
    recordExtrasReadDeferral: (step: MigrationStepName) => void
    /** Call before the step's marker advances. */
    recordStepWithoutData: (step: MigrationStepName, version: number) => void
    /** Call after the markers of the steps that got their data are written. */
    clearStepsWithoutData: (steps: readonly MigrationStepName[]) => void
    setWaitingWalletConnectSessions: (clientIds: string[]) => void
    /** Call before the accounts marker advances. */
    setSkippedLegacyAccountRows: (count: number) => void
    setLegacyWipeBlock: (block: Nullable<LegacyWipeBlock>) => void
    /** Call before deletion so the wipe can distinguish a retained legacy key. */
    recordRemovedAccount: (account: WalletAccount) => void
    /** Call before deletion, which can be killed part-way. A failed one does no harm: while the passkey is here, nothing reads this. */
    recordRemovedPasskey: (passkeyId: string) => void
    markPasskeyRemovalsRecorded: () => void
    markStarted: () => void
    beginCheck: () => void
    waitForFlag: () => void
    /** Undoes "Do not show again" and asks the gate to decide again. */
    requestImport: () => void
    setStatus: (input: { needsMigration: boolean }) => void
    dismiss: () => void
    setSkipped: () => void
    clearSkipped: () => void
    resetState: () => void
}

type MigrationGateStore = MigrationGateState & MigrationGateActions

const initialState: MigrationGateState = {
    isChecking: true,
    needsMigration: false,
    dismissed: false,
    hasStarted: false,
    isCheckInFlight: false,
    isWaitingOnFlag: false,
    skipped: false,
    legacyWipeBlock: null,
    removedAccountAddresses: [],
    removedKeyAddresses: [],
    removedPasskeyIds: [],
    arePasskeyRemovalsRecorded: false,
    legacyImportResults: {},
    accountNamesDeferrals: 0,
    extrasReadDeferrals: {},
    stepsWithoutData: {},
    waitingWalletConnectSessions: null,
    skippedLegacyAccountRows: null,
}

export const useMigrationGateStore = create<MigrationGateStore>()(
    guardedPersist(
        set => ({
            ...initialState,
            markStarted: () => set({ hasStarted: true }),
            beginCheck: () => set({ isCheckInFlight: true }),
            waitForFlag: () =>
                set({
                    needsMigration: false,
                    isChecking: false,
                    isWaitingOnFlag: true,
                }),
            requestImport: () =>
                set({
                    skipped: false,
                    dismissed: false,
                    hasStarted: false,
                    isWaitingOnFlag: false,
                    isChecking: true,
                }),
            setStatus: ({ needsMigration }) =>
                set({
                    needsMigration,
                    isChecking: false,
                    isCheckInFlight: false,
                    isWaitingOnFlag: false,
                }),
            dismiss: () => set({ dismissed: true }),
            setSkipped: () => set({ skipped: true }),
            clearSkipped: () => set({ skipped: false }),
            setLegacyImportResults: results =>
                set({ legacyImportResults: results }),
            recordAccountNamesDeferral: () =>
                set(state => ({
                    accountNamesDeferrals: state.accountNamesDeferrals + 1,
                })),
            recordExtrasReadDeferral: step =>
                set(state => ({
                    extrasReadDeferrals: {
                        ...state.extrasReadDeferrals,
                        [step]: (state.extrasReadDeferrals[step] ?? 0) + 1,
                    },
                })),
            recordStepWithoutData: (step, version) =>
                set(state => ({
                    stepsWithoutData: {
                        ...state.stepsWithoutData,
                        [step]: version,
                    },
                })),
            clearStepsWithoutData: steps =>
                set(state => ({
                    stepsWithoutData: Object.fromEntries(
                        Object.entries(state.stepsWithoutData).filter(
                            ([step]) =>
                                !steps.includes(step as MigrationStepName),
                        ),
                    ),
                })),
            setWaitingWalletConnectSessions: clientIds =>
                set({ waitingWalletConnectSessions: clientIds }),
            setSkippedLegacyAccountRows: count =>
                set({ skippedLegacyAccountRows: count }),
            setLegacyWipeBlock: block => set({ legacyWipeBlock: block }),
            recordRemovedAccount: account => {
                const { custody } = account
                const entries = Object.values(account.chains)
                const addresses = entries.flatMap(entry => entry?.address ?? [])
                const keyedAddresses =
                    custody.kind === 'local'
                        ? entries.flatMap(entry =>
                              entry &&
                              holdsLegacyAccountKey(
                                  entry.keyPairId,
                                  custody.seed === 'bip39',
                              )
                                  ? [entry.address]
                                  : [],
                          )
                        : []
                set(state => ({
                    removedAccountAddresses: [
                        ...new Set([
                            ...state.removedAccountAddresses,
                            ...addresses,
                        ]),
                    ],
                    removedKeyAddresses: [
                        ...new Set([
                            ...state.removedKeyAddresses.filter(
                                address => !addresses.includes(address),
                            ),
                            ...keyedAddresses,
                        ]),
                    ],
                }))
            },
            recordRemovedPasskey: passkeyId =>
                set(state => ({
                    removedPasskeyIds: [
                        ...new Set([...state.removedPasskeyIds, passkeyId]),
                    ],
                })),
            markPasskeyRemovalsRecorded: () =>
                set({ arePasskeyRemovalsRecorded: true }),
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            // Only `skipped`, the wipe verdict, removals, import results, the deferral counts, the steps without data, the waiting sessions and the skipped account rows survive cold launches.
            // Session-local fields (isChecking, needsMigration, dismissed,
            // hasStarted, isCheckInFlight, isWaitingOnFlag) re-evaluate on every launch.
            partialize: state => ({
                skipped: state.skipped,
                legacyWipeBlock: state.legacyWipeBlock,
                removedAccountAddresses: state.removedAccountAddresses,
                removedKeyAddresses: state.removedKeyAddresses,
                removedPasskeyIds: state.removedPasskeyIds,
                arePasskeyRemovalsRecorded: state.arePasskeyRemovalsRecorded,
                legacyImportResults: state.legacyImportResults,
                accountNamesDeferrals: state.accountNamesDeferrals,
                extrasReadDeferrals: state.extrasReadDeferrals,
                stepsWithoutData: state.stepsWithoutData,
                waitingWalletConnectSessions:
                    state.waitingWalletConnectSessions,
                skippedLegacyAccountRows: state.skippedLegacyAccountRows,
            }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useMigrationGateStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useMigrationGateStore.getState().resetState(),
})
