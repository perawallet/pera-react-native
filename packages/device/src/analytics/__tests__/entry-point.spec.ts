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

import { beforeEach, describe, expect, it } from 'vitest'
import { clearEntryPoint, setEntryPoint, takeEntryPoint } from '../entry-point'

describe('entry point', () => {
    beforeEach(() => {
        clearEntryPoint()
    })

    it('is read once', () => {
        setEntryPoint('swap', 'home')

        expect(takeEntryPoint('swap')).toBe('home')
        expect(takeEntryPoint('swap')).toBeUndefined()
    })

    it('keeps only the latest', () => {
        setEntryPoint('swap', 'home')
        setEntryPoint('swap', 'tab')

        expect(takeEntryPoint('swap')).toBe('tab')
    })

    it('is not credited to another flow', () => {
        setEntryPoint('swap', 'home')

        expect(takeEntryPoint('fund')).toBeUndefined()
    })

    it('forgets a flow the user never reached once another is chosen', () => {
        setEntryPoint('swap', 'home')
        setEntryPoint('fund', 'tab')

        expect(takeEntryPoint('swap')).toBeUndefined()
    })

    it('can be cleared', () => {
        setEntryPoint('swap', 'home')
        clearEntryPoint()

        expect(takeEntryPoint('swap')).toBeUndefined()
    })
})
