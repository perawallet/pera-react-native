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

import type { Nullable } from '@perawallet/wallet-core-shared'

/** What a credential's WebAuthn PRF secret is derived from, as the device that
 *  created it recorded it. The secret is recomputed on every sign-in, so a
 *  copy with other values signs in fine and returns a different secret. */
export type PasskeyPrfInputs = {
    /** The root the native provider reads, e.g. `pbkdf2-p256`. */
    scheme: string
    /** The provider's `userHandle`: the user name on Android, the base64 user id on iOS. */
    userHandle: string
    /** First-derived address of the seed the root belongs to. */
    seedAddress?: string
}

/** Matches no root, so both native providers sign in without a PRF output.
 *  An unstamped record would get one computed from the account root instead. */
export const PASSKEY_NO_PRF_SCHEME = 'none'

export const readPasskeyPrfInputs = (
    value: unknown,
): Nullable<PasskeyPrfInputs> => {
    const { scheme, userHandle, seedAddress } = (value ??
        {}) as Partial<PasskeyPrfInputs>
    if (typeof scheme !== 'string' || typeof userHandle !== 'string') {
        return null
    }
    return {
        scheme,
        userHandle,
        ...(typeof seedAddress === 'string' ? { seedAddress } : {}),
    }
}

/** The recorded inputs of a restored record left without a PRF root only
 *  because the root was not on this device yet, or `null`. Its own handle
 *  still has to be the recorded one, or the secret would come out different. */
export const passkeyPrfAwaitingRoot = (
    metadata: Record<string, unknown>,
): Nullable<PasskeyPrfInputs & { seedAddress: string }> => {
    if (metadata.scheme !== PASSKEY_NO_PRF_SCHEME) return null
    const prf = readPasskeyPrfInputs(metadata.prf)
    const { userHandle } = metadata
    if (
        prf?.seedAddress === undefined ||
        typeof userHandle !== 'string' ||
        prf.userHandle.toLowerCase() !== userHandle.toLowerCase()
    ) {
        return null
    }
    return { ...prf, seedAddress: prf.seedAddress }
}
