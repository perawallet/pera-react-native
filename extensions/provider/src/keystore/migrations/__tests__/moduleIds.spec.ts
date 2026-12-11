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
import {
    keystoreRevisionId,
    PREFLIGHT_MODULE_ID,
    REPAIRS_MODULE_ID,
    UPSTREAM_KEYSTORE_MODULE_ID,
} from '../moduleIds'

describe('keystoreRevisionId', () => {
    it.each([
        [PREFLIGHT_MODULE_ID, 'keystore-preflight/3'],
        [UPSTREAM_KEYSTORE_MODULE_ID, 'keystore-core/3'],
        [REPAIRS_MODULE_ID, 'keystore-repairs/3'],
    ])('names %s revision 3 as %s', (module, expected) => {
        expect(keystoreRevisionId(module, 3)).toBe(expected)
    })

    it('throws for a module it does not know', () => {
        expect(() => keystoreRevisionId('other', 1)).toThrow(
            'Unknown keystore migration module',
        )
    })
})
