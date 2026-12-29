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

// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCardSession } from '../useCardSession'
import { useCardSessionStore } from '../../store/session-store'

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

describe('useCardSession', () => {
    beforeEach(() => {
        useCardSessionStore.getState().resetState()
    })

    it('answers for the network it is asked about', () => {
        const { result, rerender } = renderHook(
            ({ scope }) => useCardSession(scope),
            {
                initialProps: {
                    scope: MAINNET as typeof MAINNET | typeof TESTNET,
                },
            },
        )
        expect(result.current.isAuthenticated).toBe(false)

        act(() => {
            useCardSessionStore.getState().setAuthenticated(MAINNET, true)
        })
        expect(result.current.isAuthenticated).toBe(true)

        rerender({ scope: TESTNET })
        expect(result.current.isAuthenticated).toBe(false)
    })
})
