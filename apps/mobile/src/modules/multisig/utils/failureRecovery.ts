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

import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'

/**
 * How long a `failed` request keeps polling before the failure is shown. The
 * backend submits on its own and can briefly report `failed` for a transaction
 * that landed, so a later `confirmed` supersedes it. The native apps never
 * surface this transient state at all.
 */
export const FAILED_RECOVERY_WINDOW_MS = 30_000

/**
 * What is left of that window when the failure is first seen, in ms. None for a
 * request past its expiry: nothing was submitted after that. The age of the
 * request says nothing, since it can wait hours for signers.
 */
export const failureRecoveryMs = ({
    expectedExpireDatetime,
}: Pick<MultisigSignRequest, 'expectedExpireDatetime'>): number => {
    const isOld =
        expectedExpireDatetime.getTime() + FAILED_RECOVERY_WINDOW_MS <
        Date.now()
    return isOld ? 0 : FAILED_RECOVERY_WINDOW_MS
}
