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
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    useSiteSafetyQuery,
    type SiteSafetyVerdict,
} from '@perawallet/wallet-core-site-safety'
import { useOpenSiteContent } from '../useOpenSiteContent'

const withVerdict = (verdict: SiteSafetyVerdict) => {
    vi.mocked(useSiteSafetyQuery).mockReturnValue({
        verdict,
        isChecking: false,
    })
}

const open = () =>
    renderHook(() =>
        useOpenSiteContent({
            url: 'https://dapp.example/path',
            host: 'dapp.example',
        }),
    )

describe('useOpenSiteContent', () => {
    afterEach(() => withVerdict({ kind: 'clear' }))

    it('says the site could not be checked in the prompt itself', () => {
        withVerdict({ kind: 'unchecked', host: 'dapp.example' })

        const { result } = open()

        expect(result.current.message).toBe('deeplink.open_site.body_unchecked')
        expect(result.current.isPromptAlone).toBe(true)
    })

    it('keeps the usual prompt for a site with no warning', () => {
        withVerdict({ kind: 'clear' })

        const { result } = open()

        expect(result.current.message).toBe('deeplink.open_site.body')
        expect(result.current.isPromptAlone).toBe(false)
    })

    it('leaves a listed site to the block that comes first', () => {
        withVerdict({
            kind: 'blocked',
            host: 'dapp.example',
            reason: 'phishing-list',
        })

        const { result } = open()

        expect(result.current.isPromptAlone).toBe(false)
        expect(result.current.gate.isBlockedViewShown).toBe(true)
    })

    it("checks the link's url", () => {
        open()

        expect(useSiteSafetyQuery).toHaveBeenLastCalledWith({
            urls: ['https://dapp.example/path'],
            isEnabled: true,
        })
    })
})
