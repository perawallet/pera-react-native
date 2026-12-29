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
    chainAccountOf,
    signingKeyOn,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    entropyToIndices,
    handOffSecret,
    indicesToUtf8Bytes,
    kmsCore,
    SIGNING_ACCESS_DOMAIN,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import {
    bytesEqual,
    bytesToHex,
    logger,
    toUrlSafeBase64,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { LegacyPasskey } from '@perawallet/wallet-extension-platform'
import {
    credentialIdBytesToStandardBase64,
    decodeCredentialIdToBytes,
    type DerivedLegacyPasskeyCredential,
    deriveLegacyPasskeyCredentialFromMainKey,
    deriveMainKey,
    type PasskeyCredentialIdBasis,
} from './passkeys/deriveLegacyPasskeyCredential'
import {
    createNativePasskeyWriter,
    nativePasskeyEntryExists,
    type NativePasskeyWriter,
} from '@perawallet/wallet-core-passkeys'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useMigrationGateStore } from '../store'

export type PasskeysMigrationResult = {
    imported: number
    skipped: number
    /** Passkeys whose import threw, so their credential may be missing. */
    failed: number
}

type DerivationInputs = {
    origin: string
    userName: string
    /** Standard-base64 credentialId; the MMKV key the native provider looks up by. */
    credentialId: string
    legacyIdBytes: Uint8Array
}

type PasskeyDerivation = {
    passkey: LegacyPasskey
    inputs: DerivationInputs
    derived: DerivedLegacyPasskeyCredential
}

/**
 * Reconstructs the WebAuthn origin dp256 derived against, for legacy Android.
 * Android stores the relying party as a bare host (`webauthn.io`), but the
 * derivation — and the credentialId the RP trusts — used the full origin
 * (`https://webauthn.io`), confirmed on-device. WebAuthn origins are
 * always `https` (except localhost), so prepend the scheme when absent; leave an
 * already-qualified origin untouched. (Legacy iOS derives with the origin
 * verbatim — see {@link resolvePlatformConvention}.)
 */
const toWebAuthnOrigin = (siteUrl: string): string =>
    /^[a-z][a-z0-9+.-]*:\/\//i.test(siteUrl) ? siteUrl : `https://${siteUrl}`

/**
 * Per-platform legacy derivation convention. Migration always reads the
 * same-platform legacy DB (in-place upgrade), so the device platform selects it; a
 * wrong guess only causes a safe skip (credentialId is verified before write).
 */
type PlatformPasskeyConvention = {
    resolveOrigin: (siteUrl: string) => string
    credentialIdBasis: PasskeyCredentialIdBasis
}

const resolvePlatformConvention = (): PlatformPasskeyConvention =>
    getProvider().deviceInfo.getDevicePlatform() === 'ios'
        ? { resolveOrigin: siteUrl => siteUrl, credentialIdBasis: 'raw-point' }
        : { resolveOrigin: toWebAuthnOrigin, credentialIdBasis: 'spki-der' }

/**
 * Validates a legacy row and resolves the inputs derivation needs. Returns
 * `null` for rows we can't migrate (missing fields, or an unreadable
 * credentialId — logged); the caller treats `null` as a skip.
 *
 * `userName` is the WebAuthn `user.name` — both legacy apps feed this exact
 * value into the derivation (confirmed on-device: not `user.id`).
 */
const resolveDerivationInputs = (
    passkey: LegacyPasskey,
    resolveOrigin: (siteUrl: string) => string,
): Nullable<DerivationInputs> => {
    const origin = passkey.siteUrl ? resolveOrigin(passkey.siteUrl) : ''
    const userName = passkey.userName
    if (!passkey.credentialId || !origin || !userName) return null

    const legacyIdBytes = decodeCredentialIdToBytes(passkey.credentialId)
    if (!legacyIdBytes) {
        logger.debug('[Migration] passkey skipped: unreadable id', {
            credentialId: passkey.credentialId,
        })
        return null
    }

    return {
        origin,
        userName,
        credentialId: credentialIdBytesToStandardBase64(legacyIdBytes),
        legacyIdBytes,
    }
}

/** `null` for a row no import can use: it lacks what the credential is derived from. */
export const importablePasskeyId = (passkey: LegacyPasskey): Nullable<string> =>
    resolveDerivationInputs(passkey, resolvePlatformConvention().resolveOrigin)
        ?.credentialId ?? null

/** Whether the credential is on this device, or the user removed it from here. */
export const isPasskeySettled = (credentialId: string): boolean =>
    nativePasskeyEntryExists(credentialId) ||
    useMigrationGateStore
        .getState()
        .removedPasskeyIds.includes(toUrlSafeBase64(credentialId))

type MigrationContext = {
    /** Whether the passkey's owning account migrated (is present in the store). */
    hasAccount: (address: string) => boolean
    /** Walk address → account → derived key → the HD seed that owns it. */
    resolveSeedKeyId: (address: string) => Optional<string>
    /**
     * Derived main key per seed, from the BIP39 phrase rebuilt out of its entropy
     * `secret-key` child (found by metadata); `undefined` when the seed has none.
     * PBKDF2 (210k) runs once and is reused.
     */
    getMainKey: (seedKeyId: string) => Promise<Optional<Uint8Array>>
    /** Native passkey writer; the keystore master key is fetched once and reused. */
    writePasskey: NativePasskeyWriter
    /** Per-platform legacy derivation convention (origin shape + id basis). */
    convention: PlatformPasskeyConvention
    /** Zeroes the secret buffers held for the batch (per-seed main keys + master key). */
    dispose: () => Promise<void>
}

// The phrase exists only as zeroable bytes for the KDF, never as a string.
const deriveMainKeyFromEntropy = async (
    seedKeyId: string,
): Promise<Optional<Uint8Array>> => {
    const mainKey = await kmsCore.withSeedEntropy(
        seedKeyId,
        SIGNING_ACCESS_DOMAIN,
        async entropy => {
            const indices = entropyToIndices(entropy)
            const phrase = indicesToUtf8Bytes(indices)
            try {
                return handOffSecret(await deriveMainKey(phrase))
            } finally {
                zeroBytes(indices, phrase)
            }
        },
    )
    return mainKey ?? undefined
}

const createMigrationContext = (chainId: ChainId): MigrationContext => {
    const keyById = new Map(
        getKeystoreStore().state.keys.map(key => [key.id, key]),
    )
    const accountByAddress = new Map(
        useAccountsStore.getState().accounts.flatMap(acc => {
            const address = chainAccountOf(acc, chainId)?.address
            return address === undefined ? [] : [[address, acc] as const]
        }),
    )
    const mainKeyBySeed = new Map<string, Promise<Optional<Uint8Array>>>()
    const writePasskey = createNativePasskeyWriter()

    return {
        hasAccount: address => accountByAddress.has(address),
        resolveSeedKeyId: address => {
            const account = accountByAddress.get(address)
            const keyPairId = account
                ? signingKeyOn(account, chainId)
                : undefined
            if (!keyPairId) return undefined
            const parentKeyId = (
                keyById.get(keyPairId)?.metadata as Optional<
                    Record<string, unknown>
                >
            )?.parentKeyId
            return typeof parentKeyId === 'string' ? parentKeyId : undefined
        },
        getMainKey: seedKeyId => {
            const cached = mainKeyBySeed.get(seedKeyId)
            if (cached) return cached
            const pending = deriveMainKeyFromEntropy(seedKeyId)
            mainKeyBySeed.set(seedKeyId, pending)
            // A failed keystore read would otherwise skip every passkey on this seed.
            pending.catch(() => {
                // allow-swallow: only drops a cached rejection; the rejection still reaches the awaiting caller
                if (mainKeyBySeed.get(seedKeyId) === pending) {
                    mainKeyBySeed.delete(seedKeyId)
                }
            })
            return pending
        },
        writePasskey,
        convention: resolvePlatformConvention(),
        dispose: async () => {
            const mainKeyWipes = Array.from(mainKeyBySeed.values(), pending =>
                pending.then(zeroBytes, () => {}),
            )
            await Promise.all([...mainKeyWipes, writePasskey.dispose()])
            mainKeyBySeed.clear()
        },
    }
}

const logDerivationMismatch = ({
    passkey,
    inputs,
    derived,
}: PasskeyDerivation): void => {
    logger.debug('[Migration] passkey skipped: derived credentialId mismatch', {
        credentialId: inputs.credentialId,
        address: passkey.address,
        legacyCredentialId: passkey.credentialId,
        legacyCredentialIdHex: bytesToHex(inputs.legacyIdBytes),
        derivedFromUserName: derived.credentialId,
        siteUrl: passkey.siteUrl,
        userName: inputs.userName,
        hasUserHandle: passkey.userHandle != null,
    })
}

const persistMigratedPasskey = async (
    { passkey, inputs, derived }: PasskeyDerivation,
    writePasskey: NativePasskeyWriter,
): Promise<void> => {
    // The WebAuthn `user.id` is what the RP gets back as the assertion
    // userHandle. It's required at registration, so a missing one means the
    // legacy row lost it — the credential is still written (it can sign in at
    // RPs that don't match on userHandle) but flagged.
    if (passkey.userHandle == null) {
        logger.debug(
            '[Migration] passkey has no WebAuthn user.id; assertion userHandle will be empty',
            { credentialId: inputs.credentialId, address: passkey.address },
        )
    }

    await writePasskey({
        credentialId: inputs.credentialId,
        origin: inputs.origin,
        userId: passkey.userHandle ?? '',
        userName: inputs.userName,
        displayName: passkey.userDisplayName ?? undefined,
        publicKeySpkiDer: derived.publicKeySpkiDer,
        privateKey: derived.privateKey,
        lastUsedAtMs: passkey.lastUsedAtMs,
    })
}

/**
 * Re-derives the credential from its account's seed and hands it over only
 * when it reproduces the relying party's id exactly. Resolves whether it did.
 */
const withReproducedCredential = async (
    passkey: LegacyPasskey,
    inputs: DerivationInputs,
    ctx: MigrationContext,
    onReproduced: (derivation: PasskeyDerivation) => Promise<void>,
): Promise<boolean> => {
    const seedKeyId = ctx.resolveSeedKeyId(passkey.address)
    if (!seedKeyId) {
        logger.debug('[Migration] passkey skipped: unresolved HD seed', {
            credentialId: inputs.credentialId,
            address: passkey.address,
        })
        return false
    }

    const derivedMainKey = await ctx.getMainKey(seedKeyId)
    if (!derivedMainKey) {
        logger.debug('[Migration] passkey skipped: seed has no entropy', {
            credentialId: inputs.credentialId,
            address: passkey.address,
        })
        return false
    }

    const derived = await deriveLegacyPasskeyCredentialFromMainKey({
        derivedMainKey,
        origin: inputs.origin,
        userName: inputs.userName,
        credentialIdBasis: ctx.convention.credentialIdBasis,
    })
    try {
        const derivation: PasskeyDerivation = { passkey, inputs, derived }
        if (!bytesEqual(derived.credentialIdBytes, inputs.legacyIdBytes)) {
            logDerivationMismatch(derivation)
            return false
        }
        await onReproduced(derivation)
        return true
    } finally {
        zeroBytes(derived.privateKey)
    }
}

/**
 * The ids of the passkeys an import can write here, found without writing any.
 * Rejects when a seed can't be read: that is no answer about its passkeys.
 */
export const reproduciblePasskeyIds = async (
    passkeys: readonly LegacyPasskey[],
    chainId: ChainId,
): Promise<string[]> => {
    if (passkeys.length === 0) return []
    const ctx = createMigrationContext(chainId)
    const ids: string[] = []
    try {
        for (const passkey of passkeys) {
            const inputs = resolveDerivationInputs(
                passkey,
                ctx.convention.resolveOrigin,
            )
            if (!inputs) continue
            const isReproduced = await withReproducedCredential(
                passkey,
                inputs,
                ctx,
                async () => {},
            )
            if (isReproduced) ids.push(inputs.credentialId)
        }
        return ids
    } finally {
        await ctx.dispose()
    }
}

type PasskeyMigrationOutcome = 'imported' | 'skipped'

/**
 * Validate → dedup → resolve seed → re-derive → verify credentialId → persist.
 * Persists only when re-derivation reproduces the RP's credentialId exactly, so
 * we never write an unsignable entry.
 */
const migrateSinglePasskey = async (
    passkey: LegacyPasskey,
    ctx: MigrationContext,
    writtenIds: Set<string>,
): Promise<PasskeyMigrationOutcome> => {
    const inputs = resolveDerivationInputs(
        passkey,
        ctx.convention.resolveOrigin,
    )
    if (!inputs) return 'skipped'

    // Idempotency + the existence check key off the legacy credentialId bytes
    // alone, so they don't require the expensive derivation.
    if (
        writtenIds.has(inputs.credentialId) ||
        isPasskeySettled(inputs.credentialId)
    ) {
        return 'skipped'
    }

    if (!ctx.hasAccount(passkey.address)) {
        logger.debug('[Migration] passkey skipped: account not migrated', {
            credentialId: inputs.credentialId,
            address: passkey.address,
        })
        return 'skipped'
    }

    const isImported = await withReproducedCredential(
        passkey,
        inputs,
        ctx,
        derivation => persistMigratedPasskey(derivation, ctx.writePasskey),
    )
    if (!isImported) return 'skipped'
    writtenIds.add(inputs.credentialId)
    return 'imported'
}

/**
 * Migrates legacy passkeys so they keep *signing in* after the move from the
 * native (iOS/Android) apps — without re-registering with each relying party.
 * A passkey is re-derived, not transferred; see {@link migrateSinglePasskey}
 * for the per-passkey flow and {@link ./passkeys/deriveLegacyPasskeyCredential}
 * for the crypto.
 *
 * Idempotent: a credential already present in the keystore is skipped without
 * re-deriving (PBKDF2 is expensive).
 */
export const migratePasskeys = async (
    passkeys: LegacyPasskey[],
    chainId: ChainId,
): Promise<PasskeysMigrationResult> => {
    const result: PasskeysMigrationResult = {
        imported: 0,
        skipped: 0,
        failed: 0,
    }
    useMigrationGateStore.getState().markPasskeyRemovalsRecorded()
    if (passkeys.length === 0) return result

    const ctx = createMigrationContext(chainId)
    const writtenIds = new Set<string>()

    try {
        for (const passkey of passkeys) {
            try {
                const outcome = await migrateSinglePasskey(
                    passkey,
                    ctx,
                    writtenIds,
                )
                result[outcome] += 1
            } catch (err) {
                // allow-swallow: counted in `result.failed` and logged
                logger.error('[Migration] passkey import failed', {
                    credentialId: passkey.credentialId,
                    error: err,
                })
                result.failed += 1
            }
        }

        return result
    } finally {
        await ctx.dispose()
    }
}
