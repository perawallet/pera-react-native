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

import type {
    ChainScope,
    ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import type { BaseStoreState, Nullable } from '@perawallet/wallet-core-shared'
import type { OnboardingStep } from './onboarding'
import type { CardStatus } from './card'
import type { CardTransactionFilters } from './transaction'
import type { FundingType } from './funding'
import type { LoginAttempts } from './login-attempts'

/** Which verification code Baanx rejected, surfaced on the matching verify screen. */
export type CodeVerificationTarget = 'email' | 'phone'

export type OnboardingTaxId = {
    /** The onboarding it was entered for; any other one must not see it. */
    onboardingId: string
    tin: string
    /** ISO 3166-1 alpha-2 of the issuing country. */
    tinCountry: string
}

/** Client-only UX/navigation state. No tokens, no PAN/CVV/PIN. */
export type CardUxState = BaseStoreState & {
    onboardingStep: OnboardingStep
    /** Email entered on the first onboarding step; carried through the flow. */
    email: Nullable<string>
    /** ISO 3166-1 alpha-2 country of residence picked on the first step. */
    countryIso: Nullable<string>
    /** Transient OTP — memory only, excluded from `partialize`. */
    verificationCode: Nullable<string>
    /**
     * The TIN given with the personal details, kept so the additional-details
     * step, which Baanx makes some residents repeat it on, starts prefilled.
     * Memory only, excluded from `partialize`.
     */
    onboardingTaxId: Nullable<OnboardingTaxId>
    /**
     * KYC has been started for this account from this device: a session was
     * opened, or Baanx refused a new one. Baanx keeps the account UNVERIFIED
     * for the whole review, so this is the only way to tell "documents may be
     * in" from "never started". Persisted, so a relaunch doesn't ask the user
     * to verify from scratch.
     */
    hasStartedKyc: boolean
    /**
     * A password from email/verify or a mid-onboarding sign-in is held in the
     * encrypted keystore, outside the store, so the post-KYC login can create
     * the session without asking again, even after the app restarts. Cleared
     * once that login settles, on a lock, on logout and on a fresh sign-up.
     */
    hasPassword: boolean
    /**
     * Budget for the logins that use that password. The counts last one app
     * run; `lastAt` persists so the spacing holds across a restart.
     */
    loginAttempts: LoginAttempts
    /**
     * Drives the inline "code invalid" error. Transient — never persisted,
     * cleared once the user edits the code.
     */
    codeVerificationError: Nullable<CodeVerificationTarget>
    /** Phone dialing code (no leading '+') entered on the phone/send step. */
    phoneCountryCode: Nullable<string>
    /** National phone number entered on the phone/send step. */
    phoneNumber: Nullable<string>
    /** Returned by email/send; required by email/verify and phone/send. */
    contactVerificationId: Nullable<string>
    /** Returned by email/verify; required by every later registration step. */
    onboardingId: Nullable<string>
    /**
     * The onboarding id whose record this device has read as VERIFIED. Only
     * then does a record that stops resolving mean Baanx created the account,
     * rather than an id that was wrong or dropped.
     */
    verifiedOnboardingId: Nullable<string>
    /**
     * Persisted so the consent-link step can still bind it after a cross-reload
     * retry, where re-creating returns "Duplicate" with no id.
     */
    consentSetId: Nullable<string>
    /**
     * Captured unchecked on Set-Password, sent on `email/verify`, reused by the
     * address step's `/v2/consent`. `null` means never asked this session (e.g.
     * a resumed sign-in) — the address step must re-collect rather than record
     * a silent "denied".
     */
    allowMarketing: Nullable<boolean>
    /** Same capture and re-collect rules as {@link allowMarketing}. */
    allowSms: Nullable<boolean>
    /** Persisted so the Connect Funds row stays "done" across a cold resume. */
    connectedFundingSourceAddress: Nullable<string>
    /** Persisted so the card-creation step can read it. */
    selectedFundingType: Nullable<FundingType>
    /**
     * Baanx user the persisted setup state (funding selection + escrow card)
     * belongs to. The store is per device; a different user signing in must
     * not inherit another user's card.
     */
    cardUserId: Nullable<string>
    /**
     * Persisted, and left intact by `resetOnboardingProgress`, so a retry
     * reuses the created card instead of creating a second one. Reuse is scoped
     * to BOTH {@link escrowCardOwner} and {@link escrowCardScopeKey}.
     */
    escrowCardAddress: Nullable<string>
    /** Funding-source address that owns {@link escrowCardAddress}. */
    escrowCardOwner: Nullable<string>
    /** Scope {@link escrowCardAddress} was created on. */
    escrowCardScopeKey: Nullable<ChainScopeKey>
    /** Transaction id of the on-chain `cardCreate` call. */
    escrowCardTxId: Nullable<string>
    /**
     * False between a successful create and a successful approve — e.g. an app
     * restart mid-flow — so a retry re-signs and calls approval only, without
     * re-triggering the on-chain create.
     */
    escrowCardApproved: boolean
    cardId: Nullable<string>
    lastKnownStatus: Nullable<CardStatus>
    /** PCI-safe render hint shown before the status query resolves. */
    lastKnownPanLast4: Nullable<string>
    transactionFilters: CardTransactionFilters
    setOnboardingStep: (step: OnboardingStep) => void
    setEmail: (email: Nullable<string>) => void
    setCountryIso: (countryIso: Nullable<string>) => void
    setVerificationCode: (verificationCode: Nullable<string>) => void
    setOnboardingTaxId: (taxId: Nullable<OnboardingTaxId>) => void
    setHasStartedKyc: (hasStarted: boolean) => void
    /** Never rejects: a keystore failure leaves `hasPassword` false. */
    setPassword: (password: Nullable<string>) => Promise<void>
    recordLoginAttempt: (attempt: { isAutomatic: boolean; at: number }) => void
    markLoginLocked: () => void
    /** Drops the password and the login budget together. */
    clearLoginSecrets: () => void
    setCodeVerificationError: (target: Nullable<CodeVerificationTarget>) => void
    setPhone: (phone: { phoneCountryCode: string; phoneNumber: string }) => void
    setContactVerificationId: (id: Nullable<string>) => void
    setOnboardingId: (id: Nullable<string>) => void
    setVerifiedOnboardingId: (id: Nullable<string>) => void
    setConsentSetId: (id: Nullable<string>) => void
    setAllowMarketing: (allowMarketing: boolean) => void
    setAllowSms: (allowSms: boolean) => void
    setConnectedFundingSourceAddress: (address: Nullable<string>) => void
    /**
     * Records the Baanx user the device's setup state belongs to. When it
     * differs from the previous owner (including an unknown one), the funding
     * selection and escrow card are cleared first.
     */
    adoptCardUser: (userId: string) => void
    setSelectedFundingType: (type: Nullable<FundingType>) => void
    /** Records (or clears, with null) the escrow card, its owner, scope, and txId. */
    setEscrowCard: (
        card: Nullable<{
            cardAddress: string
            ownerAddress: string
            scope: ChainScope
            txId: string
        }>,
    ) => void
    /**
     * Adopts a card the backend already holds for this user (created on
     * another device or install), and its owner as the funding source. No
     * txId is known, and approval is assumed, so creation never re-runs.
     */
    restoreEscrowCard: (card: {
        cardAddress: string
        ownerAddress: string
        scope: ChainScope
    }) => void
    /** Marks the current escrow card as approved by AB. */
    markEscrowCardApproved: () => void
    /** `null` clears the hint once the status query reports no card. */
    setCardSnapshot: (
        snapshot: Nullable<{
            cardId: Nullable<string>
            status: CardStatus
            panLast4: Nullable<string>
        }>,
    ) => void
    /** Records a freeze or unfreeze the server accepted, in case the card can't be read back. */
    setLastKnownStatus: (status: CardStatus) => void
    setTransactionFilters: (filters: CardTransactionFilters) => void
    /**
     * Clears the onboarding-flow fields when a new sign-up begins. Leaves
     * card-snapshot/transaction state intact (unlike `resetState`).
     */
    resetOnboardingProgress: () => void
}

/**
 * Whose the token slot from before per-network sessions is. `unknown`,
 * `signed-in` and `signed-out` carry over the old flag until boot settles it.
 */
export type LegacyCardSession =
    | 'unknown'
    | 'signed-in'
    | 'signed-out'
    | 'settled'

/**
 * Non-sensitive auth flag only — a convenience for the UI to gate on. Tokens
 * live only in the KMS keystore; this never holds anything sensitive.
 */
export type CardSessionState = BaseStoreState & {
    authenticatedScopeKeys: ChainScopeKey[]
    legacySession: LegacyCardSession
    setAuthenticated: (scope: ChainScope, isAuthenticated: boolean) => void
}
