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

import { useCallback, useMemo, useState } from 'react'
import {
    assertEscrowCardOnScope,
    AutoDrawDelegationRejectedError,
    AutoDrawProgramUnverifiedError,
    AutoDrawTealUnverifiedError,
    FundingType,
    useCardStore,
} from '@perawallet/wallet-core-card'
import { useAllAccounts } from '@perawallet/wallet-core-accounts'
import { logger, type Nullable, toError } from '@perawallet/wallet-core-shared'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { useBlockHardwareBack } from '@hooks/useBlockHardwareBack'
import { useSingleFlight } from '@hooks/useSingleFlight'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import {
    useAutoDrawSwitch,
    useCardErrorToast,
    useFinishCardCreation,
} from '@modules/card/hooks'
import { cardFunnel } from '../../utils/cardFunnel'
import { findCardAccount } from '../../utils/cardAccountAddress'
import { useCardScope } from '../../hooks/useCardScope'

/**
 * True when the failure is the user declining a signing prompt rather than
 * something going wrong. Two shapes reach here: the typed error from the
 * signing pipeline, and the fee-delegation hook's plain-`Error` rejection
 * (see useFeeDelegation; worth typing upstream).
 */
const isUserRejection = (error: Error): boolean =>
    error instanceof UserRejectedSigningError ||
    /user rejected/i.test(error.message)

const isUnrecoverableAutoDrawFailure = (error: unknown): boolean =>
    error instanceof AutoDrawProgramUnverifiedError ||
    error instanceof AutoDrawTealUnverifiedError ||
    error instanceof AutoDrawDelegationRejectedError

export type UseCardAutoFundingSigningScreenResult = {
    isPending: boolean
    /** Funding is decided; the success toast and navigation are on their way. */
    isComplete: boolean
    error: Nullable<Error>
    handleApprove: () => void
    handleReject: () => void
}

/**
 * Step 3 (Auto funding only): a card-module-scoped sign-approval screen for
 * the LSig delegation signature. Deliberately NOT routed through the shared
 * signing pipeline (packages/signing): this is the only place in the app
 * that needs an LSig review screen, so it calls the program signer directly
 * and just reuses the visual layout of the pipeline's own sign-request
 * screens (slide-to-confirm + cancel).
 *
 * Approving does both legs of activation in one action: `useAutoDrawSwitch`
 * (shared with the post-onboarding funding-type switch) registers the signed
 * LSig with AB AND submits the on-chain Killswitch `enable` call, so a card
 * created with Auto funding is actually enabled, not just registered.
 */
export const useCardAutoFundingSigningScreen =
    (): UseCardAutoFundingSigningScreenResult => {
        const scope = useCardScope()
        const connectedAddress = useCardStore(
            state => state.connectedFundingSourceAddress,
        )
        const escrowCardAddress = useCardStore(state => state.escrowCardAddress)
        const accounts = useAllAccounts()
        const connectedAccount = useMemo(
            () =>
                findCardAccount(accounts, connectedAddress, ALGORAND_CHAIN_ID),
            [accounts, connectedAddress],
        )

        const { enableAutoDraw } = useAutoDrawSwitch()
        const { finish, isRedirecting } = useFinishCardCreation()
        // Generic authorization copy, not the raw failure: the inline notice
        // and this toast both stay human-readable, and the real error goes to
        // the logger below.
        const showError = useCardErrorToast({
            titleKey: i18nKey('peraCard.auto_funding_signing.error_title'),
            bodyKey: i18nKey('peraCard.auto_funding_signing.error_body'),
            shouldUseBackendMessage: false,
        })

        const [isPending, setIsPending] = useState(false)
        const [isComplete, setIsComplete] = useState(false)
        const [error, setError] = useState<Nullable<Error>>(null)

        const { run: runOnce } = useSingleFlight()

        // Back would cancel the redirect and let a remounted screen authorize
        // again. Not `isComplete`: the redirect leaves this screen mounted, so
        // that would hold back for the rest of the app.
        useBlockHardwareBack(isPending || isRedirecting)

        const complete = useCallback(
            (fundingType: FundingType, isDegraded: boolean) => {
                try {
                    finish(fundingType, isDegraded)
                    // Only once saved: finish writes the card store first, and
                    // a failed write must leave the screen answerable.
                    setIsComplete(true)
                } catch (err) {
                    logger.error('Card funding type could not be saved', {
                        error: err,
                    })
                    setError(toError(err))
                    void showError(err)
                }
            },
            [finish, showError],
        )

        const handleApprove = useCallback(() => {
            if (isComplete) return

            const run = async () => {
                setIsPending(true)
                setError(null)
                try {
                    if (!connectedAccount || !escrowCardAddress) {
                        throw new Error(
                            'Missing connected account or escrow card address',
                        )
                    }
                    assertEscrowCardOnScope(scope)
                    await enableAutoDraw(connectedAccount, escrowCardAddress)
                    complete(FundingType.Auto, false)
                } catch (err) {
                    cardFunnel.failed('signing', err)
                    // An unverified program or template never succeeds on retry,
                    // and a delegation Baanx refused won't until the card is
                    // linked, so "please try again" would strand the user here.
                    // Degrade to Manual; Auto stays available from card settings.
                    if (isUnrecoverableAutoDrawFailure(err)) {
                        logger.error(
                            'Auto funding cannot be enabled, degrading to Manual funding',
                            { error: err },
                        )
                        complete(FundingType.Manual, true)
                        return
                    }
                    const normalizedError = toError(err)
                    // Declining the signing review is a normal user action, so
                    // it stays out of the error logs; everything else (algod
                    // dumps, backend 5xx) is logged in full, because the screen
                    // and toast only show short human-readable copy.
                    if (!isUserRejection(normalizedError)) {
                        logger.error('Card auto-funding authorization failed', {
                            error: err,
                        })
                    }
                    setError(normalizedError)
                    await showError(err)
                } finally {
                    setIsPending(false)
                }
            }
            void runOnce(run)
        }, [
            isComplete,
            runOnce,
            scope,
            connectedAccount,
            escrowCardAddress,
            enableAutoDraw,
            complete,
            showError,
        ])

        const handleReject = useCallback(() => {
            if (isComplete) return
            // The card was already created in Step 2, so declining here
            // degrades to Manual funding rather than discarding it.
            complete(FundingType.Manual, true)
        }, [isComplete, complete])

        return { isPending, isComplete, error, handleApprove, handleReject }
    }
