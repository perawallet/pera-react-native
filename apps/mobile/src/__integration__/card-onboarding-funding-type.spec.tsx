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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    act,
    fireEvent,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react'
import { ABIType } from 'algosdk'
import { http, HttpResponse } from 'msw'
import { View } from 'react-native'

// The card chain ids are empty in the test env, and AutoDraw fails closed
// without them — supply them so the LSig leg runs. A Killswitch id of '0'
// satisfies that check while the adapter treats the switch as NOT configured,
// so enabling only registers the LSig (the leg this test covers) and skips the
// on-chain Killswitch enable, which has no MSW mocks here.
//
// The AutoDraw pins are deliberately empty in source until the compiled
// artifacts are committed, so the compile fails closed for every network.
// Pinning the bundled template and the MSW compile result (`BoEB`, `int 1`)
// stands in for a pinned build; the guard itself is unit-tested in
// packages/chain-algorand/src/card/escrow/__tests__/lsig.spec.ts.
vi.mock('@perawallet/wallet-core-config', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-config')
    >('@perawallet/wallet-core-config')
    const { AUTODRAW_TEAL_TEMPLATE } = await vi.importActual<
        typeof import('@packages/chain-algorand/src/card/escrow/autodraw-teal')
    >('@packages/chain-algorand/src/card/escrow/autodraw-teal')
    const { sha256 } = await import('@noble/hashes/sha2.js')
    const { bytesToHex } = await import('@noble/hashes/utils.js')
    return {
        ...actual,
        config: {
            ...actual.config,
            mainnetCardW3CardAppId: '111',
            mainnetCardKillswitchAppId: '0',
            cardAutoDrawTemplateHash: bytesToHex(
                sha256(new TextEncoder().encode(AUTODRAW_TEAL_TEMPLATE)),
            ),
            // sha256 of the MSW compile result.
            mainnetCardAutoDrawProgramHash:
                '08b37ef1ea5c33d6370364744b2ca8c109da5a1a77aec0ee779b5a2a6b78a240',
        },
    }
})

// The ARC-60 ownership-proof signer stays REAL and runs through the actual
// review overlay: it's imported by relative path inside packages/signing's own
// actor lifecycle, so a barrel mock never reaches it, and it needs a genuinely
// KMS-backed key.
//
// The LSig delegation signer IS consumed via the barrel, so stubbing it is both
// valid and necessary — its junk bytes would otherwise fail
// `encodeProgramAccount`'s signature check, which is stubbed too.
vi.mock('@perawallet/wallet-core-signing', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-signing')),
    useProgramSigner: () => ({
        signProgram: vi.fn(async () => new Uint8Array([8, 8, 8])),
    }),
    encodeProgramAccount: () => new Uint8Array([9, 9, 9]),
}))

// __DEV__ is false in the test env, so the kill-switch would default off (and
// migrate the Auto default to Manual). Force it on for the Auto flow; a
// dedicated test flips it off to cover the coming-soon / migration path.
const { autoFunding } = vi.hoisted(() => ({ autoFunding: { enabled: true } }))
vi.mock('@hooks/useIsCardAutoFundingEnabled', () => ({
    useIsCardAutoFundingEnabled: () => autoFunding.enabled,
}))

// The consent + PIN gate is unit-tested in useAuthorizeCardDelegation.spec;
// pass through here so this test stays focused on the creation wire.
vi.mock('@modules/card/hooks', async () => {
    const { passThroughAuthorizeDelegation } =
        await import('@test-utils/cardDelegation')
    return {
        ...(await vi.importActual<object>('@modules/card/hooks')),
        useAuthorizeCardDelegation: () => ({
            authorizeDelegation: passThroughAuthorizeDelegation,
        }),
    }
})

// Manual funding gates only on PIN; skip the PIN sheet here (unit-tested in
// useRequirePinVerification.spec).
vi.mock('@modules/security', async () => ({
    ...(await vi.importActual<object>('@modules/security')),
    useRequirePinVerification: () => ({
        requirePinVerification: vi.fn(async () => true),
    }),
}))

import {
    useAccountsStore,
    type HardwareWalletAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    clearCardSession,
    FundingType,
    OnboardingStep,
    setCardSession,
    useCardStore,
} from '@perawallet/wallet-core-card'
import {
    mockCreateCard,
    mockGetCardStatus,
    mockGetUser,
    mockGetDelegationToken,
} from '@perawallet/wallet-core-card/test-handlers'
import {
    mockAlgodTealCompile,
    mockPostAlgorandDelegationApproval,
    mockPostAutoDrawDelegation,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { useAppIntegrityStore } from '@perawallet/wallet-core-app-integrity'
import { useKMS, type Algo25KeyResult } from '@perawallet/wallet-core-kms'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { CardOnboardingStatusScreen } from '@modules/card/screens/CardOnboardingStatusScreen'
import { CardOnOtherAccountScreen } from '@modules/card/screens/CardOnOtherAccountScreen'
import { CardCreateSigningScreen } from '@modules/card/screens/CardCreateSigningScreen'
import { CardAutoFundingSigningScreen } from '@modules/card/screens/CardAutoFundingSigningScreen'
import { SigningOverlays } from '@modules/signing/shell'
import {
    findEnabledByTestId,
    isElementDisabled,
    waitPastDoublePressGuard,
} from '@test-utils/rnw'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
} from './__fixtures__/onboarding'

const CARD_SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const FUNDING_ADDRESS = ALGO25_TEST_ADDRESS
const LEDGER_ADDRESS = HD_TEST_ADDRESS
const BAANX_USER_ID = 'mock-baanx-user-id'
const ELSEWHERE_CARD_ADDRESS =
    'YHHOHURTKJF7VK6UAETAACBGAK3E4XZ4U3HTX7WACDKJCVBWTNCFBAWFRQ'
const ELSEWHERE_OWNER_ADDRESS =
    '6LZGPL2AMVFL537W47DY5WBELKLHTKJ3O3E24W7XHFBICJILDT454CUV2Q'
const ESCROW_CARD_ADDRESS =
    'BEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEURVP5F4'
const RESTORED_CARD_ADDRESS =
    'A4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DVZ36IB4'

const mockCardBox = (ownerAddress: string, cardAddress: string) =>
    http.get('*/v2/applications/:appId/box', () =>
        HttpResponse.json({
            name: '',
            round: 1,
            value: Buffer.from(
                ABIType.from('(address,address,uint64,uint64)').encode([
                    ownerAddress,
                    cardAddress,
                    0n,
                    0n,
                ]),
            ).toString('base64'),
        }),
    )

const LEDGER_ACCOUNT: HardwareWalletAccount = {
    id: 'hw-ledger-1',
    name: '',
    custody: {
        kind: 'hardware',
        device: {
            manufacturer: 'ledger',
            deviceId: 'test-device-id',
            deviceName: 'Ledger Nano X',
            transportType: 'ble',
        },
        accountIndex: 0,
    },
    chains: { algorand: { address: LEDGER_ADDRESS } },
}

let FUNDING_ACCOUNT: WalletAccount = {
    id: 'funding-account',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: FUNDING_ADDRESS } },
    name: 'Main Account',
}

// The ARC-60 ownership proof (Step 1) is signed for real through the
// interactive review overlay, so the account needs a KMS-backed key —
// mints one from the pinned test mnemonic, mirroring sign-arc60.spec.tsx.
const seedFundingSigner = async (): Promise<void> => {
    resetTestKeystore()
    const { result: kms } = renderHook(() => useKMS())
    let keyResult: Algo25KeyResult | null = null
    await act(async () => {
        keyResult = await kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        })
        expect(keyResult).not.toBeNull()
    })
    FUNDING_ACCOUNT = {
        ...FUNDING_ACCOUNT,
        chains: {
            algorand: {
                address: FUNDING_ADDRESS,
                keyPairId: keyResult!.seedKey.id ?? '',
            },
        },
    }
}

// The checklist plus the real downstream signing screens, and a stub Home tab
// so the terminal `finish()` resolves without a registered tab navigator.
//
// `signOwnership`'s request is an INTERACTIVE_SOURCES source, so it resolves
// only once SigningOverlays — mounted here in a sibling render tree sharing the
// same global signing store — renders the review sheet and its slide is tapped.
const TabBarStub = () => <View testID='card-status-home-stub' />

const renderStatus = () => {
    renderWithNavigation(() => <SigningOverlays />, 'CardSigningOverlaysHost')
    return renderWithNavigation(
        CardOnboardingStatusScreen,
        'CardOnboardingStatus',
        {
            additionalScreens: [
                { name: 'TabBar', component: TabBarStub },
                {
                    name: 'CardOnOtherAccount',
                    component: CardOnOtherAccountScreen,
                },
                {
                    name: 'CardOnboardingSigning',
                    component: CardCreateSigningScreen,
                },
                {
                    name: 'CardOnboardingAutoFundingSigning',
                    component: CardAutoFundingSigningScreen,
                },
            ],
        },
    )
}

const confirmArc60Signing = async () => {
    fireEvent.click(await screen.findByTestId('arc60-confirm-slide'))
}

// Card creation resolves the Baanx user and a single-use delegation token
// first: the create call carries the user id so the backend can link the
// funding address, and the ownership proof must embed the token's nonce.
const mockCardCreationPrereqs = () =>
    server.use(
        mockGetUser({
            response: { id: BAANX_USER_ID, verificationState: 'VERIFIED' },
        }),
        mockGetDelegationToken(),
    )

const mockOnboardingDetails = (verificationState: string) =>
    server.use(
        http.get('*/v1/auth/register', () =>
            HttpResponse.json(
                { id: 'mock-onboarding-id', verificationState },
                { status: 200 },
            ),
        ),
    )

describe('Flow: Card onboarding — select funding type', () => {
    beforeEach(async () => {
        await seedFundingSigner()
        const store = useCardStore.getState()
        store.resetState()
        store.setOnboardingId('mock-onboarding-id')
        // Registration done, signed in and verified, with a funding source
        // linked → the funding-type step is the active (final) one.
        store.setOnboardingStep(OnboardingStep.Completed)
        await setCardSession(
            {
                accessToken: 'test-access-token',
                refreshToken: '',
            },
            CARD_SCOPE,
        )
        store.setConnectedFundingSourceAddress(FUNDING_ADDRESS)
        useAccountsStore.getState().setAccounts([FUNDING_ACCOUNT])
        mockOnboardingDetails('VERIFIED')
        mockCardCreationPrereqs()
        // No card yet. Answered here so the signed-in "card on another
        // account" lookup settles at once instead of after its retries.
        server.use(
            http.get('*/v1/card/status', () =>
                HttpResponse.json({ message: 'Not found' }, { status: 404 }),
            ),
        )
        autoFunding.enabled = true
        useAppIntegrityStore.getState().setRegistration({
            integrityToken: 'TEST_INTEGRITY_TOKEN',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            keyId: 'key',
            deviceInstallationId: 'device',
        })
    })
    afterEach(async () => {
        useAccountsStore.getState().setAccounts([])
        useAppIntegrityStore.getState().resetState()
        await clearCardSession(CARD_SCOPE)
    })

    it('Given funds are connected, then both funding-type options and the Create button show', async () => {
        renderStatus()

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-funding-type-auto'),
            ).toBeTruthy(),
        )
        expect(
            screen.getByTestId('card-onboarding-status-funding-type-manual'),
        ).toBeTruthy()
        expect(
            screen.getByTestId('card-onboarding-status-create-card'),
        ).toBeTruthy()
    })

    it('Given Manual is picked, when Create Pera Card is pressed, then the card is created, approved, and Manual persists', async () => {
        let createBody: Record<string, unknown> | null = null
        let approvalBody: Record<string, unknown> | null = null
        server.use(
            mockCreateCard({
                cardAddress: ESCROW_CARD_ADDRESS,
                txId: 'TX1',
                onRequest: body => {
                    createBody = body
                },
            }),
            mockCardBox(FUNDING_ADDRESS, ESCROW_CARD_ADDRESS),
            mockPostAlgorandDelegationApproval({
                onRequest: body => {
                    approvalBody = body
                },
            }),
        )

        renderStatus()

        fireEvent.click(
            await screen.findByTestId(
                'card-onboarding-status-funding-type-manual',
            ),
        )
        fireEvent.click(
            screen.getByTestId('card-onboarding-status-create-card'),
        )
        await screen.findByTestId('card-create-signing-proceed')
        expect(
            screen.queryByTestId('card-create-signing-standing-authority'),
        ).toBeNull()
        fireEvent.click(screen.getByTestId('card-create-signing-proceed'))
        await confirmArc60Signing()

        await waitFor(() => expect(approvalBody).not.toBeNull())
        // The create call carries the Baanx user id so the backend links the
        // funding address — without it, creation 404s BAANX_ACCOUNT_NOT_FOUND.
        expect(createBody).toEqual(
            expect.objectContaining({
                address: FUNDING_ADDRESS,
                baanx_user_id: BAANX_USER_ID,
                currency: 'usdc',
            }),
        )
        // Baanx registers `address` as the delegated wallet, so it must be the
        // card: delegator-lsig 403s otherwise. The funder is proven by sigData,
        // whose nonce Baanx also matches against the single-use token.
        expect(approvalBody).toEqual(
            expect.objectContaining({
                address: ESCROW_CARD_ADDRESS,
                network: 'algorand',
                currency: 'usdc',
                amount: '0',
                txHash: 'TX1',
                token: 'test-delegation-token',
            }),
        )
        // The same ARC-60 proof is reused for both calls, under Baanx's names.
        expect(approvalBody).toEqual(
            expect.objectContaining({
                sigData: (createBody as unknown as Record<string, unknown>)
                    .signData,
                sigHash: (createBody as unknown as Record<string, unknown>)
                    .signature,
            }),
        )
        expect(approvalBody).not.toHaveProperty('signData')
        expect(approvalBody).not.toHaveProperty('signature')
        await waitFor(() =>
            expect(useCardStore.getState().selectedFundingType).toBe(
                FundingType.Manual,
            ),
        )
        expect(useCardStore.getState().escrowCardAddress).toBe(
            ESCROW_CARD_ADDRESS,
        )
        expect(useCardStore.getState().escrowCardTxId).toBe('TX1')
        expect(useCardStore.getState().escrowCardApproved).toBe(true)
    })

    it('Given Auto is selected, when Create Pera Card is pressed, then creation, approval, and the LSig all post', async () => {
        let approvalBody: Record<string, unknown> | null = null
        let lsigBody: Record<string, unknown> | null = null
        server.use(
            mockAlgodTealCompile(),
            mockCreateCard({ cardAddress: ESCROW_CARD_ADDRESS, txId: 'TX1' }),
            mockCardBox(FUNDING_ADDRESS, ESCROW_CARD_ADDRESS),
            mockPostAlgorandDelegationApproval({
                onRequest: body => {
                    approvalBody = body
                },
            }),
            mockPostAutoDrawDelegation({
                onRequest: body => {
                    lsigBody = body
                },
            }),
        )

        renderStatus()

        // Auto is the default selection — go straight to Create.
        fireEvent.click(
            await screen.findByTestId('card-onboarding-status-create-card'),
        )
        expect(
            await screen.findByTestId('card-create-signing-standing-authority'),
        ).toBeTruthy()
        fireEvent.click(
            await screen.findByTestId('card-create-signing-proceed'),
        )
        await confirmArc60Signing()

        // Sign + create + approve land on the 'authorize' step; a second
        // Proceed tap navigates to the LSig approval screen.
        await waitFor(() => expect(approvalBody).not.toBeNull())
        await findEnabledByTestId('card-create-signing-proceed')
        await waitPastDoublePressGuard()
        fireEvent.click(screen.getByTestId('card-create-signing-proceed'))
        fireEvent.click(
            await screen.findByTestId('card-auto-funding-signing-confirm'),
        )

        await waitFor(() => expect(lsigBody).not.toBeNull())
        expect(approvalBody).toEqual(
            expect.objectContaining({
                txHash: 'TX1',
                token: 'test-delegation-token',
            }),
        )
        expect(lsigBody).toEqual(
            expect.objectContaining({
                delegatorAddress: FUNDING_ADDRESS,
                cardAddress: ESCROW_CARD_ADDRESS,
                currency: 'usdc',
                blockchain: 'algorand',
            }),
        )
        await waitFor(() =>
            expect(useCardStore.getState().selectedFundingType).toBe(
                FundingType.Auto,
            ),
        )
    })

    it('Given card creation fails, when Create Pera Card is pressed, then nothing is persisted', async () => {
        server.use(mockAlgodTealCompile(), mockCreateCard({ status: 500 }))

        renderStatus()

        fireEvent.click(
            await screen.findByTestId('card-onboarding-status-create-card'),
        )
        fireEvent.click(
            await screen.findByTestId('card-create-signing-proceed'),
        )
        await confirmArc60Signing()

        // The error is shown and the flow stays on the same step so Proceed
        // can retry — no navigation past it, no persistence.
        await waitFor(() =>
            expect(screen.getByTestId('card-create-signing')).toBeTruthy(),
        )
        expect(useCardStore.getState().selectedFundingType).toBeNull()
        expect(useCardStore.getState().escrowCardAddress).toBeNull()
    })

    it('Given the approval call fails after creation, then the card persists unapproved and no funding type is set', async () => {
        server.use(
            mockAlgodTealCompile(),
            mockCreateCard({ cardAddress: ESCROW_CARD_ADDRESS, txId: 'TX1' }),
            mockCardBox(FUNDING_ADDRESS, ESCROW_CARD_ADDRESS),
            mockPostAlgorandDelegationApproval({ status: 500 }),
        )

        renderStatus()

        fireEvent.click(
            await screen.findByTestId(
                'card-onboarding-status-funding-type-manual',
            ),
        )
        fireEvent.click(
            screen.getByTestId('card-onboarding-status-create-card'),
        )
        fireEvent.click(
            await screen.findByTestId('card-create-signing-proceed'),
        )
        await confirmArc60Signing()

        // The card was created (on-chain, via the backend) and persisted
        // even though the Baanx approval call failed.
        await waitFor(() =>
            expect(useCardStore.getState().escrowCardAddress).toBe(
                ESCROW_CARD_ADDRESS,
            ),
        )
        expect(useCardStore.getState().escrowCardApproved).toBe(false)
        expect(useCardStore.getState().selectedFundingType).toBeNull()
    })

    it('Given the LSig leg fails after creation, when the user cancels, then the card persists approved and Auto degrades to Manual', async () => {
        server.use(
            mockAlgodTealCompile(),
            mockCreateCard({ cardAddress: ESCROW_CARD_ADDRESS, txId: 'TX1' }),
            mockCardBox(FUNDING_ADDRESS, ESCROW_CARD_ADDRESS),
            mockPostAlgorandDelegationApproval(),
            mockPostAutoDrawDelegation({ status: 500 }),
        )

        renderStatus()

        fireEvent.click(
            await screen.findByTestId('card-onboarding-status-create-card'),
        )
        fireEvent.click(
            await screen.findByTestId('card-create-signing-proceed'),
        )
        await confirmArc60Signing()

        // Card is created + approved (persisted) before the authorize step.
        await waitFor(() =>
            expect(useCardStore.getState().escrowCardAddress).toBe(
                ESCROW_CARD_ADDRESS,
            ),
        )
        expect(useCardStore.getState().escrowCardApproved).toBe(true)

        await findEnabledByTestId('card-create-signing-proceed')
        await waitPastDoublePressGuard()
        fireEvent.click(screen.getByTestId('card-create-signing-proceed'))
        fireEvent.click(
            await screen.findByTestId('card-auto-funding-signing-confirm'),
        )

        // The LSig POST fails; the screen surfaces the error and lets the
        // user retry rather than auto-degrading. Manual only persists once
        // the user explicitly cancels.
        await waitFor(() =>
            expect(
                isElementDisabled(
                    screen.getByTestId('card-auto-funding-signing-cancel'),
                ),
            ).toBe(false),
        )
        expect(useCardStore.getState().selectedFundingType).toBeNull()

        fireEvent.click(screen.getByTestId('card-auto-funding-signing-cancel'))
        await waitFor(() =>
            expect(useCardStore.getState().selectedFundingType).toBe(
                FundingType.Manual,
            ),
        )
    })

    it('Given the kill-switch is off, then Auto shows the coming-soon hint and Create persists Manual', async () => {
        autoFunding.enabled = false
        server.use(
            mockCreateCard({ cardAddress: ESCROW_CARD_ADDRESS, txId: 'TX1' }),
            mockCardBox(FUNDING_ADDRESS, ESCROW_CARD_ADDRESS),
            mockPostAlgorandDelegationApproval(),
        )

        renderStatus()

        const autoOption = await screen.findByTestId(
            'card-onboarding-status-funding-type-auto',
        )
        // Integration i18n renders keys, not copy.
        expect(autoOption.textContent).toContain(
            'funding_type_auto_coming_soon_hint',
        )

        // The Auto default migrated to Manual, so Create takes the
        // Manual (create-only) path and persists Manual.
        fireEvent.click(
            screen.getByTestId('card-onboarding-status-create-card'),
        )
        fireEvent.click(
            await screen.findByTestId('card-create-signing-proceed'),
        )
        await confirmArc60Signing()
        await waitFor(() =>
            expect(useCardStore.getState().selectedFundingType).toBe(
                FundingType.Manual,
            ),
        )
    })

    it('Given a Ledger is connected, then Auto is unavailable with the Ledger hint but creation still proceeds on Manual', async () => {
        useAccountsStore.getState().setAccounts([LEDGER_ACCOUNT])
        useCardStore.getState().setConnectedFundingSourceAddress(LEDGER_ADDRESS)

        renderStatus()

        const autoOption = await screen.findByTestId(
            'card-onboarding-status-funding-type-auto',
        )
        // Integration i18n renders keys, not copy.
        expect(autoOption.textContent).toContain(
            'funding_type_auto_ledger_hint',
        )

        // Auto is disabled, so tapping it must not move the selection off the
        // Manual fallback — otherwise Create would dead-end on an LSig the
        // device can never sign.
        fireEvent.click(autoOption)
        fireEvent.click(
            screen.getByTestId('card-onboarding-status-create-card'),
        )

        // Reaching the signing screen at all is the point: a Ledger used to
        // fail the creation guard and stop here on an error toast.
        expect(await screen.findByTestId('card-create-signing')).toBeTruthy()
        // Manual carried through — the Auto-only standing-authority disclosure
        // is absent, and there is a single signing step.
        expect(
            screen.queryByTestId('card-create-signing-standing-authority'),
        ).toBeNull()
    })

    it('Given the issued card is bound to an account outside this wallet, then its own screen replaces the checklist instead of offering a second card', async () => {
        await setCardSession(
            {
                accessToken: 'test-access-token',
                refreshToken: '',
            },
            CARD_SCOPE,
        )
        const lookup = vi.fn(() =>
            HttpResponse.json(
                {
                    address: FUNDING_ADDRESS,
                    linkState: 'unlinked',
                    cardAddress: null,
                },
                { status: 200 },
            ),
        )
        server.use(
            mockGetCardStatus({
                response: {
                    id: 'card_1',
                    panLast4: '4680',
                    status: 'ACTIVE',
                    type: 'VIRTUAL',
                    orderedAt: '2026-11-02T14:12:04.091Z',
                },
            }),
            http.get('*/api/v3/baanx/card-address', lookup),
            // Baanx keeps the card's address on record; W3Card's `cards` box
            // names its owner, an account this wallet does not hold.
            http.get('*/v1/wallet/external', () =>
                HttpResponse.json([
                    {
                        address: ELSEWHERE_CARD_ADDRESS,
                        currency: 'usdc',
                        balance: '0',
                        allowance: '0',
                        network: 'algorand',
                    },
                ]),
            ),
            mockCardBox(ELSEWHERE_OWNER_ADDRESS, ELSEWHERE_CARD_ADDRESS),
        )

        renderStatus()

        expect(
            await screen.findByTestId(
                'card-on-other-account',
                {},
                { timeout: 5000 },
            ),
        ).toBeTruthy()
        expect(
            screen.getByText('peraCard.card_on_other_account.title'),
        ).toBeTruthy()
        expect(
            await screen.findByText(
                'peraCard.card_on_other_account.body_with_address',
                {},
                { timeout: 5000 },
            ),
        ).toBeTruthy()
        expect(screen.getByTestId('card-on-other-account-primary')).toBeTruthy()
        expect(
            screen.queryByTestId('card-onboarding-status-create-card'),
        ).toBeNull()
        await waitFor(() => expect(lookup).toHaveBeenCalled())
        expect(useCardStore.getState().escrowCardAddress).toBeNull()
        expect(useCardStore.getState().connectedFundingSourceAddress).toBeNull()
    })

    it('Given the issued card is bound to an account this wallet holds, then it is restored and the card opens', async () => {
        await setCardSession(
            {
                accessToken: 'test-access-token',
                refreshToken: '',
            },
            CARD_SCOPE,
        )
        useCardStore.getState().setConnectedFundingSourceAddress(null)
        server.use(
            mockGetCardStatus({
                response: {
                    id: 'card_1',
                    panLast4: '4680',
                    status: 'ACTIVE',
                    type: 'VIRTUAL',
                    orderedAt: '2026-11-02T14:12:04.091Z',
                },
            }),
            http.get('*/api/v3/baanx/card-address', () =>
                HttpResponse.json(
                    {
                        address: FUNDING_ADDRESS,
                        linkState: 'linked_to_caller',
                        cardAddress: RESTORED_CARD_ADDRESS,
                    },
                    { status: 200 },
                ),
            ),
            http.get('*/v1/wallet/external', () => HttpResponse.json([])),
            mockCardBox(FUNDING_ADDRESS, RESTORED_CARD_ADDRESS),
        )

        renderStatus()

        // Status read, hand-over, then the user and address lookups: a longer
        // chain than the default wait allows under a loaded full run.
        await waitFor(
            () =>
                expect(useCardStore.getState().escrowCardAddress).toBe(
                    RESTORED_CARD_ADDRESS,
                ),
            { timeout: 5000 },
        )
        expect(useCardStore.getState().escrowCardApproved).toBe(true)
        expect(useCardStore.getState().connectedFundingSourceAddress).toBe(
            FUNDING_ADDRESS,
        )
        expect(
            await screen.findByTestId(
                'card-status-home-stub',
                {},
                { timeout: 5000 },
            ),
        ).toBeTruthy()
    })

    it('Given funds are not connected, then the funding-type row stays inactive with no Create button', async () => {
        useCardStore.getState().setConnectedFundingSourceAddress(null)

        renderStatus()

        // findBy flushes the in-flight onboarding-details poll so its state
        // update lands inside act() rather than after teardown.
        expect(
            await screen.findByTestId('card-onboarding-status-funding-type'),
        ).toBeTruthy()
        expect(
            screen.queryByTestId('card-onboarding-status-funding-type-auto'),
        ).toBeNull()
        expect(
            screen.queryByTestId('card-onboarding-status-create-card'),
        ).toBeNull()
    })
})
