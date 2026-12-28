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

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { loggerMock } = vi.hoisted(() => ({
    loggerMock: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
    },
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    toError: (e: unknown) => (e instanceof Error ? e : new Error(String(e))),
    logger: loggerMock,
}))

vi.mock('../migrateAuth', () => ({
    migrateAuth: vi.fn(async () => ({
        pinMigrated: true,
        biometricMigrated: true,
        lockoutMigrated: false,
    })),
}))

vi.mock('../migrateContacts', () => ({
    migrateContacts: vi.fn(() => ({ imported: 2, skipped: 1 })),
}))

vi.mock('../migrateDevice', () => ({
    migrateDeviceIdentifiers: vi.fn(() => 2),
}))

vi.mock('../migrateNotifications', () => ({
    migrateNotificationMutes: vi.fn(() => ({ muted: 3 })),
}))

vi.mock('../migratePreferences', () => ({
    migratePreferences: vi.fn(() => 5),
}))

vi.mock('../migratePasskeys', () => ({
    migratePasskeys: vi.fn(async () => ({
        imported: 0,
        skipped: 0,
        failed: 0,
    })),
}))

vi.mock('../migrateSwaps', () => ({
    migrateSwaps: vi.fn(() => 1),
}))

vi.mock('../migrateWalletConnect', () => ({
    migrateWalletConnect: vi.fn(async () => ({ imported: 0, skipped: 0 })),
}))

import {
    readAbsent,
    readFailed,
    readValue,
    type ReadFailureReason,
} from '@perawallet/wallet-core-shared'
import type { LegacyMigrationData } from '@perawallet/wallet-extension-platform'
import {
    runExtrasMigration,
    type ExtrasMigrationOptions,
} from '../runExtrasMigration'
import { migrateAuth } from '../migrateAuth'
import { migrateContacts } from '../migrateContacts'
import { migrateDeviceIdentifiers } from '../migrateDevice'
import { migrateNotificationMutes } from '../migrateNotifications'
import { migratePasskeys } from '../migratePasskeys'
import { migratePreferences } from '../migratePreferences'
import { migrateSwaps } from '../migrateSwaps'
import { migrateWalletConnect } from '../migrateWalletConnect'

const buildData = (
    overrides: Partial<LegacyMigrationData> = {},
): LegacyMigrationData =>
    ({
        schemaVersion: 1,
        sourcePlatform: 'ios' as never,
        preferences: { rawFlags: {} } as never,
        auth: { pin: null } as never,
        accounts: [],
        hdSeeds: [],
        contacts: [],
        notificationFilters: ['MUTED_ADDR'],
        walletConnectV1: [],
        walletConnectV2: [],
        passkeys: [{ credentialId: 'p1' } as never],
        deviceIdentifiers: {} as never,
        tooltipPreferences: {} as never,
        dismissedBanners: { bannerIds: [] },
        ...overrides,
    }) as LegacyMigrationData

const OPTIONS: ExtrasMigrationOptions = { chainId: 'algorand' }

beforeEach(() => {
    vi.mocked(migrateAuth).mockClear()
    vi.mocked(migrateContacts).mockClear()
    vi.mocked(migrateDeviceIdentifiers).mockClear()
    vi.mocked(migrateNotificationMutes).mockClear()
    vi.mocked(migratePasskeys).mockClear()
    vi.mocked(migratePreferences).mockClear()
    vi.mocked(migrateSwaps).mockClear()
    vi.mocked(migrateWalletConnect).mockClear()
    loggerMock.error.mockReset()

    vi.mocked(migrateAuth).mockResolvedValue({
        pinMigrated: true,
        biometricMigrated: true,
        lockoutMigrated: false,
    })
    vi.mocked(migrateContacts).mockReturnValue({ imported: 2, skipped: 1 })
    vi.mocked(migrateNotificationMutes).mockReturnValue({ muted: 3 })
    vi.mocked(migratePasskeys).mockResolvedValue({
        imported: 0,
        skipped: 0,
        failed: 0,
    })
    vi.mocked(migrateWalletConnect).mockResolvedValue({
        imported: 0,
        skipped: 0,
    })
})

describe('runExtrasMigration > happy path', () => {
    it('returns an aggregated all-success result when every step succeeds', async () => {
        const data = buildData()

        const result = await runExtrasMigration(data, OPTIONS)

        expect(result).toEqual({
            preferences: 5,
            swaps: 1,
            deviceIdentifiers: 2,
            contacts: { imported: 2, skipped: 1 },
            notifications: { muted: 3 },
            auth: {
                pinMigrated: true,
                biometricMigrated: true,
                lockoutMigrated: false,
            },
            walletConnect: { imported: 0, skipped: 0 },
            passkeys: { imported: 0, skipped: 0, failed: 0 },
            failed: [],
        })
    })

    it('passes preferences into both migratePreferences and migrateSwaps', async () => {
        const preferences = { rawFlags: {}, marker: 'p' } as never
        await runExtrasMigration(buildData({ preferences }), OPTIONS)

        expect(migratePreferences).toHaveBeenCalledWith(
            preferences,
            OPTIONS.chainId,
            'overwrite',
        )
        expect(migrateSwaps).toHaveBeenCalledWith(preferences, 'overwrite')
    })

    it('only fills defaults for preference steps that already ran once', async () => {
        const preferences = { rawFlags: {}, marker: 'p' } as never
        await runExtrasMigration(buildData({ preferences }), {
            ...OPTIONS,
            rerunSteps: ['preferences', 'swaps'],
        })

        expect(migratePreferences).toHaveBeenCalledWith(
            preferences,
            OPTIONS.chainId,
            'fillDefaults',
        )
        expect(migrateSwaps).toHaveBeenCalledWith(preferences, 'fillDefaults')
    })

    it('passes the legacy payload arrays/objects to their step handlers', async () => {
        const data = buildData()
        await runExtrasMigration(data, OPTIONS)

        expect(migrateDeviceIdentifiers).toHaveBeenCalledWith(
            data.deviceIdentifiers,
        )
        expect(migrateContacts).toHaveBeenCalledWith(data.contacts, false)
        expect(migrateNotificationMutes).toHaveBeenCalledWith(
            data.notificationFilters,
        )
        expect(migrateAuth).toHaveBeenCalledWith(
            data.auth,
            data.preferences,
            data.sourcePlatform,
        )
        expect(migratePasskeys).toHaveBeenCalledWith(data.passkeys, 'algorand')
    })

    it("migrates the chain-scoped steps onto the caller's chain", async () => {
        const data = buildData()
        await runExtrasMigration(data, { chainId: 'ethereum' })

        expect(migratePasskeys).toHaveBeenCalledWith(data.passkeys, 'ethereum')
        expect(migrateWalletConnect).toHaveBeenCalledWith(
            data.walletConnectV1,
            'ethereum',
            { sessionKeys: undefined },
        )
    })
})

describe('runExtrasMigration > step failures', () => {
    it('captures a sync step failure without stopping subsequent steps', async () => {
        vi.mocked(migratePreferences).mockImplementationOnce(() => {
            throw new Error('prefs broke')
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.preferences).toBe(0)
        expect(result.failed).toEqual([
            { step: 'preferences', reason: 'prefs broke' },
        ])
        expect(migrateSwaps).toHaveBeenCalled()
        expect(migrateAuth).toHaveBeenCalled()
        expect(migratePasskeys).toHaveBeenCalled()
    })

    it('captures an async auth step failure', async () => {
        vi.mocked(migrateAuth).mockRejectedValueOnce(new Error('auth broke'))

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.failed).toEqual([{ step: 'auth', reason: 'auth broke' }])
        expect(result.auth.pinMigrated).toBe(false)
        expect(migratePasskeys).toHaveBeenCalled()
    })

    it('coerces non-Error throws via String()', async () => {
        vi.mocked(migrateSwaps).mockImplementationOnce(() => {
            throw 'string failure'
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.failed).toEqual([
            { step: 'swaps', reason: 'string failure' },
        ])
    })

    it('logs every failure via logger.error', async () => {
        vi.mocked(migrateContacts).mockImplementationOnce(() => {
            throw new Error('contacts broke')
        })

        await runExtrasMigration(buildData(), OPTIONS)

        expect(loggerMock.error).toHaveBeenCalledWith(
            'Legacy extras migration failed',
            expect.objectContaining({
                step: 'contacts',
                error: expect.any(Error),
            }),
        )
    })

    it('records multiple failures in order', async () => {
        vi.mocked(migratePreferences).mockImplementationOnce(() => {
            throw new Error('p')
        })
        vi.mocked(migrateContacts).mockImplementationOnce(() => {
            throw new Error('c')
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.failed.map(f => f.step)).toEqual([
            'preferences',
            'contacts',
        ])
    })
})

describe('runExtrasMigration > walletConnect step', () => {
    it('runs the walletConnect step and propagates counts', async () => {
        vi.mocked(migrateWalletConnect).mockResolvedValue({
            imported: 2,
            skipped: 1,
        })

        const sessions: LegacyMigrationData['walletConnectV1'] = [
            {
                id: '42',
                peerMeta: {
                    name: 'Test dApp',
                    url: 'https://example.com',
                    icons: ['https://example.com/icon.png'],
                    description: 'A dApp',
                },
                isConnected: true,
                isSubscribed: true,
                dateTimestampMs: 1_700_000_000_000,
                fallbackBrowserGroupResponse: null,
                connectedAccounts: ['CONNECTED_ADDR'],
                sessionMetaJson: JSON.stringify({
                    bridge: 'https://bridge.walletconnect.org',
                    key: 'handshake-key',
                    topic: 'topic-1',
                    version: '1',
                }),
                clientId: 'client-1',
                peerId: 'peer-1',
                handshakeId: 1_690_000_000_000_001,
                currentKey: 'current-key',
                approvedAccounts: ['APPROVED_ADDR'],
                chainId: 416_002,
            },
        ]
        const data = buildData({ walletConnectV1: sessions })
        const result = await runExtrasMigration(data, OPTIONS)

        expect(vi.mocked(migrateWalletConnect)).toHaveBeenCalledWith(
            sessions,
            'algorand',
            { sessionKeys: undefined },
        )
        expect(result.walletConnect).toEqual({ imported: 2, skipped: 1 })
        expect(result.failed).toEqual([])
    })

    it('forwards the injected session-key store to the walletConnect step', async () => {
        const walletConnectSessionKeys = {
            commit: vi.fn(),
            has: vi.fn(),
            read: vi.fn(),
            remove: vi.fn(),
        }
        const data = buildData()

        await runExtrasMigration(data, {
            ...OPTIONS,
            steps: ['walletConnect'],
            walletConnectSessionKeys,
        })

        expect(vi.mocked(migrateWalletConnect)).toHaveBeenCalledWith(
            data.walletConnectV1,
            'algorand',
            { sessionKeys: walletConnectSessionKeys },
        )
    })

    it('records a walletConnect failure without breaking other steps', async () => {
        vi.mocked(migrateWalletConnect).mockImplementation(() => {
            throw new Error('boom')
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.walletConnect).toEqual({ imported: 0, skipped: 0 })
        expect(result.failed.map(f => f.step)).toContain('walletConnect')
        expect(migratePasskeys).toHaveBeenCalled()
    })
})

describe('runExtrasMigration > passkeys step', () => {
    it('runs the passkeys step and propagates counts', async () => {
        vi.mocked(migratePasskeys).mockResolvedValue({
            imported: 3,
            skipped: 1,
            failed: 0,
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.passkeys).toEqual({ imported: 3, skipped: 1, failed: 0 })
        expect(result.failed).toEqual([])
    })

    it('records a passkeys failure without breaking later steps', async () => {
        vi.mocked(migratePasskeys).mockRejectedValueOnce(new Error('boom'))

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.passkeys).toEqual({ imported: 0, skipped: 0, failed: 0 })
        expect(result.failed.map(f => f.step)).toContain('passkeys')
    })

    it('fails the step when any passkey failed to import, keeping the counts', async () => {
        vi.mocked(migratePasskeys).mockResolvedValue({
            imported: 1,
            skipped: 0,
            failed: 2,
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.passkeys).toEqual({ imported: 1, skipped: 0, failed: 2 })
        expect(result.failed.map(f => f.step)).toEqual(['passkeys'])
    })
})

describe('runExtrasMigration > source reads', () => {
    const failedReads = (
        key: 'contacts' | 'passkeys' | 'walletConnectV1',
        reason: ReadFailureReason = 'locked',
    ) =>
        ({
            reads: {
                contacts: readValue(0),
                passkeys: readValue(0),
                walletConnectV1: readValue(0),
                [key]: readFailed(reason),
            },
        }) as unknown as Partial<LegacyMigrationData>

    it.each([
        ['contacts', 'contacts', migrateContacts],
        ['passkeys', 'passkeys', migratePasskeys],
        ['walletConnectV1', 'walletConnect', migrateWalletConnect],
    ] as const)(
        'fails the %s-backed step without running it when its read failed',
        async (key, step, migrate) => {
            const result = await runExtrasMigration(
                buildData(failedReads(key)),
                OPTIONS,
            )

            expect(result.failed).toEqual([
                {
                    step,
                    reason: 'Pera 6 source could not be read: locked',
                    unread: 'locked',
                },
            ])
            expect(migrate).not.toHaveBeenCalled()
        },
    )

    it.each([
        { reason: 'locked', failed: ['locked'], runs: 0 },
        { reason: 'corrupt', failed: [], runs: 1 },
    ] as const)(
        'retries muted accounts that read $reason only if a later read may work',
        async ({ reason, failed, runs }) => {
            const result = await runExtrasMigration(
                buildData({
                    reads: {
                        android: { notificationFilters: readFailed(reason) },
                    } as never,
                }),
                OPTIONS,
            )

            expect(result.failed.map(failure => failure.unread)).toEqual(failed)
            expect(migrateNotificationMutes).toHaveBeenCalledTimes(runs)
            expect(loggerMock.error).toHaveBeenCalled()
        },
    )

    it.each([
        ['contacts', 'contacts', 'corrupt'],
        ['passkeys', 'passkeys', 'undecryptable'],
        ['walletConnectV1', 'walletConnect', 'corrupt'],
    ] as const)(
        'finishes the %s-backed step when its source can never be read, and names it',
        async (key, step, reason) => {
            const result = await runExtrasMigration(
                buildData(failedReads(key, reason)),
                OPTIONS,
            )

            expect(result.failed).toEqual([])
            expect(result.unrecoverable).toEqual([{ step, reason }])
        },
    )

    it.each([
        ['contacts', 'contacts', migrateContacts],
        ['passkeys', 'passkeys', migratePasskeys],
        ['walletConnectV1', 'walletConnect', migrateWalletConnect],
    ] as const)(
        'finishes the %s-backed step without running it once two earlier runs waited for its read',
        async (key, step, migrate) => {
            const data = () => buildData(failedReads(key, 'unknown'))

            const waiting = await runExtrasMigration(data(), {
                ...OPTIONS,
                readDeferrals: { [step]: 1 },
            })
            const finished = await runExtrasMigration(data(), {
                ...OPTIONS,
                readDeferrals: { [step]: 2 },
            })

            expect(waiting.failed.map(failure => failure.step)).toEqual([step])
            expect(waiting.unrecoverable).toBeUndefined()
            expect(finished.failed).toEqual([])
            expect(finished.unrecoverable).toEqual([
                { step, reason: 'unknown' },
            ])
            expect(migrate).not.toHaveBeenCalled()
        },
    )

    it('fails the auth step as unread when the PIN has to be read again', async () => {
        vi.mocked(migrateAuth).mockResolvedValueOnce({
            pinMigrated: false,
            biometricMigrated: false,
            lockoutMigrated: false,
            unread: 'locked',
        })

        const result = await runExtrasMigration(buildData(), OPTIONS)

        expect(result.failed).toEqual([
            {
                step: 'auth',
                reason: 'Pera 6 source could not be read: locked',
                unread: 'locked',
            },
        ])
    })

    it('gates nothing when the payload carries no read report', async () => {
        const result = await runExtrasMigration(
            buildData({ reads: null }),
            OPTIONS,
        )

        expect(result.failed).toEqual([])
        expect(migratePasskeys).toHaveBeenCalled()
    })

    it('runs a step whose source read as absent', async () => {
        const result = await runExtrasMigration(
            buildData({
                reads: { passkeys: readAbsent() } as never,
            }),
            OPTIONS,
        )

        expect(result.failed).toEqual([])
        expect(migratePasskeys).toHaveBeenCalled()
    })
})

describe('runExtrasMigration > step filtering', () => {
    it('runs only the requested steps when a filter is provided', async () => {
        const data = buildData()
        const result = await runExtrasMigration(data, {
            ...OPTIONS,
            steps: ['deviceIdentifiers'],
        })

        expect(migrateDeviceIdentifiers).toHaveBeenCalledOnce()
        expect(migratePreferences).not.toHaveBeenCalled()
        expect(migrateContacts).not.toHaveBeenCalled()
        expect(result.deviceIdentifiers).toBe(2)
        expect(result.preferences).toBe(0)
    })

    it('runs every step when no filter is provided (back-compat)', async () => {
        const data = buildData()
        await runExtrasMigration(data, OPTIONS)
        expect(migratePreferences).toHaveBeenCalledOnce()
        expect(migrateDeviceIdentifiers).toHaveBeenCalledOnce()
    })
})
