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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    getAccountDisplayName,
    type WalletAccount,
    AccountIsAuthorityError,
    accountChainIdOf,
    accountsChainAdapters,
    accountsDelegatedToAccount,
    addressOn,
    chainAccountOf,
    getAllAccounts,
    hasRecoverySeed,
    hasSigningKeys,
    isMultisigAccount,
    isDelegatedAccount,
    multisigParametersOf,
    ownKeyChainIdOf,
    standaloneSecretOf,
    useAccountCapabilityScope,
    useAllAccounts,
    useAuthorityOf,
    useCanSignWith,
    useFindAccountByAddress,
    useMultisigDetailsBackfill,
    useNetworkDependentsQuery,
    useRegisteredChainIds,
    useRemoveAccount,
    useUpdateAccount,
} from '@perawallet/wallet-core-accounts'
import { useMigrationGateStore } from '@perawallet/wallet-core-migrate'
import {
    i18nKey,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    useNotificationPreferences,
    useNotificationsAddressResolver,
} from '@perawallet/wallet-core-messages'
import {
    getBackupSyncManager,
    useIsAccountCoveredByCloudBackup,
    useRequiresMnemonicBackup,
} from '@perawallet/wallet-core-backup'
import { logger, toError, type Optional } from '@perawallet/wallet-core-shared'
import type { SheetOption } from '@components/SheetOptionRow'
import { useHaptics } from '@hooks/useHaptics'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useSingleFlight } from '@hooks/useSingleFlight'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCapability } from '@hooks/useCapability'
import { rekeyRequirementFor } from '@hooks/capabilityRequirements'
import { useAccountNotificationToggle } from '@hooks/useAccountNotificationToggle'
import { useBackupFlowLauncher } from '@modules/backup'
import { useBottomSheet } from '@modules/bottom-sheet'
import {
    useRevealPrivateKeyFlow,
    useViewPassphraseFlow,
} from '@modules/view-passphrase'
import {
    useIsAccountInBackup,
    useIsBackupOfAnotherHolder,
} from '@modules/cloud-backup'
import {
    useIsCloudBackupAvailable,
    useIsCloudBackupAvailableFor,
} from '@hooks/useIsCloudBackupAvailable'
import { ExportShareAccountContent } from '@modules/multisig'
import {
    useAccountAutoFundingCheck,
    type AccountAutoFunding,
} from '@modules/card'
import {
    SharedAccountDetailsContent,
    type SharedAccountDetails,
} from '../SharedAccountDetailsContent'
import { backupWarningCopyFor } from './backupWarningCopy'
import { RenameAccountContent } from './RenameAccountContent'
import {
    useAccountNetworks,
    type UseAccountNetworksResult,
} from './useAccountNetworks'

export type UseAccountOptionsParams = {
    account: WalletAccount
    onClose: () => void
    onShowAddress: (account: WalletAccount, chainId: ChainId) => void
}

export type RemoveConfirmView =
    | 'none'
    | 'backup-warning'
    | 'remove-confirm'
    | 'card-auto-funding'
    | 'cloud-backup-delete'

type BackupChoice = 'delete' | 'keep'

/** What the network says about the accounts this one signs for. */
export type RemoveNotice = { title: string; body: string }

export type UseAccountOptionsResult = {
    sheetTitle: string
    /** Rename, notifications where the account's chain can notify it, remove, then the account's secret if it has one. */
    topActions: SheetOption[]
    sharedAccountOptions: SheetOption[]
    /** Offered on a Cloud Backup-covered account that still has no written-down passphrase; never required. */
    writeDownPassphraseOption: Optional<SheetOption>
    networks: UseAccountNetworksResult
    /** The remove flow's backup warning, already translated. */
    backupWarningMessage: string
    isRekeyed: boolean
    canUndoRekey: boolean
    authAccount: Optional<WalletAccount>
    authAddress: Optional<string>
    handleUndoRekey: () => void
    removeConfirmView: RemoveConfirmView
    removeNotice: Optional<RemoveNotice>
    /** True until every network answered or failed; the removal waits for it. */
    isCheckingDependents: boolean
    handleConfirmBackupWarning: () => void
    handleConfirmRemove: () => Promise<void>
    isCheckingAutoFunding: boolean
    /** What the check before a removal found. */
    autoFunding: Optional<AccountAutoFunding>
    handleConfirmAutoFunding: () => void
    handleDeleteFromBackup: () => Promise<void>
    handleKeepInBackup: () => Promise<void>
    pendingBackupChoice: Optional<BackupChoice>
    handleCancelRemove: () => void
    handleToggleNotifications: () => void
}

export const useAccountOptions = ({
    account,
    onClose,
    onShowAddress,
}: UseAccountOptionsParams): UseAccountOptionsResult => {
    const { t } = useLanguage()
    const haptics = useHaptics()
    const { showToast, errorToast } = useToast()
    const { isAccountEnabled } = useNotificationPreferences()
    const { toggleAccountNotification, isTogglePending } =
        useAccountNotificationToggle()
    const accounts = useAllAccounts()
    const removeAccount = useRemoveAccount()
    const recordRemovedAccount = useMigrationGateStore(
        state => state.recordRemovedAccount,
    )
    const updateAccount = useUpdateAccount()
    const navigation = useAppNavigation()
    const { request: requestBottomSheet } = useBottomSheet()
    const { openViewPassphraseFlow } = useViewPassphraseFlow()
    const { openRevealPrivateKeyFlow } = useRevealPrivateKeyFlow()
    const isCloudBackupAvailable = useIsCloudBackupAvailable()
    const canCloudBackupAccount = useIsCloudBackupAvailableFor(account)
    const registeredChainIds = useRegisteredChainIds()
    const accountChainId = accountChainIdOf(account, registeredChainIds)
    const scope = useSelectedScope(accountChainId)
    const notificationsAddress = useNotificationsAddressResolver()(account)
    const canToggleNotifications = notificationsAddress !== undefined
    const sheetTitle = getAccountDisplayName(account, accountChainId)
    const address = addressOn(account, scope) ?? ''
    const isInBackup = useIsAccountInBackup(address)
    const isBackupOfAnotherHolder = useIsBackupOfAnotherHolder(account, address)
    const isCoveredByCloudBackup = useIsAccountCoveredByCloudBackup(account)
    const requiresMnemonicBackup = useRequiresMnemonicBackup(account)
    const launchBackupFlow = useBackupFlowLauncher()
    const [autoFunding, setAutoFunding] = useState<AccountAutoFunding>()
    const checkAutoFunding = useAccountAutoFundingCheck(account)

    useMultisigDetailsBackfill(account, scope)

    const canSign = useCanSignWith(account, scope.chainId)
    const canRekey = useCapability(rekeyRequirementFor(scope.chainId))
    const canUseMultisig = useCapability({
        platform: 'sharedAccounts',
        anyChain: 'multisig',
    })
    const isRekeyed = isDelegatedAccount(account, scope.chainId)
    // The phrase is the seed's, not a chain's: any chain the account still
    // signs for with its own key makes it worth showing.
    const canBackUpMnemonic = useCapability({ anyChain: 'mnemonicBackup' })
    const passphraseChainId = ownKeyChainIdOf(account, registeredChainIds)
    const passphraseAddress = passphraseChainId
        ? chainAccountOf(account, passphraseChainId)?.address
        : undefined
    const showPassphrase =
        canBackUpMnemonic &&
        hasRecoverySeed(account) &&
        passphraseAddress !== undefined
    // The chain supporting an Auth Account, not the remote switch on rekey
    // entry points: the warning is about what can manage the account.
    const canChainDelegate =
        accountsChainAdapters.has(scope.chainId) &&
        accountsChainAdapters.get(scope.chainId).authority !== undefined
    const canUndoRekey = canRekey && isRekeyed && canSign
    const privateKeyScope = useAccountCapabilityScope(account, 'privateKeys')
    const showPrivateKey =
        privateKeyScope !== null && standaloneSecretOf(account) === 'privateKey'
    const isSharedAccount = isMultisigAccount(account)
    const multisigParameters = useMemo(
        () => multisigParametersOf(account, scope.chainId),
        [account, scope.chainId],
    )
    const participantCount = multisigParameters?.addresses.length ?? 0

    const authority = useAuthorityOf(account, scope)
    const authAccount = useFindAccountByAddress(authority ?? '', scope)

    const handleViewPassphrase = useCallback(() => {
        if (!passphraseAddress) return
        // Dismiss the options menu first so we don't end up with the menu
        // sheet stacked under the PIN/acknowledge/display sheets.
        onClose()
        void openViewPassphraseFlow(passphraseAddress, account.id)
    }, [onClose, openViewPassphraseFlow, passphraseAddress, account.id])

    const handleWriteDownPassphrase = useCallback(() => {
        onClose()
        launchBackupFlow(account)
    }, [onClose, launchBackupFlow, account])

    const handleViewPrivateKey = useCallback(() => {
        if (!privateKeyScope) return
        // Dismissed first so the menu doesn't stay stacked under the PIN
        // and key sheets.
        onClose()
        void openRevealPrivateKeyFlow(account.id, privateKeyScope.chainId)
    }, [onClose, openRevealPrivateKeyFlow, account.id, privateKeyScope])

    const handleUndoRekey = useCallback(() => {
        onClose()
        navigation.navigate('UndoRekey', {
            screen: 'UndoRekeyConfirm',
            params: { sourceAddress: address },
        })
    }, [onClose, navigation, address])

    const handleExportShareAccount = useCallback(async () => {
        onClose()
        await requestBottomSheet<void>({
            contents: <ExportShareAccountContent accountAddress={address} />,
            options: {
                size: 'auto',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
    }, [onClose, requestBottomSheet, address])

    const handleOpenSharedAccountDetail = useCallback(async () => {
        if (!isMultisigAccount(account) || !multisigParameters) return
        onClose()
        const details: SharedAccountDetails = {
            name: sheetTitle,
            address,
            participantCount: multisigParameters.addresses.length,
            threshold: multisigParameters.threshold,
            addresses: [...multisigParameters.addresses],
        }
        await requestBottomSheet<void>({
            contents: <SharedAccountDetailsContent details={details} />,
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
    }, [
        onClose,
        requestBottomSheet,
        account,
        address,
        multisigParameters,
        sheetTitle,
    ])

    const handleOpenRename = useCallback(async () => {
        onClose()
        const newName = await requestBottomSheet<string>({
            contents: <RenameAccountContent accountId={account.id} />,
            options: {
                size: 'auto',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        if (!newName) return
        // The sheet's account is a copy from when it opened.
        const current = getAllAccounts().find(({ id }) => id === account.id)
        if (!current) return
        updateAccount({ ...current, name: newName })
        showToast(
            {
                title: t('account_options.rename_success'),
                body: '',
                type: 'success',
            },
            { delayLength: 'short' },
        )
    }, [onClose, requestBottomSheet, account.id, updateAccount, showToast, t])

    const handleToggleNotifications = useCallback(() => {
        if (notificationsAddress === undefined) return
        const currentlyEnabled = isAccountEnabled(notificationsAddress)
        // The sheet closes at once so the interaction feels immediate; the
        // confirmation waits for the backend, because before this
        // toast fired for a request that was never sent.
        onClose()
        void toggleAccountNotification(
            notificationsAddress,
            !currentlyEnabled,
        ).then(succeeded => {
            if (!succeeded) return
            showToast({
                title: currentlyEnabled
                    ? t('account_options.notifications_muted')
                    : t('account_options.notifications_unmuted'),
                body: '',
                type: 'success',
            })
        })
    }, [
        isAccountEnabled,
        toggleAccountNotification,
        notificationsAddress,
        showToast,
        t,
        onClose,
    ])

    const showRekeyedDependentsError = useCallback(
        (count: number) =>
            errorToast(
                t('account_options.remove_rekey_error_title'),
                t('account_options.remove_rekey_error_message', { count }),
            ),
        [errorToast, t],
    )

    /** Runs before the cloud-backup question, not with the removal: answering
     *  "Delete" would drop the backup copy of an account the guard then
     *  refuses to remove. */
    const blockedByRekeyedDependents = useCallback((): boolean => {
        const dependents = accountsDelegatedToAccount(account, getAllAccounts())
        if (dependents.length === 0) return false

        showRekeyedDependentsError(dependents.length)
        return true
    }, [account, showRekeyedDependentsError])

    const performRemoveAccount = useCallback(async () => {
        const hasOtherAccounts = accounts.length > 1
        recordRemovedAccount(account)
        try {
            await removeAccount(account.id)
        } catch (error) {
            if (!(error instanceof AccountIsAuthorityError)) {
                throw error
            }
            showRekeyedDependentsError(error.dependentCount)
            return
        }
        showToast(
            {
                title: t('account_options.remove_account_success_message'),
                body: '',
                type: 'success',
            },
            { delayLength: 'short' },
        )

        if (hasOtherAccounts) {
            navigation.navigate('TabBar', { screen: 'Home' })
        }
    }, [
        accounts,
        account,
        recordRemovedAccount,
        removeAccount,
        showRekeyedDependentsError,
        navigation,
        showToast,
        t,
    ])

    const [removeConfirmView, setRemoveConfirmView] =
        useState<RemoveConfirmView>('none')

    const {
        dependentCount,
        isChecking: isCheckingDependents,
        isUnverified: areDependentsUnverified,
    } = useNetworkDependentsQuery(account, {
        enabled: removeConfirmView !== 'none',
    })

    const removeNotice = useMemo((): Optional<RemoveNotice> => {
        if (isCheckingDependents) {
            return {
                title: t('account_options.remove_dependents_checking_title'),
                body: t('account_options.remove_dependents_checking_body'),
            }
        }
        if (dependentCount > 0) {
            return {
                title: t('account_options.remove_dependents_title', {
                    count: dependentCount,
                }),
                body: t('account_options.remove_dependents_body'),
            }
        }
        if (areDependentsUnverified) {
            return {
                title: t('account_options.remove_dependents_unverified_title'),
                body: t('account_options.remove_dependents_unverified_body'),
            }
        }
        return undefined
    }, [t, isCheckingDependents, dependentCount, areDependentsUnverified])

    const handleOpenRemoveConfirm = useCallback(() => {
        haptics.warning()
        // Render confirmation inline inside the already-open AccountOptions sheet
        // instead of opening a second BottomSheetModal. gorhom's stackBehavior='push'
        // causes the second modal's window to sit behind the first on iOS, making the
        // confirm button non-hittable in XCUITest regardless of timing.
        if (hasSigningKeys(account)) {
            setRemoveConfirmView('backup-warning')
        } else {
            setRemoveConfirmView('remove-confirm')
        }
    }, [account, haptics])

    const handleConfirmBackupWarning = useCallback(() => {
        setRemoveConfirmView('remove-confirm')
    }, [])

    const finishRemove = useCallback(() => {
        setRemoveConfirmView('none')
        onClose()
        // Asked again: a rekey can land while the backup choice is awaited.
        if (blockedByRekeyedDependents()) return
        void performRemoveAccount()
    }, [onClose, blockedByRekeyedDependents, performRemoveAccount])

    const { pendingKey: pendingBackupChoice, run: runBackupChoice } =
        useSingleFlight<BackupChoice>()

    /** Both branches record the backup choice before the account leaves the
     *  device: a refused choice would strand it in neither review bucket. */
    const finishRemoveWithBackupChoice = useCallback(
        async (
            choice: BackupChoice,
            choose: () => Promise<boolean>,
            errorKey: I18nKey,
        ) => {
            const isRecorded = await runBackupChoice(async () => {
                try {
                    return await choose()
                } catch (error) {
                    logger.warn('useAccountOptions: backup choice failed', {
                        address: address,
                        error: toError(error).message,
                    })
                    return false
                }
            }, choice)
            if (isRecorded === undefined) return
            if (!isRecorded) {
                errorToast(t(errorKey), '')
                return
            }
            finishRemove()
        },
        [runBackupChoice, errorToast, t, finishRemove, address],
    )

    const deleteFromBackup = useCallback(
        async () =>
            (await getBackupSyncManager().deleteAccountFromBackup(address, {
                accountId: account.id,
            })) !== 'refused',
        [address, account.id],
    )

    const handleDeleteFromBackup = useCallback(() => {
        return finishRemoveWithBackupChoice(
            'delete',
            deleteFromBackup,
            i18nKey('cloud_backup.accounts.delete_error'),
        )
    }, [finishRemoveWithBackupChoice, deleteFromBackup])

    const closeIfBlocked = useCallback((): boolean => {
        if (!blockedByRekeyedDependents()) return false
        setRemoveConfirmView('none')
        onClose()
        return true
    }, [blockedByRekeyedDependents, onClose])

    const continueRemove = useCallback(() => {
        // Asked again: a rekey can land while auto funding is checked or stopped.
        if (closeIfBlocked()) return
        if (isCloudBackupAvailable && isInBackup) {
            // The copy is another account's, so there is no choice: only what
            // this account wrote itself goes.
            if (isBackupOfAnotherHolder) {
                void finishRemoveWithBackupChoice(
                    'keep',
                    deleteFromBackup,
                    i18nKey('cloud_backup.accounts.keep_error'),
                )
                return
            }
            setRemoveConfirmView('cloud-backup-delete')
            return
        }
        finishRemove()
    }, [
        closeIfBlocked,
        isCloudBackupAvailable,
        isInBackup,
        isBackupOfAnotherHolder,
        finishRemoveWithBackupChoice,
        deleteFromBackup,
        finishRemove,
    ])

    // The auto funding check and stop wait on the network, and the backup state
    // can change under them.
    const continueRemoveRef = useRef(continueRemove)
    useEffect(() => {
        continueRemoveRef.current = continueRemove
    }, [continueRemove])
    const handleConfirmAutoFunding = useCallback(
        () => continueRemoveRef.current(),
        [],
    )

    const { isPending: isCheckingAutoFunding, run: runAutoFundingCheck } =
        useSingleFlight()
    const isMountedRef = useRef(true)
    useEffect(() => {
        isMountedRef.current = true
        return () => {
            isMountedRef.current = false
        }
    }, [])

    const handleConfirmRemove = useCallback(async () => {
        if (closeIfBlocked()) return
        // Removing the account deletes the only key here that can stop it.
        const found = await runAutoFundingCheck(checkAutoFunding)
        // Closing the sheet during the check calls the removal off.
        if (found === undefined || !isMountedRef.current) return
        if (found.scopes.length > 0) {
            setAutoFunding(found)
            setRemoveConfirmView('card-auto-funding')
            return
        }
        continueRemoveRef.current()
    }, [closeIfBlocked, runAutoFundingCheck, checkAutoFunding])

    const handleKeepInBackup = useCallback(() => {
        return finishRemoveWithBackupChoice(
            'keep',
            () => getBackupSyncManager().keepAccountInBackup(address),
            i18nKey('cloud_backup.accounts.keep_error'),
        )
    }, [finishRemoveWithBackupChoice, address])

    const handleCancelRemove = useCallback(() => {
        setRemoveConfirmView('none')
    }, [])

    const notificationsEnabled = isAccountEnabled(notificationsAddress ?? '')
    // Mirrors NotificationSettingsList: disable the row instead of letting a
    // tap silently resolve `false` while a toggle for this address is
    // already in flight (docs/OFFLINE_PAUSED_STATE.md). Note this only
    // reflects toggles started by *this* hook instance — see the caveat on
    // `isTogglePending` in useAccountNotificationToggle.ts.
    const isNotificationTogglePending = isTogglePending(
        notificationsAddress ?? '',
    )

    const networks = useAccountNetworks({ account, onClose, onShowAddress })

    const topActions = useMemo(() => {
        const items: SheetOption[] = [
            {
                id: 'rename-account',
                icon: 'edit-pen',
                title: t('account_options.rename_account'),
                onPress: () => void handleOpenRename(),
            },
        ]

        if (canToggleNotifications) {
            items.push({
                id: 'toggle-notifications',
                icon: 'bell',
                title: notificationsEnabled
                    ? t('account_options.mute_notifications')
                    : t('account_options.unmute_notifications'),
                onPress: handleToggleNotifications,
                disabled: isNotificationTogglePending,
            })
        }

        items.push({
            id: 'remove-account',
            icon: 'unlink',
            title: t('account_options.remove_account'),
            onPress: () => void handleOpenRemoveConfirm(),
            variant: 'destructive',
        })

        if (showPassphrase) {
            items.push({
                id: 'view-passphrase',
                icon: 'key',
                title: t('account_options.view_passphrase'),
                onPress: handleViewPassphrase,
            })
        }

        if (showPrivateKey) {
            items.push({
                id: 'view-private-key',
                icon: 'key',
                title: t('account_options.view_private_key'),
                onPress: handleViewPrivateKey,
            })
        }

        return items
    }, [
        t,
        showPassphrase,
        showPrivateKey,
        canToggleNotifications,
        notificationsEnabled,
        isNotificationTogglePending,
        handleViewPassphrase,
        handleViewPrivateKey,
        handleOpenRename,
        handleToggleNotifications,
        handleOpenRemoveConfirm,
    ])

    const sharedAccountOptions = useMemo((): SheetOption[] => {
        if (!isSharedAccount || !canUseMultisig) return []
        return [
            {
                id: 'shared-account-detail',
                icon: 'people',
                title: t('account_options.shared_account_detail', {
                    count: participantCount,
                }),
                onPress: () => void handleOpenSharedAccountDetail(),
            },
            // Export stays available regardless of signing: it only reads metadata.
            {
                id: 'export-share-account',
                icon: 'share',
                title: t('account_options.export_share_account'),
                onPress: () => void handleExportShareAccount(),
            },
        ]
    }, [
        t,
        isSharedAccount,
        canUseMultisig,
        participantCount,
        handleOpenSharedAccountDetail,
        handleExportShareAccount,
    ])

    const writeDownPassphraseOption = useMemo((): Optional<SheetOption> => {
        if (
            !showPassphrase ||
            !isCoveredByCloudBackup ||
            !requiresMnemonicBackup
        ) {
            return undefined
        }
        return {
            id: 'write-down-passphrase',
            icon: 'shield-check',
            title: t('account_options.write_down_passphrase'),
            subtitle: t('account_options.write_down_passphrase_subtitle'),
            onPress: handleWriteDownPassphrase,
        }
    }, [
        t,
        showPassphrase,
        isCoveredByCloudBackup,
        requiresMnemonicBackup,
        handleWriteDownPassphrase,
    ])

    const backupWarningCopy = backupWarningCopyFor({
        isPrivateKey: standaloneSecretOf(account) === 'privateKey',
        canHaveAuthAccount: canChainDelegate || isRekeyed,
    })
    const backupWarningMessage = t(
        canCloudBackupAccount
            ? backupWarningCopy.withCloudBackup
            : backupWarningCopy.plain,
    )

    return {
        sheetTitle,
        topActions,
        sharedAccountOptions,
        writeDownPassphraseOption,
        networks,
        backupWarningMessage,
        isRekeyed,
        canUndoRekey,
        authAccount: authAccount ?? undefined,
        authAddress: authority ?? undefined,
        handleUndoRekey,
        removeConfirmView,
        removeNotice,
        isCheckingDependents,
        handleConfirmBackupWarning,
        handleConfirmRemove,
        isCheckingAutoFunding,
        autoFunding,
        handleConfirmAutoFunding,
        handleDeleteFromBackup,
        handleKeepInBackup,
        pendingBackupChoice,
        handleCancelRemove,
        handleToggleNotifications,
    }
}
