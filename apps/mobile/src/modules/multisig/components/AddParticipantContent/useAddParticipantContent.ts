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

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
    findAccountByAddressOn,
    isAccountKeyMissing,
    isMultisigAccount,
    isWatchAccount,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    ParticipantIsMultisigError,
    ParticipantSchemeUnsupportedError,
    ParticipantIsWatchError,
    multisigChainAdapters,
    useIsMultisigAddressQuery,
    type MultisigValidationError,
} from '@perawallet/wallet-core-multisig'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import { useNameVerification } from '@hooks/useNameVerification'
import { useToast } from '@hooks/useToast'
import { NAME_EXPIRED_SAVE_COPY } from '@utils/nameServiceCopy'
import { signsWithParticipantScheme } from '../../utils/participantEligibility'

/**
 * Value the add-participant bottom sheet resolves with. `nfdName` is set
 * only when the user picked an NFD search result, so the caller can save
 * the contact under the NFD name instead of a truncated address.
 */
export type AddParticipantResult = {
    address: string
    nfdName?: string
}

export type UseAddParticipantContentResult = {
    handleSelected: (address: string, nfdName?: string) => void
    dismiss: () => void
    /** A picked name's address is being checked on-chain. */
    isVerifyingName: boolean
}

export type UseAddParticipantContentParams = {
    scope: ChainScope
}

type PendingParticipant = AddParticipantResult & {
    networkId: ChainScope['networkId']
}

export const useAddParticipantContent = ({
    scope,
}: UseAddParticipantContentParams): UseAddParticipantContentResult => {
    const { t } = useLanguage()
    const { errorToast } = useToast()
    const accounts = useAllAccounts()
    // An external address waiting on the shared-account check.
    const [pendingPick, setPendingPick] =
        useState<Optional<PendingParticipant>>()
    const selectedAddress = pendingPick?.address ?? ''
    const {
        resolve,
        dismiss: dismissSheet,
        isOpen,
    } = useBottomSheetResult<AddParticipantResult>()
    const { verifyName, isVerifyingName, cancelNameVerification } =
        useNameVerification(scope, { expiredCopy: NAME_EXPIRED_SAVE_COPY })

    const isLocalAccount = useMemo(
        () =>
            !!findAccountByAddressOn(accounts, scope.chainId, selectedAddress),
        [accounts, scope.chainId, selectedAddress],
    )

    const multisigCheck = useIsMultisigAddressQuery({
        scope,
        address: selectedAddress,
        enabled: !!selectedAddress && !isLocalAccount,
    })

    const showValidationError = useCallback(
        (error: MultisigValidationError) => {
            if (error.code === 'participant_is_multisig') {
                errorToast(
                    t('multisig.add_participant.cannot_add_multisig_error'),
                    t(
                        'multisig.add_participant.cannot_add_multisig_error_body',
                    ),
                )
                return
            }
            if (error.code === 'participant_is_watch') {
                errorToast(
                    t('multisig.add_participant.cannot_add_watch_error'),
                    t('multisig.add_participant.cannot_add_watch_error_body'),
                )
                return
            }
            if (error.code === 'participant_is_quantum') {
                errorToast(
                    t('multisig.add_participant.cannot_add_quantum_error'),
                    t('multisig.add_participant.cannot_add_quantum_error_body'),
                )
            }
        },
        [errorToast, t],
    )

    useEffect(() => {
        if (!pendingPick) return
        if (pendingPick.networkId !== scope.networkId) {
            setPendingPick(undefined)
            return
        }
        if (multisigCheck.isFetching) return

        if (multisigCheck.data?.isMultisig) {
            showValidationError(new ParticipantIsMultisigError())
            setPendingPick(undefined)
            return
        }

        if (
            !multisigChainAdapters
                .get(scope.chainId)
                .acceptsParticipantAddress(pendingPick.address)
        ) {
            showValidationError(new ParticipantSchemeUnsupportedError())
            setPendingPick(undefined)
            return
        }

        if (!multisigCheck.isSuccess) {
            errorToast(t('common.error.title'), t('common.error.body'))
            setPendingPick(undefined)
            return
        }

        if (isOpen()) {
            resolve({
                address: pendingPick.address,
                nfdName: pendingPick.nfdName,
            })
        }
        setPendingPick(undefined)
    }, [
        pendingPick,
        multisigCheck.data?.isMultisig,
        multisigCheck.isFetching,
        multisigCheck.isSuccess,
        errorToast,
        t,
        scope.chainId,
        scope.networkId,
        isOpen,
        resolve,
        showValidationError,
    ])

    const selectAddress = useCallback(
        (address: string, nfdName?: string) => {
            const localAccount = findAccountByAddressOn(
                accounts,
                scope.chainId,
                address,
            )
            if (localAccount) {
                if (isWatchAccount(localAccount)) {
                    showValidationError(new ParticipantIsWatchError())
                    return
                }
                if (isMultisigAccount(localAccount)) {
                    showValidationError(new ParticipantIsMultisigError())
                    return
                }
                if (!signsWithParticipantScheme(localAccount, scope.chainId)) {
                    showValidationError(new ParticipantSchemeUnsupportedError())
                    return
                }
                if (isAccountKeyMissing(localAccount, scope.chainId)) {
                    errorToast(
                        t('account_recovery.key_missing.title'),
                        t('account_recovery.key_missing.body'),
                    )
                    return
                }
                if (isOpen()) resolve({ address, nfdName })
                return
            }
            // Contacts are only saved addresses — their account type is
            // unknown, so they need the same remote validation as any other
            // external address.
            setPendingPick({ address, nfdName, networkId: scope.networkId })
        },
        [
            accounts,
            scope.chainId,
            scope.networkId,
            isOpen,
            resolve,
            showValidationError,
            errorToast,
            t,
        ],
    )

    const handleSelected = useCallback(
        (address: string, nfdName?: string) => {
            setPendingPick(undefined)
            // A name's address is the backend's word until the chain agrees.
            // An empty name is still a search result, so it's checked too.
            if (nfdName !== undefined) {
                void verifyName(nfdName, address).then(isVerified => {
                    if (isVerified) selectAddress(address, nfdName)
                })
                return
            }
            cancelNameVerification()
            selectAddress(address)
        },
        [verifyName, cancelNameVerification, selectAddress],
    )

    const dismiss = useCallback(() => {
        cancelNameVerification()
        setPendingPick(undefined)
        dismissSheet()
    }, [cancelNameVerification, dismissSheet])

    return { handleSelected, dismiss, isVerifyingName }
}
