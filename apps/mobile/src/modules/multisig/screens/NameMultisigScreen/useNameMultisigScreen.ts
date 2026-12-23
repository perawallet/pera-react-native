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
    buildAccount,
    findAccountByAddressOn,
    getAllAccounts,
    nextAccountName,
    useAccountsStore,
    useAllAccounts,
    useSelectedAccountId,
    withMultisigParameters,
} from '@perawallet/wallet-core-accounts'
import {
    multisigAdapterFor,
    useCreateMultisigAccountMutation,
} from '@perawallet/wallet-core-multisig'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import { trackEvent, MultisigEvent, AnalyticsMetadataKey } from '@analytics'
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
    const setAccounts = useAccountsStore(state => state.setAccounts)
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

        trackEvent(MultisigEvent.NameAccount, {
            [AnalyticsMetadataKey.ChainId]: chainId,
        })
        try {
            setIsCreating(true)

            await new Promise(resolve => requestAnimationFrame(resolve))

            const adapter = multisigAdapterFor(scope)
            const multisigAddress = adapter.deriveAddress({
                version,
                threshold,
                addresses,
            })

            // An imported shared account carries the address its QR code
            // claimed. Re-derive it from the same (version, threshold,
            // participants) and refuse to persist on a mismatch — a mismatch
            // means the scanned payload is corrupt or tampered with.
            if (importParams && importParams.address !== multisigAddress) {
                accountFunnel.failed(method, null, 'invalid')
                errorToast(
                    t('multisig.import.address_mismatch_title'),
                    t('multisig.import.address_mismatch_body'),
                )
                return
            }

            if (!deviceId) {
                accountFunnel.failed(method, null)
                errorToast(t('errors.general.title'), t('errors.general.body'))
                return
            }

            const alreadyExists = !!findAccountByAddressOn(
                accounts,
                chainId,
                multisigAddress,
            )
            if (alreadyExists) {
                accountFunnel.failed(method, null, 'duplicate')
                errorToast(
                    t('multisig.name.duplicate_account_title'),
                    t('multisig.name.duplicate_account_body'),
                )
                return
            }

            await createMultisigMutation.mutateAsync({
                version,
                threshold,
                participant_addresses: addresses,
                device_id: deviceId,
            })

            const newAccount = withMultisigParameters(
                buildAccount({
                    name: trimmedName,
                    custody: { kind: 'multisig' },
                    chainId: adapter.chainId,
                    chains: { [adapter.chainId]: { address: multisigAddress } },
                }),
                adapter.chainId,
                { version, threshold, addresses },
            )

            const before = getAllAccounts()
            setAccounts([...before, newAccount])
            accountFunnel.added(method, adapter.chainId, before)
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
        accounts,
        setAccounts,
        createMultisigMutation,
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
