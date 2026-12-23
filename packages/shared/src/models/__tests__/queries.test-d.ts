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

import { describe, expectTypeOf, it } from 'vitest'
import type {
    DeviceSecretMode,
    DeviceSecretText,
    RequestConfiguration,
} from '../queries'

type RequestTo<TBackend extends RequestConfiguration['backend']> = Extract<
    RequestConfiguration,
    { backend: TBackend }
>

describe('RequestConfiguration deviceSecret', () => {
    it('is an optional mode or the text itself on either Pera target', () => {
        expectTypeOf<RequestTo<'pera'>['deviceSecret']>().toEqualTypeOf<
            DeviceSecretMode | DeviceSecretText | undefined
        >()
    })

    it('is refused on a backup request', () => {
        const request: RequestTo<'backup'> = {
            backend: 'backup',
            method: 'GET',
            // @ts-expect-error the backup service never gets the secret
            deviceSecret: 'required',
        }

        expectTypeOf(request.deviceSecret).toEqualTypeOf<undefined>()
    })
})
