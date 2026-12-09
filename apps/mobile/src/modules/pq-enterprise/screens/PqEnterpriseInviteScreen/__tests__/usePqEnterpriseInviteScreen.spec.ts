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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { usePqEnterpriseInviteScreen } from '../usePqEnterpriseInviteScreen'

const mocks = vi.hoisted(() => ({
    invite: vi.fn(),
    requirePinVerification: vi.fn(),
    showError: vi.fn(),
    copyToClipboard: vi.fn(),
    shareText: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-pq-enterprise', () => ({
    useInvitePqeUserMutation: () => ({
        mutateAsync: mocks.invite,
        isPending: false,
    }),
}))
vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: mocks.requirePinVerification,
    }),
}))
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mocks.showError }),
}))
vi.mock('@hooks/useClipboard', () => ({
    useClipboard: () => ({ copyToClipboard: mocks.copyToClipboard }),
}))
vi.mock('@utils/shareText', () => ({ shareText: mocks.shareText }))
vi.mock('@react-navigation/native', async importOriginal => ({
    ...(await importOriginal<object>()),
    useNavigation: () => ({ goBack: vi.fn() }),
}))

const invitation = {
    userId: 'usr_1',
    link: 'http://localhost:3000/register?token=abc',
    expiresAt: '2026-12-11T00:00:00Z',
}

const fillIn = (result: {
    current: ReturnType<typeof usePqEnterpriseInviteScreen>
}) => {
    act(() => result.current.setName(' Bob '))
    act(() => result.current.setEmail('bob@example.com'))
}

describe('usePqEnterpriseInviteScreen', () => {
    beforeEach(() => {
        mocks.invite.mockReset().mockResolvedValue(invitation)
        mocks.requirePinVerification.mockReset().mockResolvedValue(true)
        mocks.showError.mockReset()
        mocks.shareText.mockReset()
    })

    it('waits for a name and an email before it can invite', () => {
        const { result } = renderHook(() => usePqEnterpriseInviteScreen())
        expect(result.current.canInvite).toBe(false)

        fillIn(result)

        expect(result.current.canInvite).toBe(true)
    })

    it('invites with the chosen role behind the PIN and holds the link', async () => {
        const { result } = renderHook(() => usePqEnterpriseInviteScreen())
        fillIn(result)
        act(() => result.current.setRole('viewer'))

        await act(() => result.current.handleInvite())

        expect(mocks.invite).toHaveBeenCalledWith({
            name: 'Bob',
            email: 'bob@example.com',
            roles: [{ role: 'viewer' }],
        })
        expect(result.current.invitation).toEqual(invitation)
    })

    it('invites nobody when the PIN is cancelled', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)
        const { result } = renderHook(() => usePqEnterpriseInviteScreen())
        fillIn(result)

        await act(() => result.current.handleInvite())

        expect(mocks.invite).not.toHaveBeenCalled()
    })

    it('shows the workspace refusing the invite', async () => {
        const refusal = new Error('email already invited')
        mocks.invite.mockRejectedValue(refusal)
        const { result } = renderHook(() => usePqEnterpriseInviteScreen())
        fillIn(result)

        await act(() => result.current.handleInvite())

        expect(mocks.showError).toHaveBeenCalledWith(refusal)
        expect(result.current.invitation).toBeNull()
    })

    it('shares the invite once it is made', async () => {
        const { result } = renderHook(() => usePqEnterpriseInviteScreen())
        fillIn(result)
        await act(() => result.current.handleInvite())

        act(() => result.current.handleShare())

        expect(mocks.shareText).toHaveBeenCalledOnce()
    })
})
