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

/*
 * Integration harness for the interactive signing review sheet.
 *
 * Local (headless) sign requests are driven by the originating screen's own
 * confirmation UI and never mount `SignRequestView`. Interactive sources
 * (WalletConnect / webview / deeplink / multisig-cosign / arc60) surface the
 * review sheet via `SigningOverlays` → `useSignRequestDriver`. This harness
 * mounts `SigningOverlays` and enqueues a sign request so a test can drive the
 * real review UI end-to-end: assert the rendered summary/warnings, slide to
 * confirm, or reject — and observe the request's `approve`/`reject`/`error`
 * callbacks fire.
 *
 * `PWSlideToConfirm` is mocked to a tappable element in vitest.integration-setup
 * (its gesture can't be fired under jsdom), so `confirm()` is a plain click.
 */

import React, { useEffect, useRef } from 'react'
import { createHash } from 'crypto'
import { expect, vi } from 'vitest'
import {
    act,
    fireEvent,
    screen,
    waitFor,
    renderHook,
} from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import {
    Address,
    OnApplicationComplete,
    Transaction,
    TransactionType,
} from 'algosdk'
import {
    useSigningRequest,
    type AuthDataSignRequest,
    type ArbitraryDataSignRequest,
    type PeraArbitraryDataSignResult,
    type SignRequest,
    type TransactionSignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import {
    useKMS,
    type Algo25KeyResult,
    type QuantumKeyResult,
} from '@perawallet/wallet-core-kms'
import {
    buildAccount,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { algorandQuantumDerivation } from '@perawallet/wallet-core-chain-algorand/accounts'
import { toUnsignedAlgorandTransactions } from '@perawallet/wallet-core-chain-algorand/signing'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { usePreferences } from '@perawallet/wallet-core-settings'
import {
    decodeFromBase64,
    encodeToBase64,
} from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { SigningOverlays } from '@modules/signing/shell'
import { createTestQueryClient } from './render'
import { renderWithNavigation } from './renderWithNavigation'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
} from '../__integration__/__fixtures__/onboarding'
import {
    QUANTUM_TEST_ADDRESS,
    QUANTUM_TEST_MNEMONIC_INDICES,
} from '../__integration__/__fixtures__/quantum'

export const REVIEW_SIGNER_ADDRESS = ALGO25_TEST_ADDRESS
export const REVIEW_RECEIVER_ADDRESS = HD_TEST_ADDRESS

const BASE_TX_PARAMS = {
    minFee: 1000n,
    // flatFee so the txn fee equals the passed `fee` exactly (matches the prior
    // behaviour of setting fee directly on the transaction).
    flatFee: true,
    firstValid: 1000n,
    lastValid: 2000n,
    genesisID: 'mainnet-v1.0',
    // Must match the harness's active network (mainnet); the genesis-hash check rejects any txn that doesn't.
    // Re-wrap in a Uint8Array so it's the same realm algosdk's Transaction
    // constructor validates against (base64-js returns a foreign-realm view).
    genesisHash: new Uint8Array(
        decodeFromBase64('wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8='),
    ),
}

/**
 * Mint a real algo25 key in the in-memory keystore from the pinned mnemonic and
 * register the matching account so the signing pipeline can actually sign for
 * it. Returns the account.
 */
export const seedAlgo25Signer = async (): Promise<WalletAccount> => {
    const { result: kms } = renderHook(() => useKMS())
    let keyResult: Algo25KeyResult | null = null
    await act(async () => {
        keyResult = await kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        })
        expect(keyResult).not.toBeNull()
    })
    const account = buildAccount({
        id: 'review-signer',
        name: 'Review Signer',
        custody: { kind: 'local', seed: null },
        chainId: ALGORAND_CHAIN_ID,
        chains: {
            [ALGORAND_CHAIN_ID]: {
                address: ALGO25_TEST_ADDRESS,
                keyPairId: keyResult!.seedKey.id ?? '',
            },
        },
    })
    useAccountsStore.getState().setAccounts([account])
    useAccountsStore.getState().setSelectedAccountId(account.id)
    return account
}

/**
 * Mint a real quantum (Falcon) key from the pinned quantum mnemonic and
 * register the derived quantum account, alongside any accounts already
 * seeded. Returns the account.
 */
export const seedQuantumSigner = async (): Promise<WalletAccount> => {
    const { result: kms } = renderHook(() => useKMS())
    let keyResult: QuantumKeyResult | null = null
    await act(async () => {
        keyResult = await kms.current.createQuantumKey({
            chain: algorandQuantumDerivation,
            mnemonicIndices: QUANTUM_TEST_MNEMONIC_INDICES,
        })
        expect(keyResult).not.toBeNull()
    })
    const account = buildAccount({
        id: 'review-quantum-signer',
        name: 'Quantum Review Signer',
        custody: { kind: 'local', seed: 'quantum' },
        chainId: ALGORAND_CHAIN_ID,
        chains: {
            [ALGORAND_CHAIN_ID]: {
                address: QUANTUM_TEST_ADDRESS,
                keyPairId: keyResult!.signKeyId,
            },
        },
    })
    const store = useAccountsStore.getState()
    store.setAccounts([...store.accounts, account])
    store.setSelectedAccountId(account.id)
    return account
}

export const buildPaymentTransaction = ({
    sender = REVIEW_SIGNER_ADDRESS,
    receiver = REVIEW_RECEIVER_ADDRESS,
    amount = 1_000_000n,
    fee = 1000n,
    closeRemainderTo,
    rekeyTo,
    note,
}: {
    sender?: string
    receiver?: string
    amount?: bigint
    fee?: bigint
    closeRemainderTo?: string
    rekeyTo?: string
    note?: string
} = {}): Transaction =>
    new Transaction({
        type: TransactionType.pay,
        sender: Address.fromString(sender),
        suggestedParams: { ...BASE_TX_PARAMS, fee },
        note: note ? new TextEncoder().encode(note) : undefined,
        ...(rekeyTo ? { rekeyTo: Address.fromString(rekeyTo) } : {}),
        paymentParams: {
            receiver: Address.fromString(receiver),
            amount,
            ...(closeRemainderTo
                ? { closeRemainderTo: Address.fromString(closeRemainderTo) }
                : {}),
        },
    })

export const buildAssetTransferTransaction = ({
    assetId,
    amount,
}: {
    assetId: bigint
    amount: bigint
}): Transaction =>
    new Transaction({
        type: TransactionType.axfer,
        sender: Address.fromString(REVIEW_SIGNER_ADDRESS),
        suggestedParams: { ...BASE_TX_PARAMS, fee: 1000n },
        assetTransferParams: {
            assetIndex: assetId,
            receiver: Address.fromString(REVIEW_RECEIVER_ADDRESS),
            amount,
        },
    })

export const buildApplicationCallTransaction = ({
    sender = REVIEW_SIGNER_ADDRESS,
    note,
}: {
    sender?: string
    note?: string
} = {}): Transaction =>
    new Transaction({
        type: TransactionType.appl,
        sender: Address.fromString(sender),
        suggestedParams: { ...BASE_TX_PARAMS, fee: 1000n },
        note: note ? new TextEncoder().encode(note) : undefined,
        appCallParams: {
            appIndex: 123n,
            onComplete: OnApplicationComplete.NoOpOC,
        },
    })

export const buildKeyRegistrationTransaction = ({
    fee = 1000n,
}: {
    fee?: bigint
} = {}): Transaction =>
    new Transaction({
        type: TransactionType.keyreg,
        sender: Address.fromString(REVIEW_SIGNER_ADDRESS),
        suggestedParams: { ...BASE_TX_PARAMS, fee },
        keyregParams: {},
    })

type CallbackSpies = {
    approve: ReturnType<typeof vi.fn>
    reject: ReturnType<typeof vi.fn>
    error: ReturnType<typeof vi.fn>
}

const makeCallbackSpies = (): CallbackSpies => ({
    approve: vi.fn(async () => {}),
    reject: vi.fn(async () => {}),
    error: vi.fn(async () => {}),
})

export type BuiltRequest<T extends SignRequest> = {
    request: T
} & CallbackSpies

/**
 * Build an interactive transaction sign request (defaults: a single payment
 * from the seeded signer, WalletConnect source, callback transport) with
 * captured approve/reject/error spies.
 */
export const buildTransactionSignRequest = ({
    txs,
    sourceType = 'walletconnect',
    overrides = {},
}: {
    txs?: Transaction[]
    sourceType?: TransactionSignRequest['sourceType']
    overrides?: Partial<UnsignedTransactionSignRequest>
} = {}): BuiltRequest<UnsignedTransactionSignRequest> => {
    const spies = makeCallbackSpies()
    const request: UnsignedTransactionSignRequest = {
        id: `review-tx-${Math.round(Math.random() * 1e9)}`,
        type: 'transactions',
        transport: 'callback',
        sourceType,
        txs: toUnsignedAlgorandTransactions(
            txs ?? [buildPaymentTransaction()],
            getSelectedScope(ALGORAND_CHAIN_ID),
        ),
        approve:
            spies.approve as unknown as UnsignedTransactionSignRequest['approve'],
        reject: spies.reject as unknown as TransactionSignRequest['reject'],
        error: spies.error as unknown as TransactionSignRequest['error'],
        ...overrides,
    }
    return { request, ...spies }
}

/**
 * Build an interactive arbitrary-data (`algo_signData`) sign request.
 */
export const buildArbitraryDataSignRequest = ({
    messages,
    sourceType = 'walletconnect',
    overrides = {},
}: {
    messages?: { signer?: string; data?: string; message?: string }[]
    sourceType?: ArbitraryDataSignRequest['sourceType']
    overrides?: Partial<ArbitraryDataSignRequest>
} = {}): BuiltRequest<ArbitraryDataSignRequest> => {
    const spies = makeCallbackSpies()
    const request: ArbitraryDataSignRequest = {
        id: `review-data-${Math.round(Math.random() * 1e9)}`,
        type: 'arbitrary-data',
        chainId: ALGORAND_CHAIN_ID,
        transport: 'callback',
        sourceType,
        data: (messages ?? [{ message: 'Sign me' }]).map(m => ({
            signer: m.signer ?? REVIEW_SIGNER_ADDRESS,
            data: m.data ?? 'aGVsbG8=', // "hello"
            message: m.message ?? 'Sign me',
            chainId: 416001,
        })),
        approve: spies.approve as unknown as (
            signed: PeraArbitraryDataSignResult[],
        ) => Promise<void>,
        reject: spies.reject as unknown as ArbitraryDataSignRequest['reject'],
        error: spies.error as unknown as ArbitraryDataSignRequest['error'],
        ...overrides,
    }
    return { request, ...spies }
}

/**
 * Build a valid ARC-60 AUTH (SIWA) sign request: a canonical SIWA payload whose
 * `account_address` is the signer, with `authenticatorData[0:32] === sha256(domain)`
 * so it passes host-side validation and signs cleanly. Set `verifiedOrigin` to a
 * host different from `domain` to exercise the origin-mismatch warning.
 */
export const buildArc60SignRequest = ({
    domain = 'arc60.io',
    signer = REVIEW_SIGNER_ADDRESS,
    accountAddress = signer,
    verifiedOrigin,
    sourceType = 'webview',
    overrides = {},
}: {
    domain?: string
    signer?: string
    /** SIWA `account_address`; defaults to `signer` (the un-rekeyed shape). */
    accountAddress?: string
    verifiedOrigin?: string
    sourceType?: AuthDataSignRequest['sourceType']
    overrides?: Partial<AuthDataSignRequest>
} = {}): BuiltRequest<AuthDataSignRequest> => {
    const spies = makeCallbackSpies()

    // Keys inserted in lexicographic order so JSON.stringify yields the RFC-8785
    // canonical form parseSiwa requires (flat ASCII string values only).
    const siwa = {
        account_address: accountAddress,
        chain_id: '283',
        domain,
        nonce: 'nonce-12345',
        type: 'ed25519',
        uri: `https://${domain}`,
        version: '1',
    }
    const jsonString = JSON.stringify(siwa)
    const data = encodeToBase64(new TextEncoder().encode(jsonString))

    const rpIdHash = new Uint8Array(
        createHash('sha256').update(Buffer.from(domain, 'utf8')).digest(),
    )
    const authenticatorData = new Uint8Array(37)
    authenticatorData.set(rpIdHash.subarray(0, 32), 0)

    const request: AuthDataSignRequest = {
        id: `review-arc60-${Math.round(Math.random() * 1e9)}`,
        type: 'auth-data',
        chainId: ALGORAND_CHAIN_ID,
        transport: 'callback',
        sourceType,
        verifiedOrigin,
        authData: { data, signer, domain, authenticatorData },
        metadata: { scope: 1, encoding: 'base64' },
        approve: spies.approve as unknown as (
            signed: PeraArbitraryDataSignResult[],
        ) => Promise<void>,
        reject: spies.reject as unknown as AuthDataSignRequest['reject'],
        error: spies.error as unknown as AuthDataSignRequest['error'],
        ...overrides,
    }
    return { request, ...spies }
}

/**
 * `renderSignReview` enqueues into a persisted store that nothing drains when a
 * test ends, so the review a later test renders is the FIRST request still
 * pending: an earlier test's. Call this in `beforeEach` of every spec that
 * renders more than one review.
 */
export const drainPendingSignRequests = (): void => {
    const client = createTestQueryClient()
    const { result, unmount } = renderHook(() => useSigningRequest(), {
        wrapper: ({ children }) => (
            <QueryClientProvider client={client}>
                {children}
            </QueryClientProvider>
        ),
    })
    act(() => {
        for (const request of [...result.current.pendingSignRequests]) {
            result.current.removeSignRequest(request)
        }
    })
    unmount()
}

/**
 * Mount the signing overlays and enqueue `request` so the interactive review
 * sheet opens. Returns the render result plus `confirm()`/`reject()` helpers.
 * Without `request`, reviews whatever the flow under test already queued.
 */
export const renderSignReview = (request?: SignRequest) => {
    const Host = () => {
        const { addSignRequest } = useSigningRequest()
        const { setPreference } = usePreferences()
        const enqueued = useRef(false)
        useEffect(() => {
            if (enqueued.current) return
            enqueued.current = true
            // Suppress the once-per-device transaction-request FAQ sheet so it
            // doesn't open a competing bottom sheet during the test.
            setPreference('hasSeenTransactionRequestFAQ', true)
            if (request) addSignRequest(request)
        }, [addSignRequest, setPreference])
        return <SigningOverlays />
    }

    const result = renderWithNavigation(Host, 'SignReviewHost')

    return {
        ...result,
        /** Tap the slide-to-confirm control (mocked to a button in tests). */
        confirm: (testID = 'signing-confirm-slide') =>
            fireEvent.click(screen.getByTestId(testID)),
        /** Tap the Cancel button (i18n returns the key as-is in tests). */
        reject: () => fireEvent.click(screen.getByText('common.cancel.label')),
    }
}

// re-export commonly needed bits so test files import from one place
export { screen, waitFor, fireEvent } from '@testing-library/react'
