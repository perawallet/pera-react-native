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
import { oweNewPin } from '../owePin'
import { useSecurityStore } from '../store'

describe('oweNewPin', () => {
    beforeEach(() => {
        useSecurityStore.getState().resetState()
    })

    it('is true once the request is stored', () => {
        expect(oweNewPin()).toBe(true)
        expect(useSecurityStore.getState().legacyPinImport).toBe('owed')
    })

    it('is false when the store kept nothing', () => {
        const { storage } = useSecurityStore.persist.getOptions()
        const getItem = vi.spyOn(storage!, 'getItem').mockReturnValue(null)

        expect(oweNewPin()).toBe(false)

        getItem.mockRestore()
    })
})
