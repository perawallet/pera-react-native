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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    normalizeBackupEncryptionKey,
    parseBackupEncryptionKey,
    readCloudBackupImportedKey,
    useCloudBackupRestoreDraftStore,
    type BackupEncryptionKey,
    type RestoreCloudBackupVariables,
} from '@perawallet/wallet-core-backup'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useHaptics } from '@hooks/useHaptics'
import { useLanguage } from '@hooks/useLanguage'
import { useRequirePinVerification } from '@modules/security'
import {
    useCloudBackupRestoreProgress,
    type UseCloudBackupRestoreProgressResult,
} from '../../hooks/useCloudBackupRestoreProgress'
import { usePrepareCloudBackupRestore } from '../../hooks/usePrepareCloudBackupRestore'

type Translate = ReturnType<typeof useLanguage>['t']

/**
 * Scrubs the entered recovery phrase on unmount. This is where the manual
 * restore flow consumes the mnemonic the passphrase screen wrote, so success,
 * back-out and any other exit from that flow all pass through here. The
 * account choice sits above this screen, so the phrase outlives it until the
 * flow exits. A key read from a file stays: going back to correct a word
 * must not ask for the file again, and the passphrase screen clears it when
 * the flow is left.
 */
const useRestoreDraft = (): boolean => {
    const hasMnemonic = useCloudBackupRestoreDraftStore(
        state =>
            state.mnemonicIndices !== null || state.mnemonicRawBytes !== null,
    )
    const clearMnemonic = useCloudBackupRestoreDraftStore(
        state => state.clearMnemonic,
    )

    useEffect(() => () => clearMnemonic(), [clearMnemonic])

    return hasMnemonic
}

// The file's Argon2id settings belong to its salt; an edited key is restored
// like a typed one, on this build's defaults. `null` for a key that can't be one.
const restoreVariablesFor = (
    key: string,
    importedKey: Nullable<BackupEncryptionKey>,
): Nullable<RestoreCloudBackupVariables> => {
    if (key === importedKey?.salt) {
        return { ...importedKey, credentialsConfirmed: true }
    }
    const salt = parseBackupEncryptionKey(key)
    return salt === null ? null : { salt, credentialsConfirmed: true }
}

const useRestoreRunner = (
    prepare: (variables: RestoreCloudBackupVariables) => void,
    hasMnemonic: boolean,
    key: string,
    importedKey: Nullable<BackupEncryptionKey>,
    onInvalidKey: () => void,
): (() => void) => {
    const { requirePinVerification } = useRequirePinVerification()
    // The PIN sheet takes a moment to mount, and a second tap in that window
    // would open a second one.
    const isStartingRef = useRef(false)

    const start = useCallback(async () => {
        if (!hasMnemonic || key.length === 0 || isStartingRef.current) return
        const variables = restoreVariablesFor(key, importedKey)
        if (variables === null) {
            onInvalidKey()
            return
        }
        isStartingRef.current = true
        try {
            if (!(await requirePinVerification())) return
            prepare(variables)
        } finally {
            isStartingRef.current = false
        }
    }, [
        hasMnemonic,
        key,
        importedKey,
        onInvalidKey,
        prepare,
        requirePinVerification,
    ])

    return useCallback(() => void start(), [start])
}

type UseCloudBackupRestoreEncryptionKeyScreenResult = {
    t: Translate
    encryptionKey: string
    isRestoring: boolean
    restoreProgress: UseCloudBackupRestoreProgressResult
    canRestore: boolean
    keyError: Nullable<string>
    handleKeyChange: (value: string) => void
    handleRestore: () => void
}

export const useCloudBackupRestoreEncryptionKeyScreen =
    (): UseCloudBackupRestoreEncryptionKeyScreenResult => {
        const { t } = useLanguage()
        // Read once: editing the field must not be undone by a store update,
        // and the draft is written before this screen mounts.
        const [importedKey] = useState(readCloudBackupImportedKey)
        const [encryptionKey, setEncryptionKey] = useState(
            importedKey?.salt ?? '',
        )
        const [isKeyInvalid, setIsKeyInvalid] = useState(false)
        const haptics = useHaptics()
        const hasMnemonic = useRestoreDraft()
        const { prepare, isRestoring } = usePrepareCloudBackupRestore()
        const restoreProgress = useCloudBackupRestoreProgress()
        const handleInvalidKey = useCallback(() => {
            haptics.error()
            setIsKeyInvalid(true)
        }, [haptics])
        const handleRestore = useRestoreRunner(
            prepare,
            hasMnemonic,
            encryptionKey,
            importedKey,
            handleInvalidKey,
        )

        const handleKeyChange = useCallback((value: string) => {
            setEncryptionKey(normalizeBackupEncryptionKey(value))
            setIsKeyInvalid(false)
        }, [])

        return {
            t,
            encryptionKey,
            isRestoring,
            restoreProgress,
            canRestore: encryptionKey.length > 0 && !isRestoring,
            keyError: isKeyInvalid
                ? t('cloud_backup.restore.error_invalid_encryption_key')
                : null,
            handleKeyChange,
            handleRestore,
        }
    }
