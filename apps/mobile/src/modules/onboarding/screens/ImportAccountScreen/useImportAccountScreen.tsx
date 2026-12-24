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

import React, { useState, useCallback, useMemo, useEffect } from 'react'
import { Linking } from 'react-native'

import { type RouteProp, useRoute } from '@react-navigation/native'
import {
    i18nKey,
    isPostQuantumScheme,
} from '@perawallet/wallet-core-chain-contract'
import {
    getAllAccounts,
    consumePendingImportMnemonic,
    DuplicateAccountError,
    localKeyKindOf,
    type LocalKeySeed,
    setPendingImportMnemonic,
    useFindAlternateImportKinds,
    useImportAccount,
} from '@perawallet/wallet-core-accounts'
import {
    secureBackupRecoveryWordCount,
    useMarkMnemonicBackupComplete,
} from '@perawallet/wallet-core-backup'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { config } from '@perawallet/wallet-core-config'
import { InvalidMnemonicError, zeroBytes } from '@perawallet/wallet-core-kms'
import { isMasterKeyReadError } from '@perawallet/wallet-extension-provider'

import { accountFunnel } from '@utils/accountFunnel'
import type { OnboardingStackParamList } from '../../routes/types'
import type { UseImportAccountScreenResult } from './types'
import { useToast } from '@hooks/useToast'
import { useLanguage } from '@hooks/useLanguage'
import { useAppNavigation } from '@hooks/useAppNavigation'
import {
    deferToNextCycle,
    logger,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useClipboard } from '@hooks/useClipboard'
import { useCapability } from '@hooks/useCapability'
import { useModalState } from '@hooks/useModalState'
import { useTabHandoff } from '@hooks/useTabHandoff'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useMnemonicWordEntry } from '@modules/onboarding/hooks'
import { useScannedRecoveryPhrase } from '../../hooks/useScannedRecoveryPhrase'
import {
    ImportAccountSupportOptionsContent,
    type ImportAccountSupportOptionsContentResult,
} from './ImportAccountSupportOptionsContent'
import {
    QuantumPassphraseDetectedContent,
    type QuantumPassphraseDetectedContentResult,
} from './QuantumPassphraseDetectedContent'

export function useImportAccountScreen(): UseImportAccountScreenResult {
    const {
        params: { accountType, wordCount },
    } = useRoute<RouteProp<OnboardingStackParamList, 'ImportAccount'>>()
    const navigation = useAppNavigation()
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const importAccount = useImportAccount(scope)
    const findAlternateImportKinds = useFindAlternateImportKinds(scope)
    const isQuantumEnabled = useCapability({
        platform: 'quantum',
        anyChain: 'quantumAccounts',
    })
    const markBackupComplete = useMarkMnemonicBackupComplete()
    const { errorToast } = useToast()
    const { t } = useLanguage()
    const { readScannedRecoveryPhrase } = useScannedRecoveryPhrase(
        scope.chainId,
    )
    const { request: requestBottomSheet } = useBottomSheet()
    const { readText } = useClipboard()

    const importKind = localKeyKindOf(scope.chainId, accountType)
    const mnemonicLength = wordCount ?? importKind?.mnemonicWordCounts[0] ?? 0

    const isQuantum =
        importKind !== undefined &&
        isPostQuantumScheme(importKind.signingScheme)
    const titleKey = isQuantum
        ? i18nKey('onboarding.import_account.quantum_title')
        : i18nKey('onboarding.import_account.title')
    // An ASB recovery key is a valid BIP-39 phrase of the same length, so only copy can steer it away.
    const secureBackupNoteKey =
        mnemonicLength === secureBackupRecoveryWordCount(scope.chainId)
            ? i18nKey('onboarding.import_account.twelve_word_info_note')
            : null
    const infoNoteKey = isQuantum
        ? i18nKey('onboarding.import_account.quantum_info_note')
        : secureBackupNoteKey

    const onTooManyWords = useCallback(() => {
        errorToast(
            t('onboarding.import_account.invalid_mnemonic_title'),
            t('onboarding.import_account.invalid_mnemonic_body'),
        )
    }, [errorToast, t])

    const onInsufficientSlots = useCallback(() => {
        errorToast(
            t('onboarding.import_account.insufficient_slots_title'),
            t('onboarding.import_account.insufficient_slots_body'),
        )
    }, [errorToast, t])

    const {
        words,
        focused,
        suggestions,
        setFocused,
        updateWord,
        handleWordChange,
        handleSelectSuggestion,
        refCallbacks,
        handleSubmitEditing,
        invalidWordIndices,
        areAllWordsValid,
        getMnemonicIndices,
    } = useMnemonicWordEntry({
        wordCount: mnemonicLength,
        onTooManyWords,
        onInsufficientSlots,
    })

    const [processing, setProcessing] = useState(false)
    const {
        isOpen: isQRScannerVisible,
        open: openQRScanner,
        close: handleCloseQRScanner,
    } = useModalState()

    const canImport = useMemo(() => areAllWordsValid, [areAllWordsValid])

    // Pre-populate the passphrase from a scanned QR / recover-address deeplink
    // so the user reviews and confirms the words before importing. The mnemonic
    // is handed off via an in-memory store (as scrubbable bytes, not a route
    // param) so the secret never enters the navigation state tree; consuming it
    // here reads and scrubs the store in one step. Runs once on mount;
    // `updateWord` distributes a full space-separated mnemonic across the word
    // fields starting at index 0.
    useEffect(() => {
        const pendingMnemonic = consumePendingImportMnemonic()
        if (pendingMnemonic) {
            updateWord(pendingMnemonic, 0)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // A quantum passphrase is also 25 words, so importing one as a standard
    // account would mint a different, empty account. Undefined means import nothing.
    // Without platform quantum support there is no Falcon to derive with.
    const resolveImportType = useCallback(
        async (
            mnemonicIndices: Uint16Array,
        ): Promise<Optional<LocalKeySeed>> => {
            if (accountType !== null || !isQuantumEnabled) {
                return accountType
            }
            const [alternate] = await findAlternateImportKinds(
                accountType,
                mnemonicIndices,
            )
            if (!alternate) return accountType

            // The overlay is a native modal drawn above every bottom sheet, so it must be down while the sheet waits for a tap.
            setProcessing(false)
            const choice =
                await requestBottomSheet<QuantumPassphraseDetectedContentResult>(
                    {
                        contents: (
                            <QuantumPassphraseDetectedContent
                                address={alternate.address}
                            />
                        ),
                        options: {
                            size: 'auto',
                            enablePanDownToClose: true,
                            autoCreateContainer: false,
                        },
                    },
                )
            if (choice !== 'import-quantum') return undefined

            setProcessing(true)
            // importAccount runs the Falcon keygens synchronously before its first await, so let the overlay paint first.
            await deferToNextCycle()
            return alternate.seed
        },
        [
            accountType,
            findAlternateImportKinds,
            isQuantumEnabled,
            requestBottomSheet,
        ],
    )

    const handleImportAccount = useCallback(() => {
        setProcessing(true)
        void deferToNextCycle(async () => {
            // Zeroable indices straight from the slot state — no mnemonic
            // string or word array is assembled on the import path.
            // `canImport` already gates on every word being a wordlist word,
            // so null only means an out-of-band invocation.
            const mnemonicIndices = getMnemonicIndices()
            if (!mnemonicIndices) {
                errorToast(
                    t('onboarding.import_account.invalid_mnemonic_title'),
                    t('onboarding.import_account.invalid_mnemonic_body'),
                )
                setProcessing(false)
                return
            }

            try {
                const seed = await resolveImportType(mnemonicIndices)
                if (seed === undefined) return

                const before = getAllAccounts()
                const result = await importAccount({ mnemonicIndices, seed })
                // A multichain phrase saves nothing yet; choosing its accounts does.
                accountFunnel.added('import_phrase', scope.chainId, before)

                if (Array.isArray(result)) {
                    // Quantum import: one 25-word phrase backs up every
                    // derivation that got minted, so mark them all complete;
                    // the first entry (canonical when it was minted, else
                    // the sole legacy import) carries the flow forward.
                    result.forEach(account => markBackupComplete(account))
                    navigation.replace('SearchAccounts', {
                        account: result[0],
                    })
                } else if ('walletKeyId' in result) {
                    navigation.replace('SearchAccounts', {
                        mode: 'import',
                        walletKeyId: result.walletKeyId,
                    })
                } else {
                    markBackupComplete(result)
                    navigation.replace('SearchAccounts', { account: result })
                }
            } catch (e) {
                accountFunnel.failed('import_phrase', e)
                const isDuplicate = e instanceof DuplicateAccountError
                // Not showError: it would show the generic account copy, not the duplicate-specific strings.
                if (!isDuplicate && isMasterKeyReadError(e)) {
                    logger.warn('Import account failed: master key unreadable')
                    errorToast(
                        t('onboarding.import_account.failed_title'),
                        t('errors.kms.master_key_unreadable'),
                    )
                    return
                }
                logger.error('Import account failed', { error: e })
                if (e instanceof InvalidMnemonicError) {
                    errorToast(
                        t('onboarding.import_account.invalid_mnemonic_title'),
                        t('onboarding.import_account.invalid_checksum_body'),
                    )
                    return
                }
                errorToast(
                    t(
                        isDuplicate
                            ? 'onboarding.import_account.duplicate_account_title'
                            : 'onboarding.import_account.failed_title',
                    ),
                    t(
                        isDuplicate
                            ? 'onboarding.import_account.duplicate_account_body'
                            : 'onboarding.import_account.failed_body',
                    ),
                )
            } finally {
                zeroBytes(mnemonicIndices)
                setProcessing(false)
            }
        })
    }, [
        importAccount,
        scope.chainId,
        resolveImportType,
        markBackupComplete,
        getMnemonicIndices,
        navigation,
        errorToast,
        t,
    ])

    const handlePastePassphrase = useCallback(async () => {
        const content = await readText()

        if (content) {
            updateWord(content, 0)
        }
    }, [updateWord, readText])

    const { shouldHandOff, openTab } = useTabHandoff('recover-qr')

    // The tab restarts on the options screen, whose scan fills this screen
    // the same way once the QR resolves.
    const handleScanQRCode = useCallback(() => {
        if (shouldHandOff) {
            void openTab()
            return
        }
        openQRScanner()
    }, [shouldHandOff, openTab, openQRScanner])

    const handleQRScannerSuccess = useCallback(
        (scanned: string) => {
            handleCloseQRScanner()

            const phrase = readScannedRecoveryPhrase(scanned)
            if (!phrase) return

            if (phrase.wordCount === mnemonicLength) {
                updateWord(phrase.mnemonic, 0)
                return
            }

            // The scan is a different length than this entry (12 words on the
            // 24-word screen), so reopen the entry for the phrase's own kind.
            setPendingImportMnemonic(phrase.mnemonic)
            navigation.replace('ImportAccount', {
                accountType: phrase.seed,
                wordCount: phrase.wordCount,
            })
        },
        [
            handleCloseQRScanner,
            readScannedRecoveryPhrase,
            mnemonicLength,
            updateWord,
            navigation,
        ],
    )

    const handleLearnMore = useCallback(() => {
        void Linking.openURL(config.recoveryPassphraseSupportUrl)
    }, [])

    const handleOpenSupportOptions = useCallback(async () => {
        const result =
            await requestBottomSheet<ImportAccountSupportOptionsContentResult>({
                contents: <ImportAccountSupportOptionsContent />,
                options: {
                    size: 'auto',
                    enablePanDownToClose: true,
                    autoCreateContainer: false,
                },
            })
        if (!result) return
        if (result === 'paste') {
            await handlePastePassphrase()
        } else if (result === 'scan') {
            handleScanQRCode()
        } else if (result === 'learn-more') {
            handleLearnMore()
        }
    }, [
        requestBottomSheet,
        handlePastePassphrase,
        handleScanQRCode,
        handleLearnMore,
    ])

    return {
        words,
        focused,
        setFocused,
        canImport,
        invalidWordIndices,
        processing,
        updateWord,
        handleWordChange: (word: string, index: number) =>
            void handleWordChange(word, index),
        handleImportAccount,
        mnemonicLength,
        titleKey,
        infoNoteKey,
        t,
        handleOpenSupportOptions: () => void handleOpenSupportOptions(),
        isQRScannerVisible,
        handleCloseQRScanner,
        handleQRScannerSuccess,
        suggestions,
        handleSelectSuggestion,
        refCallbacks,
        handleSubmitEditing,
    }
}
