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
import { Platform } from 'react-native'
import {
    PQE_CHAIN_ID,
    useConnectPqeMutation,
    type PqeConnectRequest,
} from '@perawallet/wallet-core-pq-enterprise'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useErrorToast } from '@hooks/useErrorToast'
import { useRequirePinVerification } from '@modules/security'

export type PqeConnectMode = PqeConnectRequest['mode']

// ponytail: local-devnet defaults; a real deployment would come from a QR code or a deeplink.
// The Android emulator reaches the host on 10.0.2.2, but the passkey origin stays the console's own.
const DEFAULT_API_URL =
    Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080'
const DEFAULT_ORIGIN = 'http://localhost:3000'

/** Accepts the console's invite link (`…/register?token=…`) or the bare token. */
export const parseInvitation = (
    input: string,
): { token: string; origin?: string } => {
    const trimmed = input.trim()
    try {
        const url = new URL(trimmed)
        return {
            token: url.searchParams.get('token') ?? '',
            origin: url.origin,
        }
    } catch {
        return { token: trimmed }
    }
}

export type UsePqEnterpriseConnectScreenResult = {
    mode: PqeConnectMode
    handleToggleMode: () => void
    apiUrl: string
    setApiUrl: (value: string) => void
    origin: string
    setOrigin: (value: string) => void
    invitation: string
    setInvitation: (value: string) => void
    workspaceName: string
    setWorkspaceName: (value: string) => void
    adminName: string
    setAdminName: (value: string) => void
    adminEmail: string
    setAdminEmail: (value: string) => void
    canConnect: boolean
    isConnecting: boolean
    handleConnect: () => Promise<void>
}

export const usePqEnterpriseConnectScreen =
    (): UsePqEnterpriseConnectScreenResult => {
        const navigation = useAppNavigation()
        const { showError } = useErrorToast()
        const { requirePinVerification } = useRequirePinVerification()
        const { mutateAsync, isPending } = useConnectPqeMutation()

        const [mode, setMode] = useState<PqeConnectMode>('invitation')
        const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL)
        const [origin, setOrigin] = useState(DEFAULT_ORIGIN)
        const [invitation, setInvitationText] = useState('')
        const [workspaceName, setWorkspaceName] = useState('')
        const [adminName, setAdminName] = useState('')
        const [adminEmail, setAdminEmail] = useState('')

        const setInvitation = useCallback((value: string) => {
            setInvitationText(value)
            const parsed = parseInvitation(value)
            if (parsed.origin) setOrigin(parsed.origin)
        }, [])

        const handleToggleMode = useCallback(
            () =>
                setMode(current =>
                    current === 'invitation' ? 'create' : 'invitation',
                ),
            [],
        )

        const canConnect =
            apiUrl.length > 0 &&
            origin.length > 0 &&
            (mode === 'invitation'
                ? parseInvitation(invitation).token.length > 0
                : workspaceName.length > 0 &&
                  adminName.length > 0 &&
                  adminEmail.includes('@'))

        const handleConnect = useCallback(async () => {
            if (!(await requirePinVerification())) return
            const request: PqeConnectRequest =
                mode === 'invitation'
                    ? {
                          mode,
                          apiUrl,
                          origin,
                          invitationToken: parseInvitation(invitation).token,
                      }
                    : {
                          mode,
                          apiUrl,
                          origin,
                          workspaceName,
                          adminName,
                          adminEmail,
                      }
            try {
                const [account] = await mutateAsync(request)
                if (account) {
                    navigation.push('NameAccount', {
                        account,
                        chainId: PQE_CHAIN_ID,
                    })
                }
            } catch (error) {
                showError(error)
            }
        }, [
            requirePinVerification,
            mode,
            apiUrl,
            origin,
            invitation,
            workspaceName,
            adminName,
            adminEmail,
            mutateAsync,
            navigation,
            showError,
        ])

        return {
            mode,
            handleToggleMode,
            apiUrl,
            setApiUrl,
            origin,
            setOrigin,
            invitation,
            setInvitation,
            workspaceName,
            setWorkspaceName,
            adminName,
            setAdminName,
            adminEmail,
            setAdminEmail,
            canConnect,
            isConnecting: isPending,
            handleConnect,
        }
    }
