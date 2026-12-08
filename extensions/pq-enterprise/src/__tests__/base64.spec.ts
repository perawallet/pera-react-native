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
import { fromBase64Url, toBase64Url } from '../base64'

describe('base64url', () => {
    it.each([0, 1, 2, 3, 4, 5])(
        'round-trips %i bytes without padding or +/ characters',
        length => {
            const bytes = Uint8Array.from({ length }, (_, i) => 0xfb + i)

            const encoded = toBase64Url(bytes)

            expect(encoded).not.toMatch(/[=+/]/)
            expect(fromBase64Url(encoded)).toEqual(bytes)
        },
    )
})
