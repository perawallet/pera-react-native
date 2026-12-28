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

import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    useAccountChainStateStore,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    encodeAlgorandAddress,
    type PeraDisplayableTransaction,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import { useSigningPipeline } from '@perawallet/wallet-core-signing'
import {
    registerAlgorandAccountsAdapter,
    seedAuthority,
} from '@test-utils/algorandAccountsAdapter'
import { useQuantumFeeExplainer } from '../useQuantumFeeExplainer'
import { capabilityState } from '@test-utils/capability-mock'

// Rekey resolution is what these cases exercise, so opt out of the unit
// setup's blanket accounts mock and run against the real store and the real
// signer lookup. `encodeAlgorandAddress` stays mocked (setup-wide) and is
// pointed at the address each authAddr case needs.
vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    useSigningPipeline: vi.fn(),
}))

vi.mock('@hooks/useCapability', async () =>
    (await import('@test-utils/capability-mock')).capabilityHookMock(),
)

const ED25519_SCHEME = {
    curve: 'ed25519',
    algorithm: 'eddsa',
    derivation: 'bip32-ed25519',
} as const
const FALCON_SCHEME = {
    curve: null,
    algorithm: 'falcon-1024',
    derivation: null,
} as const

const QUANTUM_ADDRESS = 'QUANTUM_ADDR'
const STANDARD_ADDRESS = 'STANDARD_ADDR'
const FOREIGN_ADDRESS = 'FOREIGN_ADDR'

const quantumAccount = (authority?: string): WalletAccount => {
    if (authority) seedAuthority(QUANTUM_ADDRESS, authority)
    return {
        id: 'quantum-id',
        custody: { kind: 'local', seed: 'quantum' },
        chains: {
            algorand: { address: QUANTUM_ADDRESS, keyPairId: 'quantum-key' },
        },
        name: 'Quantum',
    } as WalletAccount
}

const standardAccount = (authority?: string): WalletAccount => {
    if (authority) seedAuthority(STANDARD_ADDRESS, authority)
    return {
        id: 'standard-id',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: { address: STANDARD_ADDRESS, keyPairId: 'standard-key' },
        },
        name: 'Standard',
    } as WalletAccount
}

const buildTransaction = (
    overrides: Partial<PeraDisplayableTransaction> = {},
): PeraDisplayableTransaction =>
    ({
        sender: QUANTUM_ADDRESS,
        ...overrides,
    }) as PeraDisplayableTransaction

describe('useQuantumFeeExplainer', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        registerAlgorandAccountsAdapter()
        useAccountChainStateStore.getState().resetState()
        capabilityState.reset()
        ;(useSigningPipeline as Mock).mockReturnValue({ resolved: null })
        useAccountsStore.getState().setAccounts([])
    })

    it('returns true for a single-tx quantum signer', () => {
        useAccountsStore.getState().setAccounts([quantumAccount()])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(buildTransaction()),
        )

        expect(result.current.isQuantumFee).toBe(true)
    })

    it('returns false for a single-tx standard signer', () => {
        useAccountsStore.getState().setAccounts([standardAccount()])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(
                buildTransaction({ sender: STANDARD_ADDRESS }),
            ),
        )

        expect(result.current.isQuantumFee).toBe(false)
    })

    it('resolves the ARC-0001 authAddr override to a quantum account', () => {
        useAccountsStore
            .getState()
            .setAccounts([quantumAccount(), standardAccount()])
        const publicKey = new Uint8Array([1, 2, 3])
        ;(encodeAlgorandAddress as Mock).mockReturnValue(QUANTUM_ADDRESS)

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(
                buildTransaction({
                    sender: STANDARD_ADDRESS,
                    authAddr: { publicKey },
                } as Partial<PeraDisplayableTransaction>),
            ),
        )

        expect(encodeAlgorandAddress).toHaveBeenCalledWith(publicKey)
        expect(result.current.isQuantumFee).toBe(true)
    })

    it('returns false when a quantum sender is rekeyed to a standard account', () => {
        useAccountsStore
            .getState()
            .setAccounts([quantumAccount(STANDARD_ADDRESS), standardAccount()])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(buildTransaction()),
        )

        expect(result.current.isQuantumFee).toBe(false)
    })

    it('returns true when a standard sender is rekeyed to a quantum account', () => {
        useAccountsStore
            .getState()
            .setAccounts([standardAccount(QUANTUM_ADDRESS), quantumAccount()])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(
                buildTransaction({ sender: STANDARD_ADDRESS }),
            ),
        )

        expect(result.current.isQuantumFee).toBe(true)
    })

    it('returns false when the rekey target is not a local account', () => {
        useAccountsStore
            .getState()
            .setAccounts([quantumAccount(FOREIGN_ADDRESS)])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(buildTransaction()),
        )

        expect(result.current.isQuantumFee).toBe(false)
    })

    // The pipeline's own credentials: a named signer's group is keyed to its
    // own key, so a rekey to a quantum account doesn't make its fee quantum.
    it('returns true for a group total signed by a quantum key', () => {
        ;(useSigningPipeline as Mock).mockReturnValue({
            resolved: {
                groupSigners: new Map([
                    [
                        QUANTUM_ADDRESS,
                        { custody: 'local', scheme: FALCON_SCHEME },
                    ],
                ]),
            },
        })

        const { result } = renderHook(() => useQuantumFeeExplainer())

        expect(result.current.isQuantumFee).toBe(true)
    })

    it('returns false for a group total signed only by ed25519 keys', () => {
        ;(useSigningPipeline as Mock).mockReturnValue({
            resolved: {
                groupSigners: new Map([
                    [
                        STANDARD_ADDRESS,
                        { custody: 'local', scheme: ED25519_SCHEME },
                    ],
                ]),
            },
        })

        const { result } = renderHook(() => useQuantumFeeExplainer())

        expect(result.current.isQuantumFee).toBe(false)
    })

    it('returns false for a group total whose named signer is rekeyed to a quantum account', () => {
        useAccountsStore
            .getState()
            .setAccounts([standardAccount(QUANTUM_ADDRESS), quantumAccount()])
        ;(useSigningPipeline as Mock).mockReturnValue({
            resolved: {
                signerAccount: standardAccount(QUANTUM_ADDRESS),
                groupSigners: new Map([
                    [
                        `${STANDARD_ADDRESS}#signer`,
                        { custody: 'local', scheme: ED25519_SCHEME },
                    ],
                ]),
            },
        })

        const { result } = renderHook(() => useQuantumFeeExplainer())

        expect(result.current.isQuantumFee).toBe(false)
    })

    // ARC-0001: a named authAddr signs with its own key, never its rekey.
    it('returns false when a named authAddr is rekeyed to a quantum account', () => {
        useAccountsStore
            .getState()
            .setAccounts([standardAccount(QUANTUM_ADDRESS), quantumAccount()])
        ;(encodeAlgorandAddress as Mock).mockReturnValue(STANDARD_ADDRESS)

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(
                buildTransaction({
                    sender: FOREIGN_ADDRESS,
                    authAddr: { publicKey: new Uint8Array([1]) },
                } as Partial<PeraDisplayableTransaction>),
            ),
        )

        expect(result.current.isQuantumFee).toBe(false)
    })

    // It still resolves as a signer: its key on another chain counts.
    it('returns false for quantum custody with no key on Algorand', () => {
        useAccountsStore.getState().setAccounts([
            {
                ...quantumAccount(),
                chains: {
                    algorand: { address: QUANTUM_ADDRESS },
                    other: { address: 'OTHER', keyPairId: 'other-key' },
                },
            } as WalletAccount,
        ])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(buildTransaction()),
        )

        expect(result.current.isQuantumFee).toBe(false)
    })

    it('still explains the premium an existing quantum account pays after quantumAccounts is switched off', () => {
        capabilityState.turnOff('quantumAccounts')
        useAccountsStore.getState().setAccounts([quantumAccount()])

        const { result } = renderHook(() =>
            useQuantumFeeExplainer(buildTransaction()),
        )

        expect(result.current.isQuantumFee).toBe(true)
    })
})
