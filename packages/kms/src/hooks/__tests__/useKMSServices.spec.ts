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
import { describe, expect, test } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    commitSecret,
    getSecretMetadata,
    hasSecret,
    removeSecret,
    withSecret,
} from '../../storage/secrets'
import { useKMSService } from '../useKMSServices'

describe('useKMSService', () => {
    test('returns the secret helpers and nothing else', () => {
        const { result } = renderHook(() => useKMSService())

        expect(result.current).toEqual({
            commitSecret,
            withSecret,
            hasSecret,
            getSecretMetadata,
            removeSecret,
        })
    })
})
