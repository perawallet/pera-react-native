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
    useInvitePqeUserMutation,
    type PqeInvitation,
    type PqeRole,
} from '@perawallet/wallet-core-pq-enterprise'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useClipboard } from '@hooks/useClipboard'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useRequirePinVerification } from '@modules/security'
import { shareText } from '@utils/shareText'

export type PqeRoleOption = { role: PqeRole; label: string }

export type UsePqEnterpriseInviteScreenResult = {
    name: string
    setName: (value: string) => void
    email: string
    setEmail: (value: string) => void
    role: PqeRole
    setRole: (value: PqeRole) => void
    roleOptions: PqeRoleOption[]
    canInvite: boolean
    isInviting: boolean
    invitation: Nullable<PqeInvitation>
    handleInvite: () => Promise<void>
    handleCopy: () => void
    handleShare: () => void
    handleDone: () => void
}

export const usePqEnterpriseInviteScreen =
    (): UsePqEnterpriseInviteScreenResult => {
        const { t } = useLanguage()
        const navigation = useNavigation()
        const { showError } = useErrorToast()
        const { copyToClipboard } = useClipboard()
        const { requirePinVerification } = useRequirePinVerification()
        const { mutateAsync, isPending } = useInvitePqeUserMutation()
        const [name, setName] = useState('')
        const [email, setEmail] = useState('')
        const [role, setRole] = useState<PqeRole>('approver')
        const [invitation, setInvitation] =
            useState<Nullable<PqeInvitation>>(null)

        const roleOptions = useMemo(
            (): PqeRoleOption[] => [
                {
                    role: 'approver',
                    label: t('pq_enterprise.invite.roles.approver'),
                },
                {
                    role: 'initiator',
                    label: t('pq_enterprise.invite.roles.initiator'),
                },
                {
                    role: 'viewer',
                    label: t('pq_enterprise.invite.roles.viewer'),
                },
                {
                    role: 'auditor',
                    label: t('pq_enterprise.invite.roles.auditor'),
                },
                { role: 'admin', label: t('pq_enterprise.invite.roles.admin') },
            ],
            [t],
        )

        const handleInvite = useCallback(async () => {
            // The invite is signed with the workspace passkey, which claims user verification.
            if (!(await requirePinVerification())) return
            try {
                setInvitation(
                    await mutateAsync({
                        name: name.trim(),
                        email: email.trim(),
                        roles: [{ role }],
                    }),
                )
            } catch (caught) {
                showError(caught)
            }
        }, [requirePinVerification, mutateAsync, name, email, role, showError])

        const handleCopy = useCallback(() => {
            if (invitation) void copyToClipboard(invitation.link)
        }, [invitation, copyToClipboard])

        const handleShare = useCallback(() => {
            if (!invitation) return
            void shareText({
                message: t('pq_enterprise.invite.share_message', {
                    link: invitation.link,
                }),
            })
        }, [invitation, t])

        return {
            name,
            setName,
            email,
            setEmail,
            role,
            setRole,
            roleOptions,
            canInvite: name.trim().length > 0 && email.includes('@'),
            isInviting: isPending,
            invitation,
            handleInvite,
            handleCopy,
            handleShare,
            handleDone: navigation.goBack,
        }
    }
