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

import { flatRecordToPasskey, type Passkey } from '../models/passkey'
import {
    isNativeProviderRecordPayload,
    openNativeProviderRecord,
} from './nativeProviderRecord'
import { scanFlatKeystore, type ScanFlatKeystoreDeps } from './scanFlatKeystore'

/**
 * Unlike its siblings in this folder, this module is **not** dependency-free
 * and must never be added to the `./native` entry point — that entry exists so
 * `packages/migrate` can take the codec without dragging
 * `react-native-keystore` (and through it `react-native-mmkv`) along.
 *
 * Reads the migration marker off the **flat, bare-id provider records**. On
 * iOS that is the only place it survives: upstream's `migrateLegacyPasskeys`
 * stamps `metadata.migration` onto a `k/` record, and `extensions/provider`'s
 * `repairs/0002-rematerialize-passkey-credentials` then deletes that very
 * record — it rematerializes the flat copy the iOS credential provider reads
 * and removes the `k/`+`m/` pair. The marker survives in the flat copy through
 * that module's `...rest` spread, and
 * `0002-rematerialize-passkey-credentials.spec.ts`'s "carries the
 * metadata.migration flag upstream stamps on a legacy passkey across the
 * un-adopt" pins that carry-through (with a stand-in value — the marker's own
 * value is pinned in `models/__tests__/passkey.spec.ts`). On Android
 * credentials live in `k/`+`m/`, so the marker reaches the banner through the
 * reactive keystore store, and this scan only sees records not yet split.
 * `usePasskeyMigrationBanner` unions both sources.
 *
 * A flagged credential still signs in; what it cannot do is come back from the
 * recovery phrase, because the migration wrote no `scheme` and the legacy
 * derivation cannot be reproduced. So nothing here deletes anything — the read
 * only feeds the banner that lets the user decide.
 */

export type ReadFlaggedPasskeyCredentialsDeps = ScanFlatKeystoreDeps & {
    /**
     * Callers supply this rather than the module importing it:
     * `react-native-quick-crypto` is not a dependency of this package (see its
     * `package.json`), and every caller already has a `SubtleCrypto` to hand —
     * `useFlaggedPasskeysQuery` passes `keystoreSubtle`, tests `globalThis.crypto`.
     */
    subtle: SubtleCrypto
}

export type FlaggedPasskeyScan = {
    flagged: Passkey[]
    /**
     * Whether every bare-id entry was actually examined. False when the key
     * listing or the master key could not be read, or when an entry that *is*
     * a credential-provider payload could not be opened.
     *
     * Without it `flagged: []` is ambiguous — this function never rejects (see
     * below), so a total failure and a clean scan of an unflagged keystore look
     * identical. A caller gating an irreversible action must branch on this,
     * not on the emptiness of `flagged`.
     *
     * An entry that is not a provider payload at all (the keystore's own legacy
     * `{iv, content}` writer shares the bare-id namespace) does not clear it:
     * that entry was examined, it simply isn't a credential record.
     */
    isComplete: boolean
}

/**
 * Every credential whose record carries the marker, plus whether the scan that
 * found them saw everything. Never rejects on a read failure: this feeds an
 * advisory banner on a settings screen, so a keychain that will not open must
 * degrade to "nothing to warn about", never to an error state over the passkey
 * list itself. {@link FlaggedPasskeyScan.isComplete} is what carries the
 * failure instead.
 */
export const readFlaggedPasskeyCredentials = async ({
    subtle,
    ...scanDeps
}: ReadFlaggedPasskeyCredentialsDeps): Promise<FlaggedPasskeyScan> => {
    const flagged: Passkey[] = []
    const isComplete = await scanFlatKeystore(
        scanDeps,
        async (payload, masterKey) => {
            if (!isNativeProviderRecordPayload(payload)) return
            const passkey = flatRecordToPasskey(
                await openNativeProviderRecord(subtle, masterKey, payload),
            )
            if (passkey?.needsMigration) flagged.push(passkey)
        },
    )
    return { flagged, isComplete }
}
