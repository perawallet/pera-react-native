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

import { useCallback, useMemo } from 'react'
import { useRoute, type RouteProp } from '@react-navigation/native'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    chainAccountOf,
    findAccountByAddressOn,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import {
    useMultisigAccountDetailQuery,
    useDeleteImportInboxMutation,
} from '@perawallet/wallet-core-multisig'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useExitAccountFlow } from '@modules/onboarding'
import { accountFunnel } from '@utils/accountFunnel'
import type { MultisigStackParamList } from '../../routes/types'
import { canSignAsParticipant } from '../../utils/participantEligibility'

type UseImportSharedAccountScreenResult = {
    address: string
    isLoading: boolean
    isError: boolean
    threshold: number
    participantAddresses: string[]
    totalParticipants: number
    isUserIncluded: boolean
    canUserSign: boolean
    isAlreadyImported: boolean
    isAddDisabled: boolean
    handleAddAccount: () => void
    handleRetry: () => void
    handleDismiss: () => void
    handleIgnore: () => void
}

export const useImportSharedAccountScreen =
    (): UseImportSharedAccountScreenResult => {
        const navigation = useAppNavigation()
        const route =
            useRoute<RouteProp<MultisigStackParamList, 'ImportSharedAccount'>>()
        const { address, chainId } = route.params

        const scope = useSelectedScope(chainId)
        const accounts = useAllAccounts()
        const { exitAccountFlow } = useExitAccountFlow()
        const deviceId = useDeploymentDeviceID(deploymentOf(scope)) ?? ''
        const deleteImportInboxMutation = useDeleteImportInboxMutation({
            scope,
            deviceId,
        })

        const { data, isLoading, isError, refetch } =
            useMultisigAccountDetailQuery({ scope, address })

        const participantAddresses = useMemo(
            () => data?.participantAddresses ?? [],
            [data],
        )
        const totalParticipants = participantAddresses.length
        const threshold = data?.threshold ?? 0

        const isUserIncluded = useMemo(() => {
            const participantSet = new Set(participantAddresses)
            return accounts.some(a => {
                const held = chainAccountOf(a, chainId)?.address
                return held !== undefined && participantSet.has(held)
            })
        }, [accounts, participantAddresses, chainId])

        // Stricter than `isUserIncluded`: a watch-only participant is included
        // but can't co-sign, so the screen warns when this is false.
        const canUserSign = useMemo(
            () =>
                participantAddresses.some(participantAddress => {
                    const participant = findAccountByAddressOn(
                        accounts,
                        chainId,
                        participantAddress,
                    )
                    return (
                        !!participant &&
                        canSignAsParticipant(participant, chainId)
                    )
                }),
            [accounts, participantAddresses, chainId],
        )

        const isAlreadyImported = useMemo(
            () => !!findAccountByAddressOn(accounts, chainId, address),
            [accounts, chainId, address],
        )

        const isAddDisabled = isLoading || isError || isAlreadyImported || !data

        const handleAddAccount = useCallback(() => {
            if (!data) return
            // Resolving the invitation — accept or ignore — clears it from
            // the inbox on Android; fire the same fire-and-forget delete.
            if (deviceId) {
                deleteImportInboxMutation.mutate({ multisigAddress: address })
            }
            accountFunnel.started('import_shared')
            navigation.push('NameMultisig', {
                chainId,
                imported: {
                    address: data.address,
                    threshold: data.threshold,
                    addresses: data.participantAddresses,
                    version: data.version,
                },
            })
        }, [
            navigation,
            data,
            deviceId,
            deleteImportInboxMutation,
            address,
            chainId,
        ])

        const handleRetry = useCallback(() => {
            void refetch()
        }, [refetch])

        // The screen is reached only via the shared-account-import deeplink,
        // so it has no back stack — dismissing returns to the wallet home.
        // The toolbar back arrow uses this; it does not touch the inbox
        // (Android: back ≠ Ignore).
        const handleDismiss = useCallback(() => {
            exitAccountFlow()
        }, [exitAccountFlow])

        // Mirror Android: tapping Ignore clears any matching inbox invitation
        // (fire-and-forget — a 404 when the QR scan had no inbox record is
        // expected and intentionally ignored), then leaves the flow.
        const handleIgnore = useCallback(() => {
            if (deviceId) {
                deleteImportInboxMutation.mutate({ multisigAddress: address })
            }
            exitAccountFlow()
        }, [deviceId, deleteImportInboxMutation, address, exitAccountFlow])

        return {
            address,
            isLoading,
            isError,
            threshold,
            participantAddresses,
            totalParticipants,
            isUserIncluded,
            canUserSign,
            isAlreadyImported,
            isAddDisabled,
            handleAddAccount,
            handleRetry,
            handleDismiss,
            handleIgnore,
        }
    }
