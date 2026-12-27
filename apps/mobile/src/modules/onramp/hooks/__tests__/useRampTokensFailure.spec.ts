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

import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrityRequiredError } from '@perawallet/wallet-core-shared'
import { useNetworkStatusStore } from '@modules/network'
import { makeAlgoToken } from '@test-utils/rampFixtures'
import { useRampTokensFailure } from '../useRampTokensFailure'

const refetch = vi.fn()

const failureOf = (
    over: Partial<Parameters<typeof useRampTokensFailure>[0]>,
) => {
    const { isOffline, isError, isIntegrityBlocked } = renderHook(() =>
        useRampTokensFailure({
            data: [],
            isLoading: false,
            isError: false,
            error: null,
            fetchStatus: 'idle',
            refetch,
            ...over,
        }),
    ).result.current
    return { isOffline, isError, isIntegrityBlocked }
}

const NONE = { isOffline: false, isError: false, isIntegrityBlocked: false }

describe('useRampTokensFailure', () => {
    beforeEach(() => {
        useNetworkStatusStore.getState().setHasInternet(true)
    })

    it('reports nothing for a list that loaded empty', () => {
        expect(failureOf({})).toEqual(NONE)
    })

    it('reports a failed read', () => {
        expect(failureOf({ isError: true })).toEqual({ ...NONE, isError: true })
    })

    it('reads as offline while paused, or when it failed without a connection', () => {
        expect(failureOf({ fetchStatus: 'paused' }).isOffline).toBe(true)

        useNetworkStatusStore.getState().setHasInternet(false)
        expect(failureOf({ isError: true }).isOffline).toBe(true)
    })

    it('tells an integrity refusal from other failures', () => {
        const error = new IntegrityRequiredError({
            code: 'APP_INTEGRITY_TOKEN_REQUIRED',
            status: 403,
            hadToken: false,
        })

        expect(failureOf({ isError: true, error }).isIntegrityBlocked).toBe(
            true,
        )
    })

    it('stays quiet while loaded tokens show', () => {
        expect(
            failureOf({
                data: [makeAlgoToken()],
                isError: true,
                fetchStatus: 'paused',
            }),
        ).toEqual(NONE)
    })
})
