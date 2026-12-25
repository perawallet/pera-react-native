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
    decode,
    MasterKeyNotFoundError,
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    openData,
    readMasterKey,
    storage as keystoreStorage,
} from '@algorandfoundation/react-native-keystore'
import type { Key, KeyData } from '@algorandfoundation/keystore-core'
import {
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    isMasterKeyReadError,
    keystoreSubtle,
    masterKeyDeferReason,
    PASSKEY_MAIN_KEY_SCHEME,
} from '@perawallet/wallet-extension-provider'
import type { PasskeyAutofillService } from '@perawallet/wallet-extension-passkey-autofill'
import {
    PasskeyAutofillBootstrapError,
    PasskeyMasterKeyUnreadableError,
    type PasskeyBootstrapStep,
    type PasskeyMasterKeyStep,
} from '../errors'

export interface BootstrapPasskeyAutofillOptions {
    /** Required. The service registered on the provider. */
    service: PasskeyAutofillService
    /** Confirms which wallet roots are backed by an account. */
    getPasskeyAnchorSeedIds?: (keys: readonly Key[]) => ReadonlySet<string>
    /** Mints the main key of `seedKeyId` from its BIP39 entropy child. */
    mintPasskeyMainKey?: (
        seedKeyId: string,
        entropyChildId: string,
    ) => Promise<string>
    /**
     * True while the host app is backgrounded; the identity-store refresh is
     * then deferred to the next run. Absent, the refresh always runs.
     */
    isAppInBackground?: () => boolean
    /**
     * Android-only intent action ids matching the values declared in the
     * autofill Expo plugin / AndroidManifest.xml.
     */
    intentActions: {
        getPasskeyAction: string
        createPasskeyAction: string
    }
}

/**
 * Kept in step with `HD_ROOT_SHADOW_TYPES` in the provider extension's
 * `preflight/0001-retire-hd-root-shadow`, which **deletes** these records'
 * bare-id copies once the split `k/`+`m/` pair is verifiably present. This
 * list is the authority — it decides which id the credential provider is
 * actually handed.
 */
const HD_ROOT_KEY_TYPES = new Set<string>([
    'hd-root-key',
    'xhd-root-key',
    'hd-seed',
    'seed',
])

/**
 * `storeDisabled` is the expected state when the user hasn't enabled Pera as
 * their AutoFill provider, not a fault. The distinct `ReactNativePasskeyAutofill`
 * code 1 ("App Group is not configured") IS a real bug, so it must not match.
 * Exported for every caller of an identity-store-writing native method
 * (`refreshCredentialIdentities`, `clearCredentials`) that must not report
 * the disabled state as an error.
 */
export const isStoreDisabledError = (err: unknown): boolean =>
    err instanceof Error &&
    err.message.includes('ASCredentialIdentityStoreErrorDomain error 1')

/**
 * `instanceof` alone is not reliable across the package boundary: the error is
 * constructed inside the keystore package, and a duplicated copy of that package
 * under Metro puts the class in a different module instance, so the check
 * silently fails and a benign missing key gets reported to Crashlytics as an
 * error. `MasterKeyNotFoundError` sets `name` in its constructor, so matching on
 * it is a sound fallback — the same belt-and-braces ky uses for its own guards.
 */
const isMasterKeyNotFoundError = (err: unknown): boolean =>
    err instanceof MasterKeyNotFoundError ||
    (err instanceof Error && err.name === 'MasterKeyNotFoundError')

/**
 * `skipped`: no wallet yet, nothing to publish. `failed`: a native step
 * rejected and the remaining steps were NOT applied — the native side is at
 * most a prefix of the intended configuration, never a mix of old and new.
 * `ready` can also mean the identity refresh was deferred to the next
 * foreground run.
 */
export type PasskeyBootstrapOutcome = 'ready' | 'skipped' | 'failed'

// Thrown by `abortStep` after the failing step has been logged with its own
// `step` context; the outer catch recognises it and must not log twice.
const BOOTSTRAP_ABORT = Symbol('passkey-bootstrap-abort')

const abortStep = (step: PasskeyBootstrapStep, err: unknown): never => {
    logger.error(new PasskeyAutofillBootstrapError(step, toError(err)), {
        step,
    })
    throw BOOTSTRAP_ABORT
}

const reportedUnreadableSteps = new Set<PasskeyMasterKeyStep>()

// The bootstrap re-runs on every foreground, so a persistent fault reports once
// per session. The raw Keychain message stays out of the report.
const warnMasterKeyUnreadable = (
    step: PasskeyMasterKeyStep,
    err: unknown,
): void => {
    logger.warn('Master key unreadable in a passkey step', { step })
    if (reportedUnreadableSteps.has(step)) return
    reportedUnreadableSteps.add(step)
    logger.error(
        new PasskeyMasterKeyUnreadableError(step, masterKeyDeferReason(err)),
        { step },
    )
}

const opensRecord = async (
    masterKey: Uint8Array,
    sealed: string,
): Promise<boolean> => {
    try {
        await openData(keystoreSubtle, masterKey, sealed)
        return true
    } catch {
        return false
    }
}

/**
 * Whether the native side holds a key this one must not replace: one that opens
 * a record this one doesn't, or an unreadable one while this one opens nothing.
 * Records are opened only when the two differ, so no secret is read otherwise.
 */
const wouldReplaceGoodCopy = async (
    service: PasskeyAutofillService,
    masterKey: Uint8Array,
): Promise<boolean> => {
    let copy: Nullable<Uint8Array> = null
    try {
        try {
            copy = await service.readMasterKey()
            if (copy === null) return false
        } catch {
            // Unreadable, which on Android is for good, so it can't block forever.
        }
        if (
            copy?.length === masterKey.length &&
            copy.every((byte, index) => byte === masterKey[index])
        ) {
            return false
        }
        const sealed = keystoreStorage
            .getAllKeys()
            .filter(key => key.startsWith(MATERIAL_PREFIX))
            .map(key => keystoreStorage.getString(key) ?? '')
        let opened = 0
        for (const record of sealed) {
            if (await opensRecord(masterKey, record)) opened += 1
            else if (copy && (await opensRecord(copy, record))) return true
        }
        return sealed.length > 0 && opened === 0
    } finally {
        copy?.fill(0)
    }
}

let activeBootstrap: Nullable<Promise<PasskeyBootstrapOutcome>> = null
let bootstrapPauseCount = 0

export const withPasskeyAutofillPaused = async <T>(
    operation: () => Promise<T>,
): Promise<T> => {
    bootstrapPauseCount += 1
    try {
        // A native bridge write already in flight must settle before cleanup.
        await activeBootstrap?.catch(() => undefined)
        return await operation()
    } finally {
        bootstrapPauseCount -= 1
    }
}

/**
 * Bootstraps the native passkey autofill subsystem. Idempotent, and overlapping
 * calls coalesce into the first outstanding run.
 *
 * Reads MMKV rather than the reactive keystore store on purpose: that store
 * hydrates asynchronously, so it can be empty at cold start. MMKV is the
 * synchronous, always-current source of persisted keys.
 */
export const bootstrapPasskeyAutofill = (
    options: BootstrapPasskeyAutofillOptions,
): Promise<PasskeyBootstrapOutcome> => {
    if (bootstrapPauseCount > 0) return Promise.resolve('skipped')
    if (activeBootstrap) return activeBootstrap

    activeBootstrap = runBootstrap(options).finally(() => {
        activeBootstrap = null
    })
    return activeBootstrap
}

const runBootstrap = async (
    options: BootstrapPasskeyAutofillOptions,
): Promise<PasskeyBootstrapOutcome> => {
    const {
        service,
        intentActions,
        getPasskeyAnchorSeedIds,
        mintPasskeyMainKey,
        isAppInBackground = () => false,
    } = options

    let masterKey: Nullable<Buffer> = null
    try {
        let parentKeys = findParentKeyCandidates()
        const anchorIds = getPasskeyAnchorSeedIds?.(parentKeys.keys)
        let registrationParent = findRegistrationParent(parentKeys, anchorIds)
        if (
            mintPasskeyMainKey &&
            (!registrationParent ||
                !parentKeys.mainKeys.includes(registrationParent)) &&
            (await mintAnchoredMainKey(
                parentKeys,
                anchorIds,
                mintPasskeyMainKey,
            ))
        ) {
            parentKeys = findParentKeyCandidates()
            registrationParent = findRegistrationParent(parentKeys, anchorIds)
        }
        await service
            .setRegistrationParentKeyId(registrationParent?.id ?? '')
            .catch(err => abortStep('setRegistrationParentKeyId', err))

        try {
            masterKey = await readMasterKey()
        } catch (err) {
            // A missing master key means the user hasn't created or restored a
            // wallet yet — there is no credential to publish, and the bootstrap
            // re-runs on the next launch. That's a precondition, not a fault,
            // so it stays off the crash reporter. Scoped to this call: the same
            // error from anywhere downstream is unexpected and still reported.
            if (isMasterKeyNotFoundError(err)) {
                logger.warn(
                    'No master key yet; skipping passkey autofill bootstrap',
                    { step: 'bootstrapPasskeyAutofill' },
                )
                // A wipe goes on without a stuck identity store, which then
                // still suggests the deleted passkeys' sites and user names.
                if (
                    !isAppInBackground() &&
                    (await service.isProviderActive().catch(() => false))
                ) {
                    await service
                        .refreshCredentialIdentities()
                        .catch(() => undefined)
                }
                return 'skipped'
            }
            if (isMasterKeyReadError(err)) {
                warnMasterKeyUnreadable('bootstrapPasskeyAutofill', err)
                return 'failed'
            }
            throw err
        }

        if (await wouldReplaceGoodCopy(service, masterKey)) {
            abortStep(
                'setMasterKey',
                new Error('The copy to replace may still be needed'),
            )
        }

        // Raw bytes, so no non-zeroable hex string is ever materialized in the
        // JS heap. The Buffer polyfill is copied into a genuine Uint8Array so
        // Expo's bridge marshals it to Swift Data / Kotlin ByteArray.
        const masterKeyBytes = Uint8Array.from(masterKey)
        try {
            await service
                .setMasterKey(masterKeyBytes)
                .catch(err => abortStep('setMasterKey', err))
        } finally {
            masterKeyBytes.fill(0)
        }

        await configureParentKey(service, parentKeys, registrationParent)

        await service
            .configureIntentActions(
                intentActions.getPasskeyAction,
                intentActions.createPasskeyAction,
            )
            .catch(err => abortStep('configureIntentActions', err))

        // Identity-store writes made while backgrounded appear to fail with an
        // opaque internalError (code 0); the next foreground run refreshes.
        if (isAppInBackground()) return 'ready'

        // Only meaningful when Pera is the active credential provider —
        // otherwise iOS rejects with `storeDisabled`, a benign expected state
        // that would otherwise surface as an error toast on every foreground.
        const providerActive = await service
            .isProviderActive()
            .catch(() => false)

        if (providerActive) {
            await service.refreshCredentialIdentities().catch(err => {
                // Tolerate the check→enable race: the store may have been
                // disabled between getState() and the write. A genuinely
                // different failure (e.g. App Group misconfiguration, a
                // different error domain) still surfaces as an error.
                if (isStoreDisabledError(err)) {
                    logger.warn(
                        'AutoFill identity store disabled; skipping refresh',
                        { step: 'refreshCredentialIdentities' },
                    )
                    return
                }
                // The app left the foreground mid-write, so the same iOS
                // rejection applies; the next foreground run retries.
                if (isAppInBackground()) {
                    logger.warn(
                        'App backgrounded during AutoFill identity refresh; skipping',
                        {
                            step: 'refreshCredentialIdentities',
                            error: String(err),
                        },
                    )
                    return
                }
                abortStep('refreshCredentialIdentities', err)
            })
        }

        return 'ready'
    } catch (err) {
        if (err !== BOOTSTRAP_ABORT) {
            // Surface the actual error object (with stack) instead of string-
            // interpolating it — `${err}` discards the stack and leaves the
            // caller staring at a bare "TypeError: undefined is not a function".
            logger.error(err as Error, { step: 'bootstrapPasskeyAutofill' })
        }
        return 'failed'
    } finally {
        if (masterKey) masterKey.fill(0)
    }
}

// Code-unit order, deliberately locale-independent: the pick must be the same
// on every launch and every device.
const byId = (a: KeyData, b: KeyData): number => {
    if (a.id < b.id) return -1
    return a.id > b.id ? 1 : 0
}

/**
 * Every derivation-parent candidate, from one pass over the plaintext `k/`
 * bucket. No material is decrypted and no biometric prompt is raised to answer
 * "which key is it".
 *
 * The main key must be found by a full scan rather than by taking the first
 * `hd-root-key`: it shares that type with the XHD root and is told apart only
 * by `metadata.scheme`. Both lists come back sorted by id because MMKV's
 * `getAllKeys` order is arbitrary — without the sort, which root wins a tie
 * would silently change between launches.
 */
type ParentKeyCandidates = {
    keys: KeyData[]
    mainKeys: KeyData[]
    hdRoots: KeyData[]
}

const findParentKeyCandidates = (): ParentKeyCandidates => {
    let scanned = 0
    const keys: KeyData[] = []
    const mainKeys: KeyData[] = []
    const hdRoots: KeyData[] = []

    for (const key of keystoreStorage.getAllKeys()) {
        if (!key.startsWith(METADATA_PREFIX)) continue
        const raw = keystoreStorage.getString(key)
        if (!raw) continue
        scanned += 1
        let record: KeyData
        try {
            record = decode(raw) as KeyData
        } catch (err) {
            logger.warn('Skipping an unreadable keystore metadata entry', {
                step: 'findParentKeyCandidates',
                key,
                err: String(err),
            })
            continue
        }

        if (!record || typeof record !== 'object') continue
        keys.push(record)
        const scheme = (record.metadata as Optional<{ scheme?: unknown }>)
            ?.scheme
        if (
            record.type === 'hd-root-key' &&
            scheme === PASSKEY_MAIN_KEY_SCHEME
        ) {
            mainKeys.push(record)
            continue
        }
        if (HD_ROOT_KEY_TYPES.has(record.type)) hdRoots.push(record)
    }

    if (mainKeys.length === 0 && hdRoots.length === 0) {
        logger.warn(
            scanned === 0
                ? 'Keystore MMKV is empty; passkey autofill has no HD root key to derive from'
                : 'No HD root key found in keystore; passkey autofill will not be able to derive credentials',
            { keyCount: scanned, lookingFor: Array.from(HD_ROOT_KEY_TYPES) },
        )
    }

    return { keys, mainKeys: mainKeys.sort(byId), hdRoots: hdRoots.sort(byId) }
}

/** Each anchored root's BIP39 entropy child id, keyed by root id. */
const anchoredEntropyChildren = (
    keys: readonly KeyData[],
    anchorIds: ReadonlySet<string>,
): Map<string, string> => {
    const byRoot = new Map<string, string>()
    for (const key of keys) {
        const { entropyKey, parentKeyId } = key.metadata ?? {}
        if (
            key.type !== 'secret-key' ||
            entropyKey !== true ||
            typeof parentKeyId !== 'string' ||
            !anchorIds.has(parentKeyId)
        )
            continue
        const seen = byRoot.get(parentKeyId)
        if (seen === undefined || key.id < seen) byRoot.set(parentKeyId, key.id)
    }
    return byRoot
}

const findRegistrationParent = (
    { keys, mainKeys, hdRoots }: ParentKeyCandidates,
    anchorIds: Optional<ReadonlySet<string>>,
): Optional<KeyData> => {
    if (!anchorIds?.size) return undefined

    const entropyIds = new Set(
        anchoredEntropyChildren(keys, anchorIds).values(),
    )

    return (
        mainKeys.find(key => {
            const parentKeyId = key.metadata?.parentKeyId
            return (
                typeof parentKeyId === 'string' && entropyIds.has(parentKeyId)
            )
        }) ?? hdRoots.find(root => anchorIds.has(root.id))
    )
}

/**
 * Mints a main key on the lowest-id account-backed root with an entropy child,
 * as the extension's `resolveMainKeyId` does. Without it, a device whose only
 * main key sits on an abandoned import's seed (`repairs/0003` picks by id, not
 * by account) would register new mobile passkeys under the XHD root while the
 * extension registers them under the main key, from the same mnemonic.
 */
const mintAnchoredMainKey = async (
    { keys, hdRoots }: ParentKeyCandidates,
    anchorIds: Optional<ReadonlySet<string>>,
    mint: NonNullable<BootstrapPasskeyAutofillOptions['mintPasskeyMainKey']>,
): Promise<boolean> => {
    if (!anchorIds?.size) return false
    const entropyByRoot = anchoredEntropyChildren(keys, anchorIds)
    const root = hdRoots.find(({ id }) => entropyByRoot.has(id))
    const entropyChildId = root && entropyByRoot.get(root.id)
    if (!root || !entropyChildId) return false

    try {
        await mint(root.id, entropyChildId)
        return true
    } catch (err) {
        // Registration falls back to the anchored root; the next refresh retries.
        if (isMasterKeyReadError(err)) {
            warnMasterKeyUnreadable('mintPasskeyMainKey', err)
        } else {
            logger.error(err as Error, { step: 'mintPasskeyMainKey' })
        }
        return false
    }
}

const configureParentKey = async (
    service: PasskeyAutofillService,
    { mainKeys, hdRoots }: ParentKeyCandidates,
    registrationParent: Optional<KeyData>,
): Promise<void> => {
    if (mainKeys.length > 0) {
        // An account-backed main key beside ones left on abandoned imports'
        // seeds is expected; several with none account-backed is not.
        if (
            mainKeys.length > 1 &&
            !(registrationParent && mainKeys.includes(registrationParent))
        ) {
            logger.error(
                new Error(
                    `Expected one passkey main key, found ${mainKeys.length}: ${mainKeys
                        .map(k => k.id)
                        .join(', ')}`,
                ),
                { step: 'configureParentKey' },
            )
        }
        await service
            .setMainKeyId(mainKeys[0].id)
            .catch(err => abortStep('setMainKeyId', err))
        return
    }

    if (hdRoots.length > 0) {
        if (hdRoots.length > 1) {
            // Legitimate for a multi-wallet user whose main key hasn't been
            // minted yet; the id-sorted pick is stable but still arbitrary.
            logger.warn(
                'Multiple HD roots and no passkey main key; wiring the first by id',
                {
                    step: 'configureParentKey',
                    hdRootId: hdRoots[0].id,
                    candidateCount: hdRoots.length,
                },
            )
        }
        // Deprecated upstream, but it is what a wallet with no main key yet
        // still derives from, and `selectParentKey` honours a credential's
        // pinned scheme either way.
        await service
            .setHdRootKeyId(hdRoots[0].id)
            .catch(err => abortStep('setHdRootKeyId', err))
        return
    }

    // No local root, but the native side may still point at one from a
    // previous wallet. `''` never resolves to a key, so both providers fail
    // closed instead of deriving from a parent this keystore no longer holds.
    // Only the pointer is invalidated — stored credentials are not touched,
    // so a transient scan miss cannot destroy them.
    const staleId = await service.getHdRootKeyId().catch(() => null)
    if (staleId) {
        logger.warn(
            'Keystore has no HD root but native still holds a parent key id; invalidating it',
            { step: 'configureParentKey' },
        )
        await service
            .setHdRootKeyId('')
            .catch(err => abortStep('setHdRootKeyId', err))
    }
}

/**
 * Resets the singleton lock. Test-only.
 */
export const __resetBootstrapForTests = (): void => {
    activeBootstrap = null
    reportedUnreadableSteps.clear()
}
