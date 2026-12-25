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

import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { type WalletAccount } from '@perawallet/wallet-core-accounts'

const mockGetKey = vi.fn()

vi.mock('@perawallet/wallet-core-kms', () => ({
    useKMS: () => ({ getKey: mockGetKey }),
    FALCON_CHILD_KEY_TYPE: 'falcon-1024',
    PQ_DERIVATION_CANONICAL: 'pqk1',
    SeedScheme: { Bip39: 'bip39', Algo25: 'algo25', Quantum: 'quantum' },
}))

const mockUseDelegatedAddressesQuery = vi.fn()

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useDelegatedAddressesQuery: () => mockUseDelegatedAddressesQuery(),
    }
})

import { useLegacyQuantumNotice } from '../useLegacyQuantumNotice'

const LEGACY_ACCOUNT: WalletAccount = {
    id: 'legacy-account-1',
    name: '',
    custody: { kind: 'local', seed: 'quantum' },
    chains: {
        algorand: { address: 'LEGACYADDRESS', keyPairId: 'seed-1-quantum' },
    },
}

const CANONICAL_ACCOUNT: WalletAccount = {
    id: 'canonical-account-1',
    name: '',
    custody: { kind: 'local', seed: 'quantum' },
    chains: {
        algorand: {
            address: 'CANONICALADDRESS',
            keyPairId: 'seed-2-quantum-pqk1',
        },
    },
}

const NO_LOOKUP_RESULT = {
    delegatedAddresses: [] as string[],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
}

describe('useLegacyQuantumNotice', () => {
    beforeEach(() => {
        mockGetKey.mockReset()
        mockUseDelegatedAddressesQuery.mockReset()
        mockUseDelegatedAddressesQuery.mockReturnValue(NO_LOOKUP_RESULT)
    })

    test('shows the marker for a legacy account', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'legacy' },
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.isLegacyQuantumAccount).toBe(true)
    })

    test('never shows for a canonical account', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'pqk1' },
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(CANONICAL_ACCOUNT),
        )

        expect(result.current.isLegacyQuantumAccount).toBe(false)
    })

    // Fail closed: a child a migration failed to stamp must still read as
    // legacy, not silently as canonical.
    test('shows the marker when the derivation marker is undefined', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: {},
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.isLegacyQuantumAccount).toBe(true)
    })

    test('uses the dependent-aware copy when an account is rekeyed to this address', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'legacy' },
        })
        mockUseDelegatedAddressesQuery.mockReturnValue({
            delegatedAddresses: ['SOME_DEPENDENT_ADDRESS'],
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.shouldUseDependentAwareCopy).toBe(true)
    })

    test('falls back to the dependent-aware copy when the auth-addr lookup fails', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'legacy' },
        })
        mockUseDelegatedAddressesQuery.mockReturnValue({
            delegatedAddresses: undefined,
            isLoading: false,
            isError: true,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.shouldUseDependentAwareCopy).toBe(true)
    })

    test('uses the dependent-aware copy while the lookup is still loading', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'legacy' },
        })
        mockUseDelegatedAddressesQuery.mockReturnValue({
            delegatedAddresses: undefined,
            isLoading: true,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.shouldUseDependentAwareCopy).toBe(true)
    })

    test('uses the dependent-aware copy while the lookup is paused offline', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'legacy' },
        })
        mockUseDelegatedAddressesQuery.mockReturnValue({
            delegatedAddresses: undefined,
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.shouldUseDependentAwareCopy).toBe(true)
    })

    test('uses the plain copy once the lookup proves no dependents', () => {
        mockGetKey.mockReturnValue({
            type: 'falcon-1024',
            metadata: { pqDerivation: 'legacy' },
        })

        const { result } = renderHook(() =>
            useLegacyQuantumNotice(LEGACY_ACCOUNT),
        )

        expect(result.current.shouldUseDependentAwareCopy).toBe(false)
    })
})
