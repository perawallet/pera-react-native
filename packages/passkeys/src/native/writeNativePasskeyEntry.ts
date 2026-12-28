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

import type { Key } from '@algorandfoundation/keystore-core'
import {
    METADATA_PREFIX,
    readMasterKey,
    storage,
} from '@algorandfoundation/react-native-keystore'
import {
    sealNativeProviderRecord,
    toNativeByteArray,
} from './nativeProviderRecord'
import { notifyPasskeyChanged } from './passkeyChanges'
import {
    PASSKEY_NO_PRF_SCHEME,
    passkeyPrfAwaitingRoot,
    type PasskeyPrfInputs,
} from '../models/passkeyPrf'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import {
    toUrlSafeBase64,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getProvider,
    keystoreSubtle,
    PASSKEY_MAIN_KEY_SCHEME,
    writePasskeyCredential,
} from '@perawallet/wallet-extension-provider'

/**
 * Whether a credential already sits where the platform's provider reads it. A
 * `k/` record counts only on Android: the iOS provider reads only the flat
 * record, so a `k/` that `repairs/0002` left in place there must not stop the
 * import writing the one copy it can read.
 */
export const nativePasskeyEntryExists = (credentialId: string): boolean =>
    storage.getString(credentialId) !== undefined ||
    (getProvider().deviceInfo.getDevicePlatform() === 'android' &&
        storage.getString(METADATA_PREFIX + credentialId) !== undefined)

export type WriteNativePasskeyEntryParams = {
    /** Standard-base64 SHA-256(SPKI DER) — also the MMKV key. */
    credentialId: string
    /** WebAuthn relying-party origin (e.g. `webauthn.io`). */
    origin: string
    /**
     * WebAuthn `user.id` (base64). Returned to the relying party as the
     * assertion userHandle. See {@link buildKeystoreKeyData} for the
     * platform-specific metadata mapping.
     */
    userId: string
    /**
     * WebAuthn `user.name`. The display title; never returned to the RP.
     */
    userName?: string
    /**
     * WebAuthn `user.displayName`. Surfaced as `metadata.displayName` — the
     * preferred display title when present. Display-only.
     */
    displayName?: string
    /** 91-byte X.509/SPKI DER public key. */
    publicKeySpkiDer: Uint8Array
    /** Raw 32-byte P-256 private scalar. */
    privateKey: Uint8Array
    /** Signature counter; legacy passkeys carry no counter, so defaults to 0. */
    count?: number
    /**
     * The exact string that provably reproduced this credential. Persisted
     * because it cannot be re-guessed from the other fields: `userHandle` is
     * mapped differently per platform, so a credential collected on Android
     * and written on iOS loses the identity that worked.
     */
    identity?: string
    /**
     * The root the native provider computes the PRF secret from: the owning
     * seed's passkey-main key id, or the seed's own id for an account root.
     * Dropped when this device can't reproduce the secret.
     */
    parentKeyId?: string
    /**
     * The passkey-main key id (`passkeyMainKeyId(seedKeyId)`) a credential was
     * re-derived from. `passkeyBackupInputs` needs it to prove the credential
     * again when its stored key can't be read, and `parentKeyId` can't carry
     * it: the native providers read that one as the PRF root.
     */
    derivationKeyId?: string
    /**
     * The credential's recorded PRF inputs. `null` when its root is known to be
     * lost; `undefined` when nothing says what it was, which leaves the record
     * unstamped and its PRF secret on the account root.
     */
    prf?: Nullable<PasskeyPrfInputs>
    /**
     * The derivation counter fed to `derivePasskeyCredential`, NOT the WebAuthn
     * signature counter above. Stored separately because the two diverge as
     * soon as the credential is used.
     */
    counter?: number
    /** Optional last-used timestamp, preserved in metadata for parity. */
    lastUsedAtMs?: Nullable<number>
    /** Unix ms. Kept so a restored credential backs up with the same
     *  `createdAt` it was restored with, rather than a new one each sweep. */
    createdAtMs?: number
}

const nativeUserFields = ({
    userId: rawUserId,
    userName,
}: Pick<WriteNativePasskeyEntryParams, 'userId' | 'userName'>) => {
    const isAndroid = getProvider().deviceInfo.getDevicePlatform() === 'android'
    // Android's provider decodes userId as URL-safe; iOS writes the standard alphabet.
    const userId = isAndroid ? toUrlSafeBase64(rawUserId) : rawUserId
    // userHandle is platform-overloaded: Android's picker renders it as the
    // label (assertion reads userId) so it must be user.name; iOS uses it as
    // the assertion id (display reads userName).
    return { userId, userHandle: isAndroid ? (userName ?? userId) : userId }
}

/** Whether this platform's record carries the handle the PRF secret was
 *  recorded with. The native providers feed the lowercased handle into it. */
export const reproducesPasskeyPrfHandle = (
    params: Pick<WriteNativePasskeyEntryParams, 'prf' | 'userId' | 'userName'>,
): boolean =>
    params.prf != null &&
    params.prf.userHandle.toLowerCase() ===
        nativeUserFields(params).userHandle.toLowerCase()

/** The scheme to stamp, or none for a record that never stated one. */
const prfSchemeOf = (
    params: WriteNativePasskeyEntryParams,
): Optional<string> => {
    const { prf, parentKeyId } = params
    if (prf === undefined) return undefined
    const isReproducible =
        prf !== null &&
        reproducesPasskeyPrfHandle(params) &&
        // An unnamed account root predates the seed reference and is left to
        // the provider; a named root must be on this device.
        ((prf.scheme !== PASSKEY_MAIN_KEY_SCHEME &&
            prf.seedAddress === undefined) ||
            parentKeyId !== undefined)
    return isReproducible ? prf.scheme : PASSKEY_NO_PRF_SCHEME
}

const buildKeystoreKeyData = (params: WriteNativePasskeyEntryParams) => {
    const { userId, userHandle } = nativeUserFields(params)
    const scheme = prfSchemeOf(params)
    // Android fails the whole sign-in when a named parent has another scheme.
    const parentKeyId =
        scheme === PASSKEY_NO_PRF_SCHEME ? undefined : params.parentKeyId
    return {
        id: params.credentialId,
        type: 'hd-derived-p256',
        algorithm: 'P256',
        extractable: false,
        keyUsages: ['sign'],
        name: `Passkey: ${params.origin}`,
        privateKey: params.privateKey,
        publicKey: params.publicKeySpkiDer,
        metadata: {
            origin: params.origin,
            ...(params.identity != null ? { identity: params.identity } : {}),
            ...(parentKeyId != null ? { parentKeyId } : {}),
            ...(params.derivationKeyId != null
                ? { derivationKeyId: params.derivationKeyId }
                : {}),
            ...(scheme != null ? { scheme } : {}),
            ...(params.prf ? { prf: params.prf } : {}),
            ...(params.counter != null ? { counter: params.counter } : {}),
            userHandle,
            userId,
            ...(params.userName != null ? { userName: params.userName } : {}),
            ...(params.displayName != null
                ? { displayName: params.displayName }
                : {}),
            count: params.count ?? 0,
            ...(params.createdAtMs ? { createdAt: params.createdAtMs } : {}),
            ...(params.lastUsedAtMs != null
                ? { lastUsedAt: params.lastUsedAtMs }
                : {}),
        },
    }
}

type ProviderRecord = Record<string, unknown> & {
    id: string
    privateKey: Uint8Array
    publicKey: Uint8Array
}

const writeProviderRecord = async (
    subtle: SubtleCrypto,
    masterKey: Uint8Array,
    record: ProviderRecord,
): Promise<void> => {
    if (getProvider().deviceInfo.getDevicePlatform() === 'android') {
        // The Android provider lists `k/` without decrypting and opens `m/`
        // only after the user picks the credential.
        await writePasskeyCredential(masterKey, record.id, record)
        return
    }

    storage.set(
        record.id,
        await sealNativeProviderRecord(subtle, masterKey, {
            ...record,
            privateKey: toNativeByteArray(record.privateKey),
            publicKey: toNativeByteArray(record.publicKey),
        }),
    )
    notifyPasskeyChanged()
}

export type NativePasskeyWriter = ((
    params: WriteNativePasskeyEntryParams,
) => Promise<void>) & {
    /** Zeroes the cached master key (reused across the batch); await after the last write. */
    dispose: () => Promise<void>
}

/**
 * Creates a writer that fetches and decrypts the keystore master key once and
 * reuses it for every passkey written through the returned function. Migration
 * runs on the splash screen while the user waits, so collapsing the per-passkey
 * secure-storage round-trips into a single fetch keeps that wait short when a
 * user has many passkeys.
 *
 * Persists each credential where the platform's provider reads it. On Android
 * that is a `k/`+`m/` split record written through the provider's
 * `writePasskeyCredential`: the chooser lists `k/` without decrypting anything.
 * On iOS it is the flat bare-id envelope from `sealNativeProviderRecord`,
 * never the keystore's own `sealData`/`encode` — each fails silently, but
 * against a different reader. See `packages/passkeys/src/native/nativeProviderRecord.ts`.
 *
 * A failed fetch isn't cached, so a later write retries rather than inheriting a
 * poisoned key.
 */
export const createNativePasskeyWriter = (
    subtle: SubtleCrypto = keystoreSubtle,
): NativePasskeyWriter => {
    let masterKeyPromise: Optional<ReturnType<typeof readMasterKey>>

    const resolveMasterKey = (): ReturnType<typeof readMasterKey> => {
        if (!masterKeyPromise) {
            masterKeyPromise = readMasterKey().catch(err => {
                masterKeyPromise = undefined
                throw err
            })
        }
        return masterKeyPromise
    }

    const write: NativePasskeyWriter = async params =>
        writeProviderRecord(
            subtle,
            await resolveMasterKey(),
            buildKeystoreKeyData(params),
        )

    write.dispose = (): Promise<void> => {
        const pending = masterKeyPromise
        masterKeyPromise = undefined
        return pending ? pending.then(zeroBytes, () => {}) : Promise.resolve()
    }

    return write
}

/**
 * One-off write that fetches the master key for this single entry. Prefer
 * {@link createNativePasskeyWriter} when writing many entries in a batch.
 */
export const writeNativePasskeyEntry = async (
    params: WriteNativePasskeyEntryParams,
    subtle?: SubtleCrypto,
): Promise<void> => {
    const write = createNativePasskeyWriter(subtle)
    try {
        await write(params)
    } finally {
        await write.dispose()
    }
}

/**
 * Stamps a restored credential with the PRF root its backup recorded, once
 * `parentKeyId` (that root, resolved from the recorded seed) is on this device.
 * Resolves to whether it wrote: only a record `passkeyPrfAwaitingRoot` accepts
 * is touched. `privateKey` stays the caller's to zero.
 */
export const restoreNativePasskeyPrfRoot = async (
    key: Key,
    privateKey: Uint8Array,
    parentKeyId: string,
    subtle: SubtleCrypto = keystoreSubtle,
): Promise<boolean> => {
    const metadata = (key.metadata ?? {}) as Record<string, unknown>
    const prf = passkeyPrfAwaitingRoot(metadata)
    if (prf === null || !key.publicKey) return false

    const masterKey = await readMasterKey()
    try {
        await writeProviderRecord(subtle, masterKey, {
            ...key,
            privateKey,
            publicKey: key.publicKey,
            metadata: { ...metadata, scheme: prf.scheme, parentKeyId },
        })
    } finally {
        zeroBytes(masterKey)
    }
    return true
}
