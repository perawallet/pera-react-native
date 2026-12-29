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
import { isExpectedError, reportCodeOf } from '@perawallet/wallet-core-shared'
import {
    PlayIntegrityInternalError,
    PlayIntegrityServiceDiedError,
    PlayStoreUnavailableError,
} from '../errors'

describe('PlayStoreUnavailableError', () => {
    it('is an expected error that keeps the native message, cause and a code of its own', () => {
        const code = 'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'
        const native = Object.assign(
            new Error('[ExpoAppIntegrity]: no store'),
            {
                code,
            },
        )

        const error = new PlayStoreUnavailableError(code, native)

        expect(isExpectedError(error)).toBe(true)
        expect(reportCodeOf(error)).toBe(
            'app_integrity.ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND',
        )
        expect(error.message).toBe(native.message)
        expect(error.originalError).toBe(native)
    })
})

describe('PlayIntegrityInternalError', () => {
    it('is an expected error that keeps the native message, cause and a code of its own', () => {
        const native = Object.assign(
            new Error('[ExpoAppIntegrity]: internal'),
            {
                code: 'ERR_APP_INTEGRITY_INTERNAL_ERROR',
            },
        )

        const error = new PlayIntegrityInternalError(native)

        expect(isExpectedError(error)).toBe(true)
        expect(reportCodeOf(error)).toBe(
            'app_integrity.ERR_APP_INTEGRITY_INTERNAL_ERROR',
        )
        expect(error.message).toBe(native.message)
        expect(error.originalError).toBe(native)
    })
})

describe('PlayIntegrityServiceDiedError', () => {
    it('is an expected error that keeps the native message, cause and a code of its own', () => {
        const native = Object.assign(
            new Error(
                '[ExpoAppIntegrity]: ExpressIntegrityService : Binder has died.',
            ),
            { code: 'ERR_APP_INTEGRITY_UNKNOWN' },
        )

        const error = new PlayIntegrityServiceDiedError(native)

        expect(isExpectedError(error)).toBe(true)
        expect(reportCodeOf(error)).toBe('app_integrity.play_service_died')
        expect(error.message).toBe(native.message)
        expect(error.originalError).toBe(native)
    })
})
