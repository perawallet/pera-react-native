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

import { beforeEach, describe, it, expect, vi } from 'vitest'
import '../../../__tests__/registerAlgorandAccounts'
import { ALGORAND_CHAIN_ID } from '../../../chain-id'

// Hardware-participant signing reaches into `Address.fromString` for rekey
// detection. The fixture addresses below are not canonical 58-char Algorand
// addresses, so stub it the same way createHardwareStrategy.spec.ts does.
vi.mock('../../../blockchain', async () => {
    const actual = await vi.importActual('../../../blockchain')
    return {
        ...actual,
        Address: {
            fromString: (addr: string) => ({ address: addr }),
        },
    }
})

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    createHardwareWalletRegistry,
    type HardwareWalletTransport,
    type HardwareWalletTransportProvider,
} from '@perawallet/wallet-extension-hardware-wallet'
import {
    DeviceProofError,
    localKeySignerChainAdapters,
    NoLocalParticipantsError,
    plannerChainAdapters,
    type AnalyzedSignableGroup,
    type MultisigSignerInput,
} from '@perawallet/wallet-core-signing'
import {
    algorandLocalKeySignerAdapter,
    algorandPlannerAdapter,
} from '../../adapter'
import { seedAuthority } from '../../../accounts/__tests__/seedAuthority'
import { holdKeys } from '../../../__tests__/heldKeys'
import { signMultisigGroups } from '../signMultisigGroups'
import {
    asUnsignedAlgorandTransaction,
    MAINNET_GENESIS_HASH,
    makeTestAddress,
    makeTestPaymentTx,
    signedAlgorandTransaction,
    testSignature,
} from '../../__tests__/transactions'

beforeEach(() => {
    plannerChainAdapters.reset()
    plannerChainAdapters.register(algorandPlannerAdapter)
    localKeySignerChainAdapters.reset()
    localKeySignerChainAdapters.register(algorandLocalKeySignerAdapter)
})

const MULTISIG_ADDRESS =
    'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM'
const PARTICIPANT_A =
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const PARTICIPANT_B =
    'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'

const makeMultisigAccount = (): WalletAccount =>
    ({
        custody: { kind: 'multisig' },
        chains: {
            [ALGORAND_CHAIN_ID]: {
                address: MULTISIG_ADDRESS,
                native: {
                    family: 'algorand',
                    multisig: {
                        version: 1,
                        threshold: 2,
                        addresses: [PARTICIPANT_A, PARTICIPANT_B],
                    },
                },
            },
        },
    }) as unknown as WalletAccount

const makeAlgo25Account = (address: string, keyPairId = 'key'): WalletAccount =>
    ({
        custody: { kind: 'local', seed: null },
        chains: {
            [ALGORAND_CHAIN_ID]: {
                address,
                keyPairId: holdKeys(keyPairId),
            },
        },
    }) as unknown as WalletAccount

const MOCK_HARDWARE_SIG = new Uint8Array([0xab, 0xcd, 0xef])

const makeMockTransport = (address: string): HardwareWalletTransport => ({
    getAddress: vi.fn().mockResolvedValue({
        address,
        publicKey: new Uint8Array(32),
        accountIndex: 0,
    }),
    signTransaction: vi.fn().mockResolvedValue(MOCK_HARDWARE_SIG),
    disconnect: vi.fn().mockResolvedValue(undefined),
})

const makeMockRegistry = (transport: HardwareWalletTransport) => {
    const provider: HardwareWalletTransportProvider = {
        manufacturer: 'ledger',
        transportType: 'ble',
        scan: () => () => {},
        connect: vi.fn().mockResolvedValue(transport),
        isSupported: vi.fn().mockResolvedValue(true),
    }
    const registry = createHardwareWalletRegistry()
    registry.register(provider)
    return registry
}

const mockTxn = makeTestPaymentTx(makeTestAddress(1), {
    receiver: makeTestAddress(2),
    genesisHash: MAINNET_GENESIS_HASH,
})
const mockGroup = (
    signerAddress: string = MULTISIG_ADDRESS,
): AnalyzedSignableGroup => ({
    data: {
        type: 'transactions',
        transactions: [asUnsignedAlgorandTransaction(mockTxn)],
        chainData: { algorand: { indicesToSign: [0] } },
    },
    source: { type: 'local' },
    signerAddress,
    analysis: {
        totalFees: 0n,
        warnings: [],
        signableAddresses: [],
        riskLevel: 'low',
    },
})

const buildInput = (
    overrides: Partial<MultisigSignerInput> = {},
): MultisigSignerInput => ({
    groups: [mockGroup()],
    allAccounts: [
        makeMultisigAccount(),
        makeAlgo25Account(PARTICIPANT_A, 'key-a'),
        makeAlgo25Account(PARTICIPANT_B, 'key-b'),
    ],
    signTransactions: vi
        .fn()
        .mockResolvedValue([
            signedAlgorandTransaction(mockTxn, testSignature(1)),
        ]),
    signArbitraryData: vi.fn(),
    signAuthData: vi.fn(),
    scope: { chainId: 'algorand', networkId: 'mainnet' },
    ...overrides,
})

describe('signMultisigGroups', () => {
    it('signs in parallel with all local-key participants and returns one combined SigningResult per group', async () => {
        const signTransactions = vi
            .fn()
            .mockResolvedValueOnce([
                signedAlgorandTransaction(mockTxn, testSignature(1)),
            ])
            .mockResolvedValueOnce([
                signedAlgorandTransaction(mockTxn, testSignature(2)),
            ])
        const input = buildInput({ signTransactions })

        const results = await signMultisigGroups(input)

        expect(results).toHaveLength(1)
        const [result] = results
        expect(result.signers).toHaveLength(2)
        expect(result.signers.map(s => s.address).sort()).toEqual([
            PARTICIPANT_A,
            PARTICIPANT_B,
        ])
        for (const signer of result.signers) {
            expect(signer.signatures).toHaveLength(1)
            expect(typeof signer.signatures?.[0]).toBe('string')
        }
        expect(signTransactions).toHaveBeenCalledTimes(2)
    })

    it('signs successfully with a single local-key participant', async () => {
        const signTransactions = vi
            .fn()
            .mockResolvedValue([
                signedAlgorandTransaction(mockTxn, testSignature(42)),
            ])
        const input = buildInput({
            allAccounts: [
                makeMultisigAccount(),
                makeAlgo25Account(PARTICIPANT_A),
                // PARTICIPANT_B not in wallet
            ],
            signTransactions,
        })

        const results = await signMultisigGroups(input)

        expect(results[0].signers).toHaveLength(1)
        expect(results[0].signers[0].address).toBe(PARTICIPANT_A)
        expect(signTransactions).toHaveBeenCalledTimes(1)
    })

    it('throws NoLocalParticipantsError when wallet has no signing-capable participants', async () => {
        const input = buildInput({
            allAccounts: [makeMultisigAccount()], // multisig account only, no participants
            signTransactions: vi.fn(),
        })

        await expect(signMultisigGroups(input)).rejects.toBeInstanceOf(
            NoLocalParticipantsError,
        )
    })

    it('throws when group signerAddress is missing from allAccounts', async () => {
        const input = buildInput({
            allAccounts: [
                makeAlgo25Account(PARTICIPANT_A),
                makeAlgo25Account(PARTICIPANT_B),
                // multisig account itself is missing
            ],
        })

        await expect(signMultisigGroups(input)).rejects.toThrow(
            'Account not found in allAccounts',
        )
    })

    it('propagates errors from participant signing', async () => {
        const signTransactions = vi
            .fn()
            .mockRejectedValue(new Error('KMS unavailable'))
        const input = buildInput({ signTransactions })

        await expect(signMultisigGroups(input)).rejects.toThrow(
            'KMS unavailable',
        )
    })

    it('produces one SigningResult per group when multiple groups are signed', async () => {
        const otherMultisig =
            'NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN'
        const otherParticipant =
            'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

        const allAccounts: WalletAccount[] = [
            makeMultisigAccount(),
            makeAlgo25Account(PARTICIPANT_A),
            makeAlgo25Account(PARTICIPANT_B),
            {
                custody: { kind: 'multisig' },
                chains: {
                    [ALGORAND_CHAIN_ID]: {
                        address: otherMultisig,
                        native: {
                            family: 'algorand',
                            multisig: {
                                version: 1,
                                threshold: 1,
                                addresses: [otherParticipant],
                            },
                        },
                    },
                },
            } as unknown as WalletAccount,
            makeAlgo25Account(otherParticipant),
        ]

        const input = buildInput({
            groups: [mockGroup(MULTISIG_ADDRESS), mockGroup(otherMultisig)],
            allAccounts,
            signTransactions: vi
                .fn()
                .mockResolvedValue([
                    signedAlgorandTransaction(mockTxn, testSignature(7)),
                ]),
        })

        const results = await signMultisigGroups(input)

        expect(results).toHaveLength(2)
        // First group has both PARTICIPANT_A and PARTICIPANT_B signing
        expect(results[0].signers).toHaveLength(2)
        // Second group has only otherParticipant signing
        expect(results[1].signers).toHaveLength(1)
        expect(results[1].signers[0].address).toBe(otherParticipant)
    })

    it('skips hardware participants during propose when a local-key participant is available — Ledger prompt is deferred to per-row Sign in the pending sheet', async () => {
        const ledgerParticipant = {
            custody: {
                kind: 'hardware',
                device: {
                    manufacturer: 'ledger',
                    deviceId: 'device-1',
                    deviceName: 'Nano X',
                    transportType: 'ble',
                },
                accountIndex: 0,
            },
            chains: {
                [ALGORAND_CHAIN_ID]: {
                    address: PARTICIPANT_B,
                },
            },
        } as unknown as WalletAccount

        const transport = makeMockTransport(PARTICIPANT_B)
        const hardwareWalletRegistry = makeMockRegistry(transport)
        const signTransactions = vi
            .fn()
            .mockResolvedValue([
                signedAlgorandTransaction(mockTxn, testSignature(0x42)),
            ])

        const hardwareReadyGroup = mockGroup()

        const input = buildInput({
            groups: [hardwareReadyGroup],
            allAccounts: [
                makeMultisigAccount(),
                makeAlgo25Account(PARTICIPANT_A),
                ledgerParticipant,
            ],
            signTransactions,
            hardwareWalletRegistry,
        })

        const results = await signMultisigGroups(input)

        // Only PARTICIPANT_A (local-key) signs the propose. The Ledger
        // transport must NOT be invoked — the user signs the hardware slot
        // explicitly via the per-row Sign button after propose completes.
        expect(results[0].signers).toHaveLength(1)
        expect(results[0].signers[0].address).toBe(PARTICIPANT_A)
        expect(signTransactions).toHaveBeenCalledTimes(1)
        expect(transport.signTransaction).not.toHaveBeenCalled()
    })

    it('short-circuits to an empty-signers deferred result when only hardware participants exist — propose call is deferred to the per-row Sign in the pending sheet', async () => {
        const ledgerParticipant = {
            custody: {
                kind: 'hardware',
                device: {
                    manufacturer: 'ledger',
                    deviceId: 'device-1',
                    deviceName: 'Nano X',
                    transportType: 'ble',
                },
                accountIndex: 0,
            },
            chains: {
                [ALGORAND_CHAIN_ID]: {
                    address: PARTICIPANT_A,
                },
            },
        } as unknown as WalletAccount

        const transport = makeMockTransport(PARTICIPANT_A)
        const hardwareWalletRegistry = makeMockRegistry(transport)
        const signTransactions = vi.fn()

        const hardwareReadyGroup = mockGroup()

        const input = buildInput({
            groups: [hardwareReadyGroup],
            allAccounts: [makeMultisigAccount(), ledgerParticipant],
            signTransactions,
            hardwareWalletRegistry,
        })

        const results = await signMultisigGroups(input)

        // Empty signers is the defer signal the propose transport uses to
        // create a local draft instead of calling the backend. The raw
        // transaction is carried in signedData.signed so the transport can
        // encode it for the draft.
        expect(results[0].signers).toEqual([])
        expect(results[0].signedData.type).toBe('transactions')
        expect(signTransactions).not.toHaveBeenCalled()
        expect(transport.signTransaction).not.toHaveBeenCalled()
    })

    describe('the check of the proposer', () => {
        const SCOPE = { chainId: 'algorand', networkId: 'mainnet' }
        const SENDER =
            'SSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSS'

        const ledger = (address: string) =>
            ({
                custody: { kind: 'hardware', accountIndex: 0 },
                chains: { [ALGORAND_CHAIN_ID]: { address } },
            }) as unknown as WalletAccount

        it('is awaited before any signature, with the first participant', async () => {
            let pass: () => void = () => undefined
            const ensureKeyProven = vi.fn(
                () =>
                    new Promise<void>(resolve => {
                        pass = resolve
                    }),
            )
            const input = buildInput({ ensureKeyProven })
            // The wallet's own order must not matter.
            input.allAccounts.reverse()

            const signing = signMultisigGroups(input)
            await new Promise(resolve => setImmediate(resolve))
            expect(ensureKeyProven.mock.calls).toEqual([[SCOPE, PARTICIPANT_A]])
            expect(input.signTransactions).not.toHaveBeenCalled()

            pass()
            expect((await signing)[0].signers[0].address).toBe(PARTICIPANT_A)
        })

        it('runs once for several groups with one proposer', async () => {
            const ensureKeyProven = vi.fn().mockResolvedValue(undefined)
            await signMultisigGroups(
                buildInput({
                    ensureKeyProven,
                    groups: [mockGroup(), mockGroup(), mockGroup()],
                }),
            )
            expect(ensureKeyProven).toHaveBeenCalledTimes(1)
        })

        it('signs no group when it fails, and passes its error on', async () => {
            const error = new DeviceProofError('unavailable')
            const input = buildInput({
                ensureKeyProven: vi.fn().mockRejectedValue(error),
                groups: [mockGroup(), mockGroup()],
            })

            await expect(signMultisigGroups(input)).rejects.toBe(error)
            expect(input.signTransactions).not.toHaveBeenCalled()
        })

        it('takes the joint account that a plain sender is rekeyed to', async () => {
            const ensureKeyProven = vi.fn().mockResolvedValue(undefined)
            const input = buildInput({
                ensureKeyProven,
                groups: [mockGroup(SENDER)],
            })
            input.allAccounts.push(makeAlgo25Account(SENDER, 'key-s'))
            seedAuthority(SENDER, MULTISIG_ADDRESS)

            await signMultisigGroups(input)

            expect(ensureKeyProven.mock.calls).toEqual([[SCOPE, PARTICIPANT_A]])
        })

        it('skips a Ledger participant that stands first', async () => {
            const ensureKeyProven = vi.fn().mockResolvedValue(undefined)
            await signMultisigGroups(
                buildInput({
                    ensureKeyProven,
                    allAccounts: [
                        makeMultisigAccount(),
                        ledger(PARTICIPANT_A),
                        makeAlgo25Account(PARTICIPANT_B),
                    ],
                }),
            )
            expect(ensureKeyProven.mock.calls).toEqual([[SCOPE, PARTICIPANT_B]])
        })

        it('does not run for a deferred request', async () => {
            const ensureKeyProven = vi.fn()
            await signMultisigGroups(
                buildInput({
                    ensureKeyProven,
                    allAccounts: [makeMultisigAccount(), ledger(PARTICIPANT_A)],
                }),
            )
            expect(ensureKeyProven).not.toHaveBeenCalled()
        })

        it.each([
            ['no participant', [makeMultisigAccount()]],
            ['no joint account', [makeAlgo25Account(PARTICIPANT_A)]],
        ])('leaves %s to the errors above', async (_, allAccounts) => {
            const ensureKeyProven = vi.fn()
            await expect(
                signMultisigGroups(
                    buildInput({ ensureKeyProven, allAccounts }),
                ),
            ).rejects.toThrow()
            expect(ensureKeyProven).not.toHaveBeenCalled()
        })
    })
})
