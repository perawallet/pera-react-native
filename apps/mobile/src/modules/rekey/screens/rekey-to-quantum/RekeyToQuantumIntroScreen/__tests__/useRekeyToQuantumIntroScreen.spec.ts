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

import { beforeEach, describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useRekeySourceReachesOtherNetworks } from '@modules/rekey/hooks/useRekeySourceReachesOtherNetworks'
import { useRekeyToQuantumIntroScreen } from '../useRekeyToQuantumIntroScreen'

import en from '@i18n/locales/en.json'

vi.mock('@react-navigation/native', () => ({
    useRoute: () => ({ params: { sourceAddress: 'SRC' } }),
}))

vi.mock('@modules/rekey/hooks/useRekeySourceReachesOtherNetworks', () => ({
    useRekeySourceReachesOtherNetworks: vi.fn(() => false),
}))

const OTHER_NETWORKS = {
    titleKey: 'rekey.to_quantum.intro.expect_other_networks_title',
    descriptionKey: 'rekey.to_quantum.intro.expect_other_networks_body',
}

describe('useRekeyToQuantumIntroScreen', () => {
    beforeEach(() => {
        vi.mocked(useRekeySourceReachesOtherNetworks).mockReturnValue(false)
    })

    // Order only: an extra expect_N in en.json fails no-unused-translation-keys.
    it('lists every expect_N line in en.json, in order', () => {
        const { result } = renderHook(() => useRekeyToQuantumIntroScreen())

        const copy: Record<string, string> = en.rekey.to_quantum.intro
        const expectKeys = Object.keys(copy).filter(key =>
            /^expect_\d+$/.test(key),
        )

        expect(result.current.copy.expectationKeys).toEqual(
            expectKeys.map(key => `rekey.to_quantum.intro.${key}`),
        )
    })

    it('points the screen copy at the quantum intro namespace', () => {
        const { result } = renderHook(() => useRekeyToQuantumIntroScreen())

        expect(result.current.copy).toMatchObject({
            titleKey: 'rekey.to_quantum.intro.title',
            leadKey: 'rekey.to_quantum.intro.lead',
            bodyKey: 'rekey.to_quantum.intro.body',
            ctaKey: 'rekey.to_quantum.intro.cta',
        })
    })

    it('opens the expectations with the other-networks point when the source reaches them', () => {
        vi.mocked(useRekeySourceReachesOtherNetworks).mockReturnValue(true)

        const { result } = renderHook(() => useRekeyToQuantumIntroScreen())

        expect(result.current.copy.expectationKeys).toEqual([
            OTHER_NETWORKS,
            'rekey.to_quantum.intro.expect_1',
            'rekey.to_quantum.intro.expect_2',
            'rekey.to_quantum.intro.expect_3',
            'rekey.to_quantum.intro.expect_4',
        ])
    })

    it('keeps the Algorand lead when the source does not reach other networks', () => {
        const { result } = renderHook(() => useRekeyToQuantumIntroScreen())

        expect(result.current.copy.leadKey).toBe(
            'rekey.to_quantum.intro.lead',
        )
        expect(result.current.copy.expectationKeys).not.toContainEqual(
            OTHER_NETWORKS,
        )
    })

    it('asks about the source address from the route', () => {
        renderHook(() => useRekeyToQuantumIntroScreen())

        expect(useRekeySourceReachesOtherNetworks).toHaveBeenCalledWith('SRC')
    })
})
