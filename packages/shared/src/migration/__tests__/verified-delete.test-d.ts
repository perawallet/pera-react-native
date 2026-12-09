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
import {
    deleteVerified,
    type DeleteAuthorization,
    type DeleteRefusal,
    type MigrationRefuseReason,
    type SecretKind,
    type VerifiedDeleteResult,
} from '../../index'

describe('verified-delete types', () => {
    it('cannot be minted from a plain object', () => {
        expectTypeOf<{
            readonly proved: number
        }>().not.toExtend<DeleteAuthorization>()
    })

    it('refuses only for reasons the reporter accepts', () => {
        expectTypeOf<DeleteRefusal>().toExtend<MigrationRefuseReason>()
        expectTypeOf<DeleteRefusal>().toEqualTypeOf<
            | 'source-unread'
            | 'replacement-unread'
            | 'no-replacement'
            | 'mismatch'
            | 'proof-threw'
        >()
    })

    it('names the kinds of secret the table of proofs covers', () => {
        expectTypeOf<SecretKind>().toEqualTypeOf<
            | 'signing-key'
            | 'seed'
            | 'passkey-credential'
            | 'master-key'
            | 'session-key'
        >()
    })

    it('rejects a refusal reason that is not a delete refusal', () => {
        const result: VerifiedDeleteResult = {
            outcome: 'refused',
            // @ts-expect-error refused-earlier is not something the gate says
            reason: 'refused-earlier',
        }
        expectTypeOf(result).toEqualTypeOf<VerifiedDeleteResult>()
    })

    it('resolves to the result union', () => {
        expectTypeOf(
            deleteVerified,
        ).returns.resolves.toEqualTypeOf<VerifiedDeleteResult>()
    })
})
