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

import { describe, test, expect, beforeEach, vi } from 'vitest'
import { getStoreRegistry } from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { useMigrationGateStore } from '../migrationGateStore'

const { hasSecret, getSecretMetadata, entropyChildIdOf } = vi.hoisted(() => ({
    hasSecret: vi.fn<(id: string) => boolean>(),
    getSecretMetadata: vi.fn<() => Record<string, string>>(),
    entropyChildIdOf: vi.fn<() => string | undefined>(),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    hasSecret,
    getSecretMetadata,
    entropyChildIdOf,
}))

describe('migrationGateStore', () => {
    beforeEach(() => {
        useMigrationGateStore.getState().resetState()
        hasSecret.mockReturnValue(false)
        getSecretMetadata.mockReturnValue({})
        entropyChildIdOf.mockReturnValue(undefined)
    })

    test('setSkipped / clearSkipped toggle the persistent skip flag', () => {
        expect(useMigrationGateStore.getState().skipped).toBe(false)

        useMigrationGateStore.getState().setSkipped()
        expect(useMigrationGateStore.getState().skipped).toBe(true)

        useMigrationGateStore.getState().clearSkipped()
        expect(useMigrationGateStore.getState().skipped).toBe(false)
    })

    test('requestImport undoes the opt-out and owes the gate a new decision', () => {
        useMigrationGateStore.setState({
            skipped: true,
            dismissed: true,
            hasStarted: true,
            isWaitingOnFlag: true,
            isChecking: false,
        })

        useMigrationGateStore.getState().requestImport()

        expect(useMigrationGateStore.getState()).toMatchObject({
            skipped: false,
            dismissed: false,
            hasStarted: false,
            isWaitingOnFlag: false,
            isChecking: true,
        })
    })

    test('waitForFlag settles the gate as provisional and setStatus ends the check', () => {
        useMigrationGateStore.getState().beginCheck()
        expect(useMigrationGateStore.getState().isCheckInFlight).toBe(true)

        useMigrationGateStore.getState().waitForFlag()
        expect(useMigrationGateStore.getState()).toMatchObject({
            needsMigration: false,
            isChecking: false,
            isWaitingOnFlag: true,
        })

        useMigrationGateStore.getState().setStatus({ needsMigration: true })
        expect(useMigrationGateStore.getState()).toMatchObject({
            needsMigration: true,
            isChecking: false,
            isCheckInFlight: false,
            isWaitingOnFlag: false,
        })
    })

    test('keeps the session-local gate fields out of what persists', () => {
        useMigrationGateStore.setState({
            isCheckInFlight: true,
            isWaitingOnFlag: true,
        })

        const persisted = useMigrationGateStore.persist
            .getOptions()
            .partialize?.(useMigrationGateStore.getState())

        expect(persisted).not.toHaveProperty('isCheckInFlight')
        expect(persisted).not.toHaveProperty('isWaitingOnFlag')
    })

    test('registers with the store registry so a data wipe clears the skip flag', () => {
        const registration = getStoreRegistry().find(
            store => store.name === 'migration-gate-store',
        )
        expect(registration).toBeDefined()

        useMigrationGateStore.getState().setSkipped()
        expect(useMigrationGateStore.getState().skipped).toBe(true)

        registration?.clearStorage()
        registration?.resetState()

        expect(useMigrationGateStore.getState().skipped).toBe(false)
    })

    test('remembers a removed passkey once, across launches', () => {
        useMigrationGateStore.getState().recordRemovedPasskey('cred-1')
        useMigrationGateStore.getState().recordRemovedPasskey('cred-1')
        useMigrationGateStore.getState().markPasskeyRemovalsRecorded()

        expect(
            useMigrationGateStore.persist
                .getOptions()
                .partialize?.(useMigrationGateStore.getState()),
        ).toMatchObject({
            removedPasskeyIds: ['cred-1'],
            arePasskeyRemovalsRecorded: true,
        })
    })

    test('remembers the addresses of a removed key-bearing account, once each', () => {
        hasSecret.mockReturnValue(true)
        const account = {
            id: 'id-1',
            custody: { kind: 'local', seed: null },
            chains: { algorand: { address: 'ADDR', keyPairId: 'kp-1' } },
        } as unknown as WalletAccount

        useMigrationGateStore.getState().recordRemovedAccount(account)
        useMigrationGateStore.getState().recordRemovedAccount(account)

        expect(
            useMigrationGateStore.getState().removedAccountAddresses,
        ).toEqual(['ADDR'])
        expect(useMigrationGateStore.getState().removedKeyAddresses).toEqual([
            'ADDR',
        ])
    })

    test.each([
        ['watch-only', { kind: 'watch' }],
        ['local without its key', { kind: 'local', seed: null }],
        ['HD without its parent', { kind: 'local', seed: 'bip39' }],
        ['HD without its entropy', { kind: 'local', seed: 'bip39' }],
    ])(
        'remembers the removal but keeps the legacy key when %s',
        (kind, custody) => {
            if (kind === 'HD without its parent') {
                hasSecret.mockImplementation(id => id === 'kp-1')
                getSecretMetadata.mockReturnValue({ parentKeyId: 'parent-1' })
            }
            if (kind === 'HD without its entropy') {
                hasSecret.mockReturnValue(true)
                getSecretMetadata.mockReturnValue({ parentKeyId: 'parent-1' })
            }

            const account = {
                id: 'id-1',
                custody,
                chains: { algorand: { address: 'ADDR', keyPairId: 'kp-1' } },
            } as unknown as WalletAccount
            useMigrationGateStore.getState().recordRemovedAccount(account)

            expect(
                useMigrationGateStore.getState().removedAccountAddresses,
            ).toEqual(['ADDR'])
            expect(
                useMigrationGateStore.getState().removedKeyAddresses,
            ).toEqual([])
        },
    )

    test('keeps the count of runs put off for account names across launches', () => {
        useMigrationGateStore.getState().recordAccountNamesDeferral()
        useMigrationGateStore.getState().recordAccountNamesDeferral()

        const persisted = useMigrationGateStore.persist
            .getOptions()
            .partialize?.(useMigrationGateStore.getState())
        expect(persisted).toMatchObject({ accountNamesDeferrals: 2 })
    })

    test('keeps the count of runs each extras step was put off across launches', () => {
        useMigrationGateStore.getState().recordExtrasReadDeferral('contacts')
        useMigrationGateStore.getState().recordExtrasReadDeferral('contacts')
        useMigrationGateStore
            .getState()
            .recordExtrasReadDeferral('walletConnect')

        const persisted = useMigrationGateStore.persist
            .getOptions()
            .partialize?.(useMigrationGateStore.getState())
        expect(persisted).toMatchObject({
            extrasReadDeferrals: { contacts: 2, walletConnect: 1 },
        })
    })

    test('keeps the steps that finished without their data across launches until each is cleared', () => {
        useMigrationGateStore.getState().recordStepWithoutData('contacts', 0)
        useMigrationGateStore.getState().recordStepWithoutData('passkeys', 1)

        const persisted = () =>
            useMigrationGateStore.persist
                .getOptions()
                .partialize?.(useMigrationGateStore.getState())
        expect(persisted()).toMatchObject({
            stepsWithoutData: { contacts: 0, passkeys: 1 },
        })

        useMigrationGateStore.getState().clearStepsWithoutData(['contacts'])
        expect(persisted()).toMatchObject({
            stepsWithoutData: { passkeys: 1 },
        })
    })

    test('keeps the skipped account rows across launches', () => {
        useMigrationGateStore.getState().setSkippedLegacyAccountRows(2)

        expect(
            useMigrationGateStore.persist
                .getOptions()
                .partialize?.(useMigrationGateStore.getState()),
        ).toMatchObject({ skippedLegacyAccountRows: 2 })
    })

    test('keeps the import results across launches and clears them on reset', () => {
        useMigrationGateStore
            .getState()
            .setLegacyImportResults({ ADDR: 'carried-over-with-key' })

        const persisted = useMigrationGateStore.persist
            .getOptions()
            .partialize?.(useMigrationGateStore.getState())
        expect(persisted).toMatchObject({
            legacyImportResults: { ADDR: 'carried-over-with-key' },
        })

        useMigrationGateStore.getState().resetState()
        expect(useMigrationGateStore.getState().legacyImportResults).toEqual({})
    })
})
