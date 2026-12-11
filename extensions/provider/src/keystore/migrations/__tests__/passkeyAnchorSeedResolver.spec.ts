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

import { describe, expect, it, vi } from 'vitest'
import {
    getKeystorePasskeyAnchorResolver,
    setKeystorePasskeyAnchorResolver,
} from '../passkeyAnchorSeedResolver'
import type { PasskeyAnchorSeedResolver } from '../types'

describe('passkeyAnchorSeedResolver', () => {
    it('has no resolver until the host registers one', () => {
        expect(getKeystorePasskeyAnchorResolver()).toBeUndefined()
    })

    it('returns the registered resolver, and the latest when it is set again', () => {
        const first = vi.fn() as unknown as PasskeyAnchorSeedResolver
        const second = vi.fn() as unknown as PasskeyAnchorSeedResolver

        setKeystorePasskeyAnchorResolver(first)
        expect(getKeystorePasskeyAnchorResolver()).toBe(first)

        setKeystorePasskeyAnchorResolver(second)
        expect(getKeystorePasskeyAnchorResolver()).toBe(second)
    })
})
