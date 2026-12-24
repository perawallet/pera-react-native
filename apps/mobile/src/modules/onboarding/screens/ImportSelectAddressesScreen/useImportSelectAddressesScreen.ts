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

import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import {
    type RouteProp,
    useNavigation,
    useRoute,
} from '@react-navigation/native'
import {
    getAllAccounts,
    useAllAccounts,
    withAccountNames,
    useSetAccounts,
    useSelectedAccountId,
    useHDImportSession,
    chainAccountOf,
    hdIndexOf,
    importableCandidate,
    isFoundActiveOnlyElsewhere,
    signingKeyOn,
    useSyncCandidateAccounts,
    type HdIndexLimit,
    type LocalAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { type ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useMarkMnemonicBackupComplete } from '@perawallet/wallet-core-backup'
import { useKMS } from '@perawallet/wallet-core-kms'
import {
    deferToNextCycle,
    logger,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useLanguage } from '@hooks/useLanguage'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useAddressSelection } from '@hooks/useAddressSelection'
import { useToast } from '@hooks/useToast'
import { useHaptics } from '@hooks/useHaptics'
import { networkListOf } from '@modules/chain-ui'
import {
    useExitAccountFlow,
    useDelegationScanNoticeResult,
    REKEY_SCAN_UNAVAILABLE,
} from '@modules/onboarding/hooks'
import { accountFunnel } from '@utils/accountFunnel'
import type { OnboardingStackParamList } from '../../routes/types'

type ImportSelectAddressesRouteProp = RouteProp<
    OnboardingStackParamList,
    'ImportSelectAddresses'
>

export type UseImportSelectAddressesScreenResult = {
    accounts: LocalAccount[]
    selectedAccountIds: Set<string>
    isAllSelected: boolean
    areAllImported: boolean
    canContinue: boolean
    isProcessing: boolean
    importedAccountIds: Set<string>
    /** The networks the search couldn't check, as a list to read aloud; undefined when it checked them all. */
    uncheckedNetworks: Optional<string>
    /** An import whose search left networks unchecked can search the wallet again. */
    canRetryNetworks: boolean
    /** The search stopped at its index limits, so more accounts may lie past them. */
    isLimitReached: boolean
    /** An import whose search stopped at its limits can search past them. */
    canScanFurther: boolean
    /** Some account holds more than one distinct address, so rows and copy speak of accounts rather than addresses. */
    hasLinkedAddresses: boolean
    toggleSelection: (accountId: string) => void
    toggleSelectAll: () => void
    handleContinue: () => void
    handleRetryNetworks: () => void
    handleScanFurther: () => void
    t: (key: string, options?: Record<string, unknown>) => string
}

const addressOn = (account: WalletAccount, chainId: ChainId): string =>
    chainAccountOf(account, chainId)?.address ?? ''

export function useImportSelectAddressesScreen(): UseImportSelectAddressesScreenResult {
    const { params } = useRoute<ImportSelectAddressesRouteProp>()
    const { accounts } = params
    const isImportMode = 'mode' in params && params.mode === 'import'
    const importWalletKeyId = isImportMode ? params.walletKeyId : null
    const failedChainIds = isImportMode ? params.failedChainIds : undefined
    const isOriginFallback = isImportMode ? params.isOriginFallback : undefined
    const reachedLimits = isImportMode ? params.reachedLimits : undefined
    const isLimitReached = (reachedLimits?.length ?? 0) > 0

    const { t } = useLanguage()
    const { errorToast } = useToast()
    const haptics = useHaptics()
    const liveAccounts = useAllAccounts()
    // Frozen when the user taps Import: the commit writes the selection into
    // the store, and reading it live would flip every row to "already
    // imported" (and the screen to its all-imported state) mid-import.
    const [frozenAccounts, setFrozenAccounts] =
        useState<Optional<WalletAccount[]>>()
    const allAccounts = frozenAccounts ?? liveAccounts
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const addressOf = useCallback(
        (account: WalletAccount) => addressOn(account, scope.chainId),
        [scope.chainId],
    )
    const { commitImport, cancelImport } = useHDImportSession(scope)
    const markBackupComplete = useMarkMnemonicBackupComplete()
    const navigation = useAppNavigation()
    const reactNavigation = useNavigation()

    const { exitAccountFlow, exitFailedAccountFlow } = useExitAccountFlow()
    const { scanRekeyed } = useDelegationScanNoticeResult()
    const { setSelectedAccountId } = useSelectedAccountId()
    const { setAccounts } = useSetAccounts()
    const { seedIdOf } = useKMS()

    // An account already held is shown whole and disabled; any other shows
    // and imports only the addresses no other account holds.
    const importable = useMemo(
        () =>
            new Map(
                accounts.map(acc => [
                    acc.id,
                    importableCandidate(allAccounts, acc),
                ]),
            ),
        [accounts, allAccounts],
    )

    const importedAccountIds = useMemo(
        () =>
            new Set(
                accounts.flatMap(acc =>
                    importable.get(acc.id) ? [] : [acc.id],
                ),
            ),
        [accounts, importable],
    )

    // A new account shows, and is saved with, the name the store would give it.
    const candidates = useMemo(() => {
        const drafts = accounts.map(acc => importable.get(acc.id) ?? acc)
        const nameById = new Map(
            withAccountNames([
                ...allAccounts,
                ...drafts.filter(acc => !importedAccountIds.has(acc.id)),
            ]).map(acc => [acc.id, acc.name]),
        )
        return drafts.map(acc =>
            importedAccountIds.has(acc.id)
                ? acc
                : { ...acc, name: nameById.get(acc.id) ?? acc.name },
        )
    }, [accounts, allAccounts, importable, importedAccountIds])

    const newAccounts = useMemo(
        () => candidates.filter(acc => !importedAccountIds.has(acc.id)),
        [candidates, importedAccountIds],
    )

    const selectableAccountIds = useMemo(
        () => newAccounts.map(acc => acc.id),
        [newAccounts],
    )

    const hasLinkedAddresses = useMemo(
        () =>
            candidates.some(
                acc =>
                    new Set(
                        Object.values(acc.chains).flatMap(entry =>
                            entry ? [entry.address] : [],
                        ),
                    ).size > 1,
            ),
        [candidates],
    )

    useSyncCandidateAccounts(candidates)

    const {
        selectedAddresses: selectedAccountIds,
        isAllSelected,
        toggle: toggleSelection,
        toggleSelectAll,
    } = useAddressSelection(selectableAccountIds, {
        initial: selectableAccountIds,
        disabledAddresses: importedAccountIds,
    })
    const [isProcessing, setIsProcessing] = useState(false)
    const hasCommittedRef = useRef(false)
    // The search screen takes the session over, so leaving must not cancel it.
    const isRetryingRef = useRef(false)

    const handleContinue = useCallback(async () => {
        setIsProcessing(true)
        setFrozenAccounts(allAccounts)

        void deferToNextCycle(async () => {
            const accountsToAdd = newAccounts.filter(acc =>
                selectedAccountIds.has(acc.id),
            )

            const before = getAllAccounts()
            try {
                if (isImportMode && importWalletKeyId) {
                    let committed: LocalAccount[] = []
                    if (accountsToAdd.length > 0) {
                        committed = await commitImport({
                            walletKeyId: importWalletKeyId,
                            selectedAccounts: accountsToAdd,
                        })
                        hasCommittedRef.current = true
                        setSelectedAccountId(accountsToAdd[0].id)
                    } else {
                        // Re-import path: every selected account was already in
                        // the store, so there's nothing to commit. The session
                        // still proved possession, so it is cancelled here and
                        // not by the beforeRemove listener.
                        cancelImport()
                        hasCommittedRef.current = true
                    }
                    accountFunnel.added('import_phrase', scope.chainId, before)
                    // Re-entering the mnemonic proves possession of every
                    // account on this seed. Marks what commit stored, which can
                    // hold a default chain's key the candidate lacked.
                    const seedSiblings = allAccounts.filter(
                        a =>
                            seedIdOf(signingKeyOn(a, scope.chainId)) ===
                            importWalletKeyId,
                    )
                    for (const account of [...committed, ...seedSiblings]) {
                        markBackupComplete(account)
                    }
                } else if (accountsToAdd.length > 0) {
                    // Read the store fresh: this is a replace-array write,
                    // and a concurrent store write since render must not be
                    // dropped with the stale snapshot.
                    const currentAccounts = getAllAccounts()
                    setAccounts([...currentAccounts, ...accountsToAdd])
                    accountFunnel.added('import_phrase', scope.chainId, before)
                    hasCommittedRef.current = true
                    setSelectedAccountId(accountsToAdd[0].id)
                }

                // The bip39 seed id scopes the same-seed sibling scan set
                // below. The discovered candidate accounts in `accounts`
                // carry derived child ids on `keyPairId`; resolve the parent
                // to match.
                const walletKeyId =
                    importWalletKeyId ??
                    seedIdOf(signingKeyOn(accounts[0], scope.chainId))
                if (!walletKeyId) {
                    exitAccountFlow()
                    return
                }
                // Only scan addresses the wallet actually holds after this
                // step: the freshly imported selection plus HD siblings
                // already in the store. Scanning unselected discovered
                // addresses would let the user persist watch accounts
                // rekeyed to an auth address we don't hold.
                const scanAddresses = [
                    ...new Set(
                        [
                            ...accountsToAdd.map(addressOf),
                            ...allAccounts
                                .filter(a => hdIndexOf(a) !== undefined)
                                .filter(
                                    a =>
                                        seedIdOf(
                                            signingKeyOn(a, scope.chainId),
                                        ) === walletKeyId,
                                )
                                .map(addressOf),
                        ].filter(address => address !== ''),
                    ),
                ]
                // Skipped only when discovery checked Algorand, found none of the selection active
                // there, and the selection is the whole scan set: an already-held sibling of the
                // same seed may have accounts rekeyed to it since it was imported. A later "Scan
                // for rekeyed accounts" still finds any.
                const selectedAddresses = new Set(accountsToAdd.map(addressOf))
                const isScanSetTheSelection = scanAddresses.every(address =>
                    selectedAddresses.has(address),
                )
                const isRekeyScanNeeded =
                    failedChainIds?.includes(ALGORAND_CHAIN_ID) === true ||
                    !isScanSetTheSelection ||
                    !isFoundActiveOnlyElsewhere(
                        accountsToAdd,
                        ALGORAND_CHAIN_ID,
                    )
                const discoveredRekeyedAccounts = isRekeyScanNeeded
                    ? await scanRekeyed(scanAddresses)
                    : []

                if (
                    discoveredRekeyedAccounts === REKEY_SCAN_UNAVAILABLE ||
                    discoveredRekeyedAccounts.length === 0
                ) {
                    // A single freshly-imported account gets a naming step so
                    // the user can confirm a custom name; NameAccount renames
                    // the committed account and exits the flow on confirm.
                    // Multi-address imports keep their auto-generated names.
                    if (isImportMode && accountsToAdd.length === 1) {
                        navigation.replace('NameAccount', {
                            account: accountsToAdd[0],
                        })
                    } else {
                        // No naming step, so no confetti: this is the success moment.
                        if (accountsToAdd.length > 0) haptics.success()
                        exitAccountFlow()
                    }
                } else {
                    navigation.replace('ImportRekeyedAddresses', {
                        accounts: discoveredRekeyedAccounts,
                        hasImportedAccounts: accountsToAdd.length > 0,
                    })
                }
            } catch (error) {
                logger.error('Account import flow failed', {
                    source: 'useImportSelectAddressesScreen',
                    isImportMode,
                    error,
                })
                // Anything after the accounts are persisted (naming, backup
                // flag, navigation) failing must not be reported as a failed
                // import: the user holds the account, and their retry would
                // then say "already added".
                if (!hasCommittedRef.current) {
                    accountFunnel.failed('import_phrase', error)
                    // Not showError: an unrecognised error would fall through to generic copy instead of this step's.
                    errorToast(
                        t('onboarding.import_account.failed_title'),
                        t('onboarding.import_account.failed_body'),
                    )
                    exitFailedAccountFlow()
                    return
                }
                exitAccountFlow()
            } finally {
                setIsProcessing(false)
            }
        })
    }, [
        accounts,
        newAccounts,
        selectedAccountIds,
        allAccounts,
        isImportMode,
        importWalletKeyId,
        commitImport,
        cancelImport,
        markBackupComplete,
        scanRekeyed,
        exitAccountFlow,
        exitFailedAccountFlow,
        navigation,
        setSelectedAccountId,
        setAccounts,
        seedIdOf,
        errorToast,
        haptics,
        t,
        scope.chainId,
        addressOf,
        failedChainIds,
    ])

    useEffect(() => {
        if (!isImportMode) return
        const unsub = reactNavigation.addListener('beforeRemove', () => {
            // beforeRemove fires after navigation.replace too, so guard on a
            // commit flag rather than isProcessing (which the success path
            // resets in finally before this listener runs).
            if (!hasCommittedRef.current && !isRetryingRef.current) {
                cancelImport()
            }
        })
        return unsub
    }, [isImportMode, reactNavigation, cancelImport])

    const uncheckedNetworks = failedChainIds?.length
        ? networkListOf(failedChainIds, t)
        : undefined
    const canRetryNetworks =
        importWalletKeyId !== null &&
        uncheckedNetworks !== undefined &&
        !isProcessing

    // Searches every network again, not only the unchecked ones: a walk over
    // some chains alone lists accounts without the others' addresses. The new
    // search adds to this one, so a retry that hears from less loses nothing.
    const searchAgain = useCallback(
        (extendLimits?: HdIndexLimit[]) => {
            if (!importWalletKeyId) return
            isRetryingRef.current = true
            navigation.replace('SearchAccounts', {
                mode: 'import',
                walletKeyId: importWalletKeyId,
                previous: {
                    accounts,
                    failedChainIds: failedChainIds ?? [],
                    isOriginFallback,
                    reachedLimits,
                },
                extendLimits,
            })
        },
        [
            importWalletKeyId,
            navigation,
            accounts,
            failedChainIds,
            isOriginFallback,
            reachedLimits,
        ],
    )
    const handleRetryNetworks = useCallback(() => searchAgain(), [searchAgain])
    const handleScanFurther = useCallback(
        () => searchAgain(reachedLimits),
        [searchAgain, reachedLimits],
    )
    const canScanFurther =
        importWalletKeyId !== null && isLimitReached && !isProcessing

    const areAllImported = newAccounts.length === 0
    const canContinue = areAllImported || selectedAccountIds.size > 0

    return {
        accounts: candidates,
        selectedAccountIds,
        isAllSelected,
        areAllImported,
        canContinue,
        isProcessing,
        importedAccountIds,
        uncheckedNetworks,
        canRetryNetworks,
        isLimitReached,
        canScanFurther,
        hasLinkedAddresses,
        toggleSelection,
        toggleSelectAll,
        handleContinue: () => void handleContinue(),
        handleRetryNetworks,
        handleScanFurther,
        t,
    }
}
