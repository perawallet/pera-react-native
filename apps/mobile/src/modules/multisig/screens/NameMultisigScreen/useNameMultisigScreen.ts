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

import { useState, useCallback, useMemo } from 'react'
import { useRoute, type RouteProp } from '@react-navigation/native'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    addSharedAccount,
    AddressMismatchError,
    DuplicateAccountError,
    ensureAccountsWritable,
    findAccountByAddressOn,
    getAllAccounts,
    nextAccountName,
    sharedAccountAddress,
    useAllAccounts,
    useSelectedAccountId,
} from '@perawallet/wallet-core-accounts'
import { useDeleteMultisigInvitationMutation } from '@perawallet/wallet-core-messages'
import { useCreateMultisigAccountMutation } from '@perawallet/wallet-core-multisig'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import { useLanguage } from '@hooks/useLanguage'
import { useNavigationLock } from '@hooks/useNavigationLock'
import { useErrorToast } from '@hooks/useErrorToast'
import { useToast } from '@hooks/useToast'
import { useUniqueAccountName } from '@hooks/useUniqueAccountName'
import { useShouldPlayConfetti, useExitAccountFlow } from '@modules/onboarding'
import { accountFunnel } from '@utils/accountFunnel'
import { useMultisigCreationStore } from '../../hooks/useMultisigCreation'
import type { MultisigStackParamList } from '../../routes/types'

type UseNameMultisigScreenResult = {
    accountName: string
    isCreating: boolean
    nameError: Optional<string>
    isFinishDisabled: boolean
    handleNameChange: (value: string) => void
    handleFinish: () => Promise<void>
}

export const useNameMultisigScreen = (): UseNameMultisigScreenResult => {
    // When `imported` is present the screen names an imported (QR-scanned)
    // shared account; otherwise it names one built via the creation flow.
    const {
        params: { chainId, imported: importParams },
    } = useRoute<RouteProp<MultisigStackParamList, 'NameMultisig'>>()

    const storeParticipants = useMultisigCreationStore(
        state => state.participants,
    )
    const storeThreshold = useMultisigCreationStore(state => state.threshold)
    const resetState = useMultisigCreationStore(state => state.resetState)

    const addresses = useMemo(
        () =>
            importParams
                ? importParams.addresses
                : storeParticipants.map(p => p.address),
        [importParams, storeParticipants],
    )
    const threshold = importParams ? importParams.threshold : storeThreshold
    const version = importParams ? importParams.version : 1

    const accounts = useAllAccounts()
    const { setSelectedAccountId } = useSelectedAccountId()
    const { t } = useLanguage()
    const { isAccountNameTaken } = useUniqueAccountName()
    const { errorToast } = useToast()
    const { showError } = useErrorToast()
    const { setShouldPlayConfetti } = useShouldPlayConfetti()
    const { exitAccountFlow } = useExitAccountFlow()
    const scope = useSelectedScope(chainId)
    const deviceId = useDeploymentDeviceID(deploymentOf(scope))
    const createMultisigMutation = useCreateMultisigAccountMutation({
        scope,
    })

    const deleteInvitationMutation = useDeleteMultisigInvitationMutation({
        scope,
        deviceId: deviceId ?? '',
    })
    const method = importParams ? 'import_shared' : 'create_shared'

    const [accountName, setAccountName] = useState(() =>
        nextAccountName(accounts, 'shared'),
    )
    const [isCreating, setIsCreating] = useState(false)
    // Once saved, the new account's own name is in the store; it must not
    // read as a duplicate while the flow exits.
    const [isCreated, setIsCreated] = useState(false)
    const { allowProgrammaticNavigation } = useNavigationLock(isCreating)

    const trimmedName = accountName.trim()
    const isNameTaken = !isCreated && isAccountNameTaken(trimmedName)
    const nameError = isNameTaken ? t('account_info.name_taken') : undefined
    const isFinishDisabled = isCreating || trimmedName === '' || isNameTaken

    const handleNameChange = useCallback((value: string) => {
        setAccountName(value)
    }, [])

    const handleFinish = useCallback(async () => {
        if (isCreating) return

        try {
            setIsCreating(true)

            await new Promise(resolve => requestAnimationFrame(resolve))

            const parameters = { version, threshold, addresses }
            const multisigAddress = sharedAccountAddress(
                scope,
                parameters,
                importParams?.address,
            )

            if (!deviceId) {
                accountFunnel.failed(method, null)
                errorToast(t('errors.general.title'), t('errors.general.body'))
                return
            }

            // Read now, not from render: an account can arrive while the
            // screen is open, and the remote create can't be taken back.
            const holder = findAccountByAddressOn(
                getAllAccounts(),
                chainId,
                multisigAddress,
            )
            if (holder) throw new DuplicateAccountError(multisigAddress, holder)

            await ensureAccountsWritable()
            await createMultisigMutation.mutateAsync({
                version,
                threshold,
                participant_addresses: addresses,
                device_id: deviceId,
            })

            const before = getAllAccounts()
            const newAccount = addSharedAccount(scope, {
                name: trimmedName,
                parameters,
                claimedAddress: importParams?.address,
            })
            accountFunnel.added(method, scope.chainId, before)
            if (importParams) {
                // Best effort: a link or QR code has no invitation, and one left
                // behind is cleaned up the next time the inbox opens.
                deleteInvitationMutation.mutate({
                    multisigAddress: importParams.address,
                })
            }
            setIsCreated(true)
            setSelectedAccountId(newAccount.id)
            setShouldPlayConfetti(true)
            resetState()
            // Release the navigation lock so this flow's own exit isn't
            // blocked by the `beforeRemove` guard `useNavigationLock` armed
            // while `isCreating` is still true.
            allowProgrammaticNavigation()
            exitAccountFlow()
        } catch (error) {
            accountFunnel.failed(method, error)
            if (error instanceof AddressMismatchError) {
                errorToast(
                    t('multisig.import.address_mismatch_title'),
                    t('multisig.import.address_mismatch_body'),
                )
                return
            }
            if (error instanceof DuplicateAccountError) {
                errorToast(
                    t('multisig.name.duplicate_account_title'),
                    t('multisig.name.duplicate_account_body'),
                )
                return
            }
            showError(error, t('multisig.name.error_title'))
        } finally {
            setIsCreating(false)
        }
    }, [
        isCreating,
        method,
        scope,
        chainId,
        deviceId,
        importParams,
        addresses,
        threshold,
        version,
        trimmedName,
        createMultisigMutation,
        deleteInvitationMutation,
        setSelectedAccountId,
        setShouldPlayConfetti,
        resetState,
        exitAccountFlow,
        allowProgrammaticNavigation,
        errorToast,
        showError,
        t,
    ])

    return {
        accountName,
        isCreating,
        nameError,
        isFinishDisabled,
        handleNameChange,
        handleFinish,
    }
}
