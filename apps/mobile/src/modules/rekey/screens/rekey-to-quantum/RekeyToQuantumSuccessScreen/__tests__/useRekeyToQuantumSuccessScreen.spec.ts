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
import { useRekeySourceReachesOtherNetworks } from '@modules/rekey/hooks/useRekeySourceReachesOtherNetworks'
import { useRekeyToQuantumSuccessScreen } from '../useRekeyToQuantumSuccessScreen'

vi.mock('@react-navigation/native', () => ({
    useRoute: () => ({ params: { sourceAddress: 'SRC' } }),
}))

vi.mock('@modules/rekey/hooks/useRekeySourceReachesOtherNetworks', () => ({
    useRekeySourceReachesOtherNetworks: vi.fn(() => false),
}))

describe('useRekeyToQuantumSuccessScreen', () => {
    beforeEach(() => {
        vi.mocked(useRekeySourceReachesOtherNetworks).mockReturnValue(false)
    })

    it('adds the unchanged-EVM sentence when the source reaches other networks', () => {
        vi.mocked(useRekeySourceReachesOtherNetworks).mockReturnValue(true)

        const { result } = renderHook(() => useRekeyToQuantumSuccessScreen())

        expect(result.current.copy).toEqual({
            titleKey: 'rekey.to_quantum.success.title',
            bodyKey: 'rekey.to_quantum.success.body_other_networks',
            ctaKey: 'rekey.to_quantum.success.cta',
        })
        expect(useRekeySourceReachesOtherNetworks).toHaveBeenCalledWith('SRC')
    })

    it('keeps the plain body when the source stays on Algorand', () => {
        const { result } = renderHook(() => useRekeyToQuantumSuccessScreen())

        expect(result.current.copy).toEqual({
            titleKey: 'rekey.to_quantum.success.title',
            bodyKey: 'rekey.to_quantum.success.body',
            ctaKey: 'rekey.to_quantum.success.cta',
        })
    })
})
