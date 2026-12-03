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
import { renderHook } from '@testing-library/react'
import {
    reachesOtherChainFamilies,
    useFindAccountByAddress,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useRekeySourceReachesOtherNetworks } from '../useRekeySourceReachesOtherNetworks'

const SOURCE = { id: 'source' } as unknown as WalletAccount

describe('useRekeySourceReachesOtherNetworks', () => {
    beforeEach(() => {
        vi.mocked(useFindAccountByAddress).mockReturnValue(SOURCE)
        vi.mocked(reachesOtherChainFamilies).mockReturnValue(true)
    })

    it('is false when the source is not in the wallet', () => {
        vi.mocked(useFindAccountByAddress).mockReturnValue(null)

        const { result } = renderHook(() =>
            useRekeySourceReachesOtherNetworks('SRC'),
        )

        expect(result.current).toBe(false)
        expect(reachesOtherChainFamilies).not.toHaveBeenCalled()
    })

    it('is true when the source custody reaches another chain family', () => {
        const { result } = renderHook(() =>
            useRekeySourceReachesOtherNetworks('SRC'),
        )

        expect(result.current).toBe(true)
        expect(reachesOtherChainFamilies).toHaveBeenCalledWith(
            SOURCE,
            'algorand',
        )
    })

    it('is false when the source stays on Algorand', () => {
        vi.mocked(reachesOtherChainFamilies).mockReturnValue(false)

        const { result } = renderHook(() =>
            useRekeySourceReachesOtherNetworks('SRC'),
        )

        expect(result.current).toBe(false)
    })
})
