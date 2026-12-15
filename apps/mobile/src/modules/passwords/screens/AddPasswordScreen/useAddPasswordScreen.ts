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
import { useNavigation } from '@react-navigation/native'
import {
    generatePassword,
    useSaveLoginMutation,
} from '@perawallet/wallet-core-passwords'
import type { Nullable } from '@perawallet/wallet-core-shared'

export type UseAddPasswordScreenResult = {
    domain: string
    username: string
    password: string
    note: string
    setDomain: (value: string) => void
    setUsername: (value: string) => void
    setPassword: (value: string) => void
    setNote: (value: string) => void
    canSave: boolean
    isSaving: boolean
    error: Nullable<string>
    handleSave: () => Promise<void>
    handleGeneratePassword: () => void
}

export const useAddPasswordScreen = (): UseAddPasswordScreenResult => {
    const navigation = useNavigation()
    const { saveLogin, isPending, error } = useSaveLoginMutation()

    const [domain, setDomain] = useState('')
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const [note, setNote] = useState('')

    const canSave = useMemo(
        () => domain.trim() !== '' && password !== '',
        [domain, password],
    )

    const handleSave = useCallback(async () => {
        if (!canSave) return
        try {
            await saveLogin({
                domain: domain.trim(),
                username: username.trim(),
                password,
                note: note.trim() === '' ? null : note.trim(),
            })
        } catch {
            // The mutation's `error` is what the screen renders; rethrowing out
            // of a `void handleSave()` would only add an unhandled rejection.
            return
        }
        navigation.goBack()
    }, [canSave, domain, username, password, note, saveLogin, navigation])

    const handleGeneratePassword = useCallback(() => {
        setPassword(generatePassword())
    }, [])

    return {
        domain,
        username,
        password,
        note,
        setDomain,
        setUsername,
        setPassword,
        setNote,
        canSave,
        isSaving: isPending,
        error: error?.message ?? null,
        handleSave,
        handleGeneratePassword,
    }
}
