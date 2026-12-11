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

import {
    commitSecret,
    removeSecret,
    withSecret,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { LOGIN_PASSWORD_SECRET_ID } from '../session/secret-ids'

// The onboarding password for the post-KYC login. Baanx issues no session until
// registration completes, so without it a restarted app can only finish by
// asking the user to sign in again. Like the session tokens it lives only in
// the encrypted keystore; the card store mirrors whether one is held. Not
// exported from the package.

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

// Writes and removals run in call order, so a removal still in flight can't
// delete a password stored after it.
let queue: Promise<unknown> = Promise.resolve()
const enqueue = <T>(op: () => Promise<T>): Promise<T> => {
    const result = queue.then(op, op)
    queue = result.catch(() => undefined)
    return result
}

/** Returns whether the password is now held; a keystore failure is logged, not thrown. */
export const storeLoginPassword = (password: string): Promise<boolean> =>
    enqueue(async () => {
        const bytes = textEncoder.encode(password)
        try {
            await commitSecret({ id: LOGIN_PASSWORD_SECRET_ID, bytes })
            return true
        } catch (error) {
            logger.warn('Card onboarding password could not be stored', {
                error,
            })
            return false
        } finally {
            zeroBytes(bytes)
        }
    })

export const discardLoginPassword = (): Promise<void> =>
    enqueue(async () => {
        try {
            await removeSecret(LOGIN_PASSWORD_SECRET_ID)
        } catch (error) {
            logger.warn('Card onboarding password could not be removed', {
                error,
            })
        }
    })

/**
 * Runs `handler` with the decoded password; null, without calling it, when none
 * is held. Errors from `handler` propagate.
 */
export const withLoginPassword = <T>(
    handler: (password: string) => Promise<T>,
): Promise<Nullable<T>> =>
    enqueue(() =>
        withSecret(LOGIN_PASSWORD_SECRET_ID, bytes =>
            // lanekeep-ignore-next-line pera/no-secret-strings reason: the login request body takes a string
            handler(textDecoder.decode(bytes)),
        ),
    )
