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

import type { Optional } from '@perawallet/wallet-core-shared'
import { PASSKEY_MAIN_KEY_SCHEME } from '@perawallet/wallet-extension-provider'
import type { PasskeyBackupPayload } from '../models'

/** `true` when a restore can reproduce the secret from them, `false` for a
 *  main-key root whose seed the sender could not name, `undefined` for none. */
export const passkeyPrfState = (
    prf: PasskeyBackupPayload['prf'],
): Optional<boolean> =>
    prf === undefined
        ? undefined
        : prf.scheme !== PASSKEY_MAIN_KEY_SCHEME ||
          prf.seedAddress !== undefined
