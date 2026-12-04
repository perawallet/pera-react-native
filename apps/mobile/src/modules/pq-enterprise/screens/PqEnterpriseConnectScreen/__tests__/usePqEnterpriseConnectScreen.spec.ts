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
import { parseInvitation } from '../usePqEnterpriseConnectScreen'

describe('parseInvitation', () => {
    it('takes the token and the passkey origin from a console invite link', () => {
        expect(
            parseInvitation(' http://localhost:3000/register?token=inv_abc '),
        ).toEqual({ token: 'inv_abc', origin: 'http://localhost:3000' })
    })

    it('accepts a bare token', () => {
        expect(parseInvitation('inv_abc')).toEqual({ token: 'inv_abc' })
    })
})
