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

import { describe, expect, it } from 'vitest'
import { parseDisplayAmount } from '../usePqEnterpriseSendScreen'

describe('parseDisplayAmount', () => {
    it('reads a comma decimal separator', () => {
        expect(parseDisplayAmount('1,5')?.toFixed()).toBe('1.5')
    })

    it.each(['', 'abc', '0', '-1'])('rejects %j', text => {
        expect(parseDisplayAmount(text)).toBeNull()
    })
})
