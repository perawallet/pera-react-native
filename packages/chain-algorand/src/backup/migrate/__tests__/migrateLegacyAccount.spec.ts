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
import {
    logger,
    readAbsent,
    readFailed,
    readValue,
} from '@perawallet/wallet-core-shared'
import '../../../__tests__/registerAlgorandAccounts'

// Same stub as buildKeylessAccount.spec.ts. Without it, the importActual of
// buildKeylessAccount below loads the real Algorand runtime (algosdk), which
// under CI's coverage instrumentation takes seconds — right at the test timeout.
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    // The accounts barrel installs a network-switch subscription at load.
    useNetworkStore: {
        getState: () => ({ network: 'mainnet' }),
        subscribe: () => () => {},
    },
}))

vi.mock('@perawallet/wallet-core-migrate', () => ({
    addKeylessAccountToStore: vi.fn(account => account),
}))

vi.mock('../buildKeylessAccount', () => ({
    buildWatchAccount: vi.fn(() => ({ kind: 'watch-built' })),
    buildLedgerAccount: vi.fn(() => ({ kind: 'ledger-built' })),
    buildMultiSigAccount: vi.fn(() => ({ kind: 'msig-built' })),
    recordLegacyAuthority: vi.fn(),
}))

vi.mock('../migrateAlgo25Account', () => ({
    migrateAlgo25Account: vi.fn(async () => ({ kind: 'algo25-imported' })),
}))

vi.mock('../migrateHdAccount', () => ({
    migrateHdAccount: vi.fn(async () => ({ kind: 'hd-imported' })),
}))

import type { LegacyAccount } from '@perawallet/wallet-extension-platform'
import {
    migrateLegacyAccount,
    isKeylessLegacyAccount,
    classifyLegacyAccountRoute,
} from '../migrateLegacyAccount'
import { addKeylessAccountToStore } from '@perawallet/wallet-core-migrate'
import {
    buildLedgerAccount,
    buildMultiSigAccount,
    buildWatchAccount,
    recordLegacyAuthority,
} from '../buildKeylessAccount'
import { migrateAlgo25Account } from '../migrateAlgo25Account'
import { migrateHdAccount } from '../migrateHdAccount'
import type { MigrateAccountArgs } from '@perawallet/wallet-core-migrate'
import { accountType } from '../../../accounts/vocabulary'

const buildAccount = (overrides: Partial<LegacyAccount> = {}): LegacyAccount =>
    ({
        address: 'ADDR',
        name: '',
        type: 'standard',
        preferredOrder: 0,
        isBackedUp: true,
        secretKey: readAbsent(),
        hdSeedId: null,
        ledger: null,
        joint: null,
        authAddress: null,
        ...overrides,
    }) as LegacyAccount

const buildArgs = (account: LegacyAccount): MigrateAccountArgs =>
    ({
        account,
        hdSeedsById: new Map(),
        importedHdRoots: new Map(),
        importAccount:
            vi.fn() as unknown as MigrateAccountArgs['importAccount'],
        createHdWalletAccount:
            vi.fn() as unknown as MigrateAccountArgs['createHdWalletAccount'],
        createHDWalletKey:
            vi.fn() as unknown as MigrateAccountArgs['createHDWalletKey'],
        hasSeedWithEntropy:
            vi.fn() as unknown as MigrateAccountArgs['hasSeedWithEntropy'],
    }) as MigrateAccountArgs

beforeEach(() => {
    vi.mocked(addKeylessAccountToStore).mockClear()
    vi.mocked(buildWatchAccount).mockClear()
    vi.mocked(buildLedgerAccount).mockClear()
    vi.mocked(buildMultiSigAccount).mockClear()
    vi.mocked(recordLegacyAuthority).mockClear()
    vi.mocked(migrateAlgo25Account).mockClear()
    vi.mocked(migrateHdAccount).mockClear()
})

describe('migrateLegacyAccount dispatch', () => {
    it('routes watch accounts through buildWatchAccount + store add', async () => {
        const account = buildAccount({ type: 'watch' })

        await migrateLegacyAccount(buildArgs(account))

        expect(buildWatchAccount).toHaveBeenCalledWith(account)
        expect(addKeylessAccountToStore).toHaveBeenCalledWith({
            kind: 'watch-built',
        })
        expect(migrateAlgo25Account).not.toHaveBeenCalled()
        expect(migrateHdAccount).not.toHaveBeenCalled()
        expect(recordLegacyAuthority).toHaveBeenCalledWith(account)
    })

    it('routes multisig (joint != null) before checking ledger/hd/secret', async () => {
        const account = buildAccount({
            joint: {
                threshold: 2,
                version: 1,
                participants: ['P1', 'P2'],
            },
            ledger: null,
            hdSeedId: 'should-be-ignored',
            secretKey: readValue(new Uint8Array(32).fill(1)),
        })

        await migrateLegacyAccount(buildArgs(account))

        expect(buildMultiSigAccount).toHaveBeenCalledWith(account)
        expect(addKeylessAccountToStore).toHaveBeenCalled()
        expect(buildLedgerAccount).not.toHaveBeenCalled()
        expect(migrateHdAccount).not.toHaveBeenCalled()
        expect(migrateAlgo25Account).not.toHaveBeenCalled()
        expect(recordLegacyAuthority).not.toHaveBeenCalled()
    })

    it('routes ledger before hd/algo25 when ledger details exist', async () => {
        const account = buildAccount({
            ledger: {
                bluetoothAddress: 'BT',
                bluetoothName: null,
                positionInLedger: 0,
            },
            hdSeedId: 'should-be-ignored',
        })

        await migrateLegacyAccount(buildArgs(account))

        expect(buildLedgerAccount).toHaveBeenCalledWith(account)
        expect(addKeylessAccountToStore).toHaveBeenCalled()
        expect(recordLegacyAuthority).not.toHaveBeenCalled()
        expect(migrateHdAccount).not.toHaveBeenCalled()
        expect(migrateAlgo25Account).not.toHaveBeenCalled()
    })

    it('routes hd accounts when hdSeedId is set and no keyless flags', async () => {
        const account = buildAccount({ hdSeedId: 'wallet-x' })

        const result = await migrateLegacyAccount(buildArgs(account))

        expect(migrateHdAccount).toHaveBeenCalled()
        expect(result).toEqual({
            account: { kind: 'hd-imported' },
            isDowngradedToWatch: false,
        })
        expect(migrateAlgo25Account).not.toHaveBeenCalled()
    })

    it('routes algo25 when only a non-empty secretKey is present', async () => {
        const account = buildAccount({
            secretKey: readValue(new Uint8Array(32).fill(1)),
        })

        const result = await migrateLegacyAccount(buildArgs(account))

        expect(migrateAlgo25Account).toHaveBeenCalled()
        expect(result).toEqual({
            account: { kind: 'algo25-imported' },
            isDowngradedToWatch: false,
        })
    })

    it('migrates an empty-secretKey account as a watch account instead of dropping it', async () => {
        const account = buildAccount({
            secretKey: readValue(new Uint8Array(0)),
        })

        await migrateLegacyAccount(buildArgs(account))

        expect(buildWatchAccount).toHaveBeenCalledWith(account)
        expect(addKeylessAccountToStore).toHaveBeenCalledWith({
            kind: 'watch-built',
        })
        expect(migrateAlgo25Account).not.toHaveBeenCalled()
    })

    it('migrates a no-signing-material account as a watch account when no branch matches', async () => {
        const account = buildAccount({ address: 'ADDR_BAD' })

        const result = await migrateLegacyAccount(buildArgs(account))

        expect(buildWatchAccount).toHaveBeenCalledWith(account)
        expect(result).toEqual({
            account: { kind: 'watch-built' },
            isDowngradedToWatch: true,
        })
        expect(recordLegacyAuthority).toHaveBeenCalledWith(account)
    })

    it('routes a key that could not be read as it routes a missing one, and names the reason without bytes', async () => {
        const debug = vi.spyOn(logger, 'debug').mockImplementation(() => {})
        const account = buildAccount({
            address: 'ADDR_LOCKED',
            secretKey: readFailed('locked'),
        })

        const result = await migrateLegacyAccount(buildArgs(account))

        expect(result.isDowngradedToWatch).toBe(true)
        expect(migrateAlgo25Account).not.toHaveBeenCalled()
        expect(debug).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
                detail: expect.stringContaining('secretKey=failed: locked'),
            }),
        )
        debug.mockRestore()
    })

    it('flags a downgrade only for the no-signing-material route', async () => {
        const ledger = {
            bluetoothAddress: 'BT',
            bluetoothName: null,
            positionInLedger: 0,
        }
        const joint = { threshold: 2, version: 1, participants: ['P1', 'P2'] }
        const accounts = [
            buildAccount({ type: 'watch' }),
            buildAccount({ joint }),
            buildAccount({ ledger }),
            buildAccount({ hdSeedId: 'wallet-x' }),
            buildAccount({ secretKey: readValue(new Uint8Array(32).fill(1)) }),
            buildAccount({ secretKey: readValue(new Uint8Array(0)) }),
            buildAccount(),
        ]

        const flags = await Promise.all(
            accounts.map(
                async account =>
                    (await migrateLegacyAccount(buildArgs(account)))
                        .isDowngradedToWatch,
            ),
        )

        expect(flags).toEqual([false, false, false, false, false, true, true])
    })
})

describe('isKeylessLegacyAccount', () => {
    it('returns true for watch accounts', () => {
        expect(isKeylessLegacyAccount(buildAccount({ type: 'watch' }))).toBe(
            true,
        )
    })

    it('returns true for joint accounts', () => {
        expect(
            isKeylessLegacyAccount(
                buildAccount({
                    joint: {
                        threshold: 1,
                        version: 1,
                        participants: ['P'],
                    },
                }),
            ),
        ).toBe(true)
    })

    it('returns true for ledger accounts', () => {
        expect(
            isKeylessLegacyAccount(
                buildAccount({
                    ledger: {
                        bluetoothAddress: 'BT',
                        bluetoothName: null,
                        positionInLedger: 0,
                    },
                }),
            ),
        ).toBe(true)
    })

    it('returns false for key-bearing accounts (hd, algo25)', () => {
        expect(isKeylessLegacyAccount(buildAccount({ hdSeedId: 'w' }))).toBe(
            false,
        )
        expect(
            isKeylessLegacyAccount(
                buildAccount({ secretKey: readValue(new Uint8Array(32)) }),
            ),
        ).toBe(false)
    })
})

describe('classifyLegacyAccountRoute', () => {
    it('returns "watch" first', () => {
        expect(
            classifyLegacyAccountRoute(
                buildAccount({
                    type: 'watch',
                    joint: {
                        threshold: 1,
                        version: 1,
                        participants: ['P'],
                    },
                }),
            ),
        ).toBe('watch')
    })

    it('returns "joint" when not watch', () => {
        expect(
            classifyLegacyAccountRoute(
                buildAccount({
                    joint: {
                        threshold: 1,
                        version: 1,
                        participants: ['P'],
                    },
                    ledger: {
                        bluetoothAddress: 'BT',
                        bluetoothName: null,
                        positionInLedger: 0,
                    },
                }),
            ),
        ).toBe('joint')
    })

    it('returns "ledger" when only ledger details are present', () => {
        expect(
            classifyLegacyAccountRoute(
                buildAccount({
                    ledger: {
                        bluetoothAddress: 'BT',
                        bluetoothName: null,
                        positionInLedger: 0,
                    },
                    hdSeedId: 'w',
                }),
            ),
        ).toBe('ledger')
    })

    it('returns "hd" when only hdSeedId is set', () => {
        expect(
            classifyLegacyAccountRoute(buildAccount({ hdSeedId: 'w' })),
        ).toBe('hd')
    })

    it('returns "algo25" when only a non-empty secretKey is present', () => {
        expect(
            classifyLegacyAccountRoute(
                buildAccount({
                    secretKey: readValue(new Uint8Array(32).fill(1)),
                }),
            ),
        ).toBe('algo25')
    })

    it('returns "unroutable" for empty secretKey', () => {
        expect(
            classifyLegacyAccountRoute(
                buildAccount({ secretKey: readValue(new Uint8Array(0)) }),
            ),
        ).toBe('unroutable')
    })

    it('returns "unroutable" when nothing identifies the account', () => {
        expect(classifyLegacyAccountRoute(buildAccount())).toBe('unroutable')
    })
})

// Loaded at module scope: importActual pays the real module-chain load cost,
// which must land in the file's import phase, not inside a 5s test budget.
const { buildWatchAccount: realBuildWatchAccount } = await vi.importActual<
    typeof import('../buildKeylessAccount')
>('../buildKeylessAccount')

describe('migrateLegacyAccount with authAddress', () => {
    it('migrates a keyless account with authAddress as a watch account and records its authority', async () => {
        vi.mocked(buildWatchAccount).mockImplementationOnce(
            realBuildWatchAccount,
        )

        const account = buildAccount({
            type: 'standard',
            secretKey: readAbsent(),
            hdSeedId: null,
            ledger: null,
            joint: null,
            authAddress: 'AUTHADDR',
        })

        const { account: created } = await migrateLegacyAccount(
            buildArgs(account),
        )

        expect(accountType(created)).toBe('watch')
        expect(recordLegacyAuthority).toHaveBeenCalledWith(account)
    })
})
