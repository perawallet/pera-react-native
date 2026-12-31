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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { readValue } from '@perawallet/wallet-core-shared'

const { collectMock, migrationMock } = vi.hoisted(() => ({
    collectMock: vi.fn(),
    migrationMock: { hasLegacyData: vi.fn(), getLegacyData: vi.fn() },
}))

vi.mock('@perawallet/wallet-core-shared', () =>
    vi.importActual('@perawallet/wallet-core-shared'),
)

vi.mock('@perawallet/wallet-extension-provider', () => ({
    collectKeystoreDiagnostics: collectMock,
    getProvider: () => ({
        migration: migrationMock,
        deviceInfo: {
            getAppVersion: () => '8.0.1',
            getDevicePlatform: () => 'ios',
        },
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => [
        {
            id: 'account-1',
            custody: { kind: 'local', seed: 'bip39' },
            chains: { algorand: { address: 'ADDRESS1', keyPairId: 'child-1' } },
        },
    ],
    hdIndexOf: () => undefined,
}))

vi.mock('@perawallet/wallet-core-migrate', () => ({
    scrubLegacyPayloadSecrets: (data: {
        hdSeeds: { entropy: { value?: Uint8Array } }[]
    }) => {
        for (const wallet of data.hdSeeds) wallet.entropy.value?.fill(0)
    },
    useMigrationGateStore: (selector: (state: object) => unknown) =>
        selector({ legacyWipeBlock: null, needsMigration: false }),
}))

vi.mock('@hooks/useClipboard', () => ({
    useClipboard: () => ({ copyToClipboard: vi.fn() }),
}))
vi.mock('@utils/shareText', () => ({ shareText: vi.fn() }))

import { useSettingsDeveloperKeystoreDiagnosticsScreen } from '../useSettingsDeveloperKeystoreDiagnosticsScreen'

describe('useSettingsDeveloperKeystoreDiagnosticsScreen', () => {
    beforeEach(() => {
        collectMock.mockResolvedValue({
            masterKey: 'readable',
            records: [],
            flatRecords: [],
            undecodableIds: [],
            ledger: {},
            declined: {},
        })
        migrationMock.hasLegacyData.mockResolvedValue(true)
        migrationMock.getLegacyData.mockResolvedValue({
            accounts: [],
            undecodableAccounts: [],
            hdSeeds: [
                {
                    walletId: 'wallet-1',
                    entropy: readValue(new Uint8Array(32).fill(5)),
                    keys: [{ address: 'ADDRESS1' }],
                },
            ],
        })
    })

    it('reports each account verdict and what the Pera 6 store still holds, without its entropy', async () => {
        const { result } = renderHook(() =>
            useSettingsDeveloperKeystoreDiagnosticsScreen(),
        )

        act(() => result.current.run())
        await waitFor(() => expect(result.current.report).not.toBeNull())

        const report = JSON.parse(result.current.report as string)
        expect(report.accounts[0].verdict).toBe('key-record-missing')
        expect(report.legacy.hdWallets).toEqual([
            {
                walletId: 'wallet-1',
                entropy: 'read (32 B)',
                addresses: ['ADDRESS1'],
            },
        ])
        expect(result.current.summary).toEqual([
            'ADDRESS1 (local/bip39): key-record-missing',
        ])
    })

    it('shows the failure when the keystore cannot be inspected', async () => {
        collectMock.mockRejectedValue(new Error('storage unavailable'))
        const { result } = renderHook(() =>
            useSettingsDeveloperKeystoreDiagnosticsScreen(),
        )

        act(() => result.current.run())

        await waitFor(() =>
            expect(result.current.report).toBe(
                'Diagnostics failed: Error: storage unavailable',
            ),
        )
    })
})
