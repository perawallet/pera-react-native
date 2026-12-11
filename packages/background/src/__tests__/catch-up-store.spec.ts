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
import { afterEach, describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import {
    useIsSyncCatchingUp,
    useSyncCatchUpStore,
} from '../service/catch-up-store'

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const ETHEREUM = { chainId: 'ethereum', networkId: 'mainnet' } as const

describe('useIsSyncCatchingUp', () => {
    afterEach(() => {
        useSyncCatchUpStore.getState().resetState()
    })

    it('is true only while one of the given scopes is still pending', () => {
        useSyncCatchUpStore
            .getState()
            .setPendingScopeKeys([toScopeKey(ETHEREUM)])

        const pending = renderHook(() =>
            useIsSyncCatchingUp([MAINNET, ETHEREUM]),
        )
        const read = renderHook(() => useIsSyncCatchingUp([MAINNET]))

        expect(pending.result.current).toBe(true)
        expect(read.result.current).toBe(false)
    })
})
