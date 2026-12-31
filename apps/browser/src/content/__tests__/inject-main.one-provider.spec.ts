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
import { describe, expect, it, vi } from 'vitest'
import { installPageProviders } from '../inject-main'
import { pageProvider as pera } from '../providers/pera'

// What the generated entry passes in a build whose families declare only this one.
describe('inject-main with one page provider', () => {
    it('offers EVM dApps nothing, and still installs window.pera', () => {
        const announced = vi.fn()
        window.addEventListener('eip6963:announceProvider', announced)

        installPageProviders({ pera })
        window.dispatchEvent(new Event('eip6963:requestProvider'))

        expect('ethereum' in window).toBe(false)
        expect(announced).not.toHaveBeenCalled()
        expect(typeof window.pera.connect).toBe('function')
    })
})
