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

import type { Mock } from 'vitest'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'

/** Every way a submit can end, as `[description, error]` rows for `it.each`. */
export const CALL_OUTCOMES: [string, Error | undefined][] = [
    ['succeeded', undefined],
    ['failed', new Error('boom')],
    ['had its signature cancelled', new UserRejectedSigningError()],
]

/** Keeps the next call to `mock` in flight until the test settles it. */
export const holdNextCall = (mock: Mock, value?: unknown) => {
    let release: (failure?: Error) => void = () => {
        throw new Error('The held call was never made')
    }
    mock.mockImplementationOnce(
        () =>
            new Promise((resolve, reject) => {
                release = failure =>
                    failure ? reject(failure) : resolve(value)
            }),
    )
    return { settle: (failure?: Error) => release(failure) }
}
