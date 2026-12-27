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

import { useCallback, useState } from 'react'
import {
    useNavigation,
    useRoute,
    type RouteProp,
} from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
    addSharedAccount,
    AddressMismatchError,
    DuplicateAccountError,
    ensureAccountsWritable,
    findAccountByAddressOn,
    getAllAccounts,
    nextAccountName,
    useAllAccounts,
    useSelectedAccountId,
} from '@perawallet/wallet-core-accounts'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import { useDeleteMultisigInvitationMutation } from '@perawallet/wallet-core-messages'
import { logger, toError, type Optional } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useNavigationLock } from '@hooks/useNavigationLock'
import { useToast } from '@hooks/useToast'
import { useUniqueAccountName } from '@hooks/useUniqueAccountName'
import { useShouldPlayConfetti } from '@modules/onboarding'
import { accountFunnel } from '@utils/accountFunnel'
import type { MessagesStackParamList } from '../../routes/types'

type UseMultisigInvitationNameScreenResult = {
    accountName: string
    isSaving: boolean
    isNameTaken: boolean
    nameError: Optional<string>
    isFinishDisabled: boolean
    handleNameChange: (value: string) => void
    handleFinish: () => Promise<void>
}

export const useMultisigInvitationNameScreen =
    (): UseMultisigInvitationNameScreenResult => {
        const navigation =
            useNavigation<
                NativeStackNavigationProp<
                    MessagesStackParamList,
                    'MultisigInvitationName'
                >
            >()
        const { params } =
            useRoute<
                RouteProp<MessagesStackParamList, 'MultisigInvitationName'>
            >()
        const { invitation } = params

        const { t } = useLanguage()
        const { errorToast, successToast } = useToast()
        const { showError } = useErrorToast()
        const { isAccountNameTaken } = useUniqueAccountName()
        const scope = useSelectedScope(ALGORAND_CHAIN_ID)
        const deviceId = useDeploymentDeviceID(deploymentOf(scope)) ?? ''

        const accounts = useAllAccounts()
        const { setSelectedAccountId } = useSelectedAccountId()
        const { setShouldPlayConfetti } = useShouldPlayConfetti()

        const deleteImportInboxMutation = useDeleteMultisigInvitationMutation({
            scope,
            deviceId,
        })

        // An invitation already held doesn't count its own number against itself.
        const [accountName, setAccountName] = useState(() => {
            const held = findAccountByAddressOn(
                accounts,
                ALGORAND_CHAIN_ID,
                invitation.address,
            )
            return nextAccountName(
                accounts.filter(account => account !== held),
                'shared',
            )
        })
        const [isSaving, setIsSaving] = useState(false)
        const { allowProgrammaticNavigation } = useNavigationLock(isSaving)

        const trimmedName = accountName.trim()
        const isNameTaken = isAccountNameTaken(
            trimmedName,
            findAccountByAddressOn(
                accounts,
                ALGORAND_CHAIN_ID,
                invitation.address,
            )?.id,
        )
        const nameError = isNameTaken ? t('account_info.name_taken') : undefined
        const isFinishDisabled = isSaving || trimmedName === '' || isNameTaken

        const handleNameChange = useCallback((value: string) => {
            setAccountName(value)
        }, [])

        const handleFinish = useCallback(async () => {
            if (isSaving) return

            if (!deviceId) {
                accountFunnel.failed('import_shared', null)
                errorToast(
                    t('multisig.invitation.title'),
                    t('multisig.invitation.accept_error'),
                )
                return
            }

            try {
                setIsSaving(true)

                await ensureAccountsWritable()
                const before = getAllAccounts()
                const newAccount = addSharedAccount(scope, {
                    name: trimmedName,
                    parameters: {
                        version: invitation.version,
                        threshold: invitation.threshold,
                        addresses: invitation.participantAddresses,
                    },
                    claimedAddress: invitation.address,
                })
                // Only once the account is saved. One left behind is cleaned up
                // the next time the inbox opens.
                void deleteImportInboxMutation
                    .mutateAsync({ multisigAddress: invitation.address })
                    .catch((error: unknown) =>
                        // The name only: the message can carry the address.
                        logger.warn('Accepted invitation not deleted', {
                            error: toError(error).name,
                        }),
                    )

                accountFunnel.added('import_shared', scope.chainId, before)
                setSelectedAccountId(newAccount.id)
                setShouldPlayConfetti(true)
                successToast(
                    t('multisig.invitation.accept_success'),
                    trimmedName,
                )
                allowProgrammaticNavigation()
                navigation.popToTop()
            } catch (error) {
                accountFunnel.failed('import_shared', error)
                if (error instanceof AddressMismatchError) {
                    errorToast(
                        t('multisig.import.address_mismatch_title'),
                        t('multisig.import.address_mismatch_body'),
                    )
                } else if (error instanceof DuplicateAccountError) {
                    errorToast(
                        t('multisig.invitation.title'),
                        t('multisig.invitation.already_added'),
                    )
                } else {
                    logger.error('Failed to save the shared account', {
                        error: toError(error).name,
                    })
                    showError(error, t('multisig.invitation.accept_error'))
                }
            } finally {
                setIsSaving(false)
            }
        }, [
            isSaving,
            scope,
            deviceId,
            invitation.address,
            invitation.threshold,
            invitation.participantAddresses,
            invitation.version,
            trimmedName,
            deleteImportInboxMutation,
            setSelectedAccountId,
            setShouldPlayConfetti,
            successToast,
            errorToast,
            showError,
            navigation,
            allowProgrammaticNavigation,
            t,
        ])

        return {
            accountName,
            isSaving,
            isNameTaken,
            nameError,
            isFinishDisabled,
            handleNameChange,
            handleFinish,
        }
    }
