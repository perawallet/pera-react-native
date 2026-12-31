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

// @vitest-environment jsdom
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { CloudBackupImportDeps } from '../../account-import/types'

const mocks = vi.hoisted(() => ({
    importCloudBackupAccounts: vi.fn(),
    useImportAccount: vi.fn(),
    useKMS: vi.fn(),
    importAccount: vi.fn(),
    updateAccount: vi.fn(),
    requirePasskeyAnchorSeedIds: vi.fn(),
    restorePasskeyPrfRoots: vi.fn(),
    storeState: { accounts: [] as unknown[] },
    keystore: { name: 'kms-core' },
}))

vi.mock('../../account-import/importCloudBackupAccounts', () => ({
    importCloudBackupAccounts: mocks.importCloudBackupAccounts,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: { getState: () => mocks.storeState },
    useImportAccount: mocks.useImportAccount,
    useUpdateAccount: () => mocks.updateAccount,
    requirePasskeyAnchorSeedIds: mocks.requirePasskeyAnchorSeedIds,
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    kmsCore: mocks.keystore,
    useKMS: mocks.useKMS,
}))

vi.mock('../useCloudBackupPasskeyImport', () => ({
    restorePasskeyPrfRoots: mocks.restorePasskeyPrfRoots,
}))

import { useCloudBackupImport } from '../useCloudBackupImport'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const SUMMARY = { imported: 1, skippedDuplicate: 0, failed: [] }

const kms = {
    keys: new Map([['first-seed', {}]]),
    hasSeedWithEntropy: vi.fn(),
    persistHDMasterKey: vi.fn(),
    removeKeyAndChildren: vi.fn(),
}

const boundDeps = (): CloudBackupImportDeps =>
    mocks.importCloudBackupAccounts.mock.calls.at(-1)?.[0]

beforeEach(() => {
    vi.clearAllMocks()
    mocks.storeState = { accounts: [] }
    mocks.useImportAccount.mockReturnValue(mocks.importAccount)
    mocks.useKMS.mockReturnValue(kms)
    mocks.importCloudBackupAccounts.mockResolvedValue(SUMMARY)
})

describe('useCloudBackupImport', () => {
    test('hands the arguments and the summary through to the import', async () => {
        const { result } = renderHook(() => useCloudBackupImport(SCOPE))
        const accounts = [] as never[]
        const onProgress = vi.fn()
        const isAborted = () => false

        const summary = await result.current.importAccounts(
            accounts,
            onProgress,
            isAborted,
        )

        expect(mocks.importCloudBackupAccounts).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            accounts,
            onProgress,
            isAborted,
        )
        expect(summary).toBe(SUMMARY)
    })

    test('binds the scope, the account writes and the keystore', async () => {
        const { result } = renderHook(() => useCloudBackupImport(SCOPE))

        await result.current.importAccounts([])

        expect(mocks.useImportAccount).toHaveBeenCalledWith(SCOPE)
        expect(boundDeps()).toMatchObject({
            scope: SCOPE,
            importAccount: mocks.importAccount,
            updateAccount: mocks.updateAccount,
            restorePasskeyPrfRoots: mocks.restorePasskeyPrfRoots,
        })
        expect(boundDeps().kms).toEqual({
            keyStore: mocks.keystore,
            seedKeys: kms.keys,
            hasSeedWithEntropy: kms.hasSeedWithEntropy,
            persistHDMasterKey: kms.persistHDMasterKey,
            removeKeyAndChildren: kms.removeKeyAndChildren,
        })
    })

    test('reads the accounts store when asked, not at render', async () => {
        const { result } = renderHook(() => useCloudBackupImport(SCOPE))
        await result.current.importAccounts([])

        mocks.storeState = { accounts: [{ id: 'added-later' }] }

        expect(boundDeps().store().accounts).toEqual([{ id: 'added-later' }])
    })

    test('takes the seeds of the latest render', async () => {
        const { result, rerender } = renderHook(() =>
            useCloudBackupImport(SCOPE),
        )
        const keys = new Map([['second-seed', {}]])
        mocks.useKMS.mockReturnValue({ ...kms, keys })

        rerender()
        await result.current.importAccounts([])

        expect(boundDeps().kms.seedKeys).toBe(keys)
    })

    test('keeps the seeds anchoring passkeys out of seed removal', () => {
        renderHook(() => useCloudBackupImport(SCOPE))

        expect(mocks.useKMS).toHaveBeenCalledWith({
            getPasskeyAnchorSeedIds: mocks.requirePasskeyAnchorSeedIds,
        })
    })
})
