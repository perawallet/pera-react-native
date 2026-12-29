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

import { vi } from 'vitest'
import type { I18nKey } from '@perawallet/wallet-core-chain-contract'

// Mock @perawallet/wallet-core-shared
vi.mock('@perawallet/wallet-core-shared', async () => {
    // Real enum, not a hand-copied literal: nothing fails if a copy falls
    // behind — a missing member just yields undefined, making
    // TITLE_KEY_BY_CATEGORY[undefined] produce t(undefined) silently. base.ts
    // has no runtime imports, so pulling it in by module path is side-effect
    // free.
    const { ErrorCategory } = await vi.importActual<
        typeof import('@packages/shared/src/errors/base')
    >('@packages/shared/src/errors/base')

    // The same module the app resolves, so its `I18nKey` brand matches the types.
    const { i18nKey } = await vi.importActual<
        typeof import('@perawallet/wallet-core-chain-contract')
    >('@perawallet/wallet-core-chain-contract')

    // Same reasoning as ErrorCategory: bytes.ts has no runtime imports, so it is
    // side-effect free to pull in by path. These decode persisted byte fields —
    // a stub returning undefined would hide every note and group id under test.
    const { toBytes, decodeBytesToText, hasUnprintableChars } =
        await vi.importActual<
            typeof import('@packages/shared/src/utils/bytes')
        >('@packages/shared/src/utils/bytes')

    // urls.ts only imports plain constants, so the real origin checks are safe.
    const { originOf, isSameOrigin, isUrlFromApprovedSource } =
        await vi.importActual<typeof import('@packages/shared/src/utils/urls')>(
            '@packages/shared/src/utils/urls',
        )

    // date-time-formatter.ts imports nothing, so the real dates are safe.
    const { getDateTimeFormatter } = await vi.importActual<
        typeof import('@packages/shared/src/utils/date-time-formatter')
    >('@packages/shared/src/utils/date-time-formatter')

    // errors.ts only loads the side-effect-free redaction module, so the real
    // one-line summary is safe to use.
    const { describeError } = await vi.importActual<
        typeof import('@packages/shared/src/utils/errors')
    >('@packages/shared/src/utils/errors')

    // Same reasoning again: expected.ts only imports the AppError type from
    // base.ts, so pulling in the real classifier is side-effect free. Its
    // `instanceof AppError` check targets the real class, not this mock's
    // hand-rolled one, but every caller here has already exhausted the
    // AppError/SubmissionError/NoConnectionError branches by the time it is
    // reached, so it only ever sees plain Errors.
    const { isExpectedError, isRawPlatformNetworkError } =
        await vi.importActual<
            typeof import('@packages/shared/src/errors/expected')
        >('@packages/shared/src/errors/expected')

    // Real money math, not a stub: unit-conversion.ts imports only constants
    // and decimal-config.
    const unitConversion = await vi.importActual<
        typeof import('@packages/shared/src/utils/unit-conversion')
    >('@packages/shared/src/utils/unit-conversion')
    // json.ts imports only base64-js and decimal.js, and signing's real store
    // persists through these tags.
    const { stringifyTypedJson, parseTypedJson } = await vi.importActual<
        typeof import('@packages/shared/src/utils/json')
    >('@packages/shared/src/utils/json')
    // Every real store persists through this, so a stub would hide its
    // hydration. The core is the logger-free half: the real logger pulls in
    // @perawallet/wallet-core-config, which many specs mock without `config`.
    const {
        createGuardedPersist,
        isPersistedStoreIntact,
        readQuarantinedStates,
    } = await vi.importActual<
        typeof import('@packages/shared/src/utils/guarded-persist-core')
    >('@packages/shared/src/utils/guarded-persist-core')
    const guardedPersist = createGuardedPersist({
        critical: () => {},
        warn: () => {},
    })
    // Imports only constants and decimal.js; the precision policy reads it, so a stub would
    // invalidate every asset-amount formatting assertion.
    const { resolveAssetDisplayPrecision, roundAssetAmountForDisplay } =
        await vi.importActual<
            typeof import('@packages/shared/src/utils/asset-precision')
        >('@packages/shared/src/utils/asset-precision')
    // Imports only decimal.js; a stub would hide which unit an amount is scaled to.
    const { abbreviateLargeAmount } = await vi.importActual<
        typeof import('@packages/shared/src/utils/amount-abbreviation')
    >('@packages/shared/src/utils/amount-abbreviation')
    const { percentChange } = await vi.importActual<
        typeof import('@packages/shared/src/utils/percent-change')
    >('@packages/shared/src/utils/percent-change')
    // No imports; a stub would make every salt or byte comparison under test pass or fail blindly.
    const { bytesEqual, concatBytes } = await vi.importActual<
        typeof import('@packages/shared/src/utils/arrays')
    >('@packages/shared/src/utils/arrays')
    // No runtime imports; the real accounts and signing stores persist through it.
    const { gateWritesOnHydration } = await vi.importActual<
        typeof import('@packages/shared/src/utils/hydration-gate')
    >('@packages/shared/src/utils/hydration-gate')

    // Mirrors packages/shared/src/errors/base.ts: the metadata defaulting, the
    // third `originalError` argument, and the instance members consumers reach
    // for (`timestamp`, `toJSON`, `isMinor`, `shouldReport`). `name` comes from
    // `this.constructor.name` exactly as production does — subclass names are
    // load-bearing, both for the integration tests that assert on them and for
    // sanitizeErrorForWebview's relay allowlist.
    type AppErrorMetadata = {
        severity: string
        category: string
        messageKey?: I18nKey
        titleKey?: I18nKey
        params?: Record<string, unknown>
        recoverable: boolean
        retryable: boolean
        expected?: boolean
        reportCode?: string
    }

    type ErrorMessageKeys = { titleKey: I18nKey; bodyKey: I18nKey }

    class AppError extends Error {
        public readonly metadata: AppErrorMetadata
        public readonly originalError?: Error
        public readonly timestamp: Date

        constructor(
            message: string,
            metadata: Partial<AppErrorMetadata> = {},
            originalError?: Error,
        ) {
            super(message)
            this.name = this.constructor.name
            this.originalError = originalError
            this.timestamp = new Date()
            this.metadata = {
                severity: 'medium',
                category: 'unknown',
                recoverable: true,
                retryable: false,
                ...metadata,
            }
        }

        isMinor(): boolean {
            return this.metadata.severity === 'low'
        }

        // HIGH or CRITICAL only — deliberately NOT `!isMinor()`, which would
        // report every MEDIUM error.
        shouldReport(): boolean {
            return (
                this.metadata.severity === 'high' ||
                this.metadata.severity === 'critical'
            )
        }

        toJSON(): Record<string, unknown> {
            return {
                name: this.name,
                message: this.message,
                metadata: this.metadata,
                timestamp: this.timestamp,
                stack: this.stack,
                originalError: this.originalError?.message,
            }
        }
    }

    // Mirrors packages/shared/src/errors/network.ts — kept minimal but
    // faithful to the real `kind` taxonomy and key-mapping switch so tests
    // exercising PeraNetworkError get realistic behavior from the mock.
    // severity/retryable mirror SEVERITY_BY_KIND / RETRYABLE_BY_KIND in the
    // real module, so a test asserting retryability on a network error is
    // asserting against production behaviour rather than fiction.
    const RETRYABLE_BY_KIND: Record<string, boolean> = {
        offline: true,
        timeout: true,
        server: true,
        client: false,
        unknown: false,
    }
    const SEVERITY_BY_KIND: Record<string, string> = {
        offline: 'medium',
        timeout: 'medium',
        server: 'medium',
        client: 'low',
        unknown: 'medium',
    }

    class InputTooLargeError extends AppError {
        constructor(
            public readonly label: string,
            public readonly limit: number,
            public readonly actual: number,
        ) {
            super(`${label} exceeds maximum size (${actual} > ${limit})`, {
                severity: 'low',
                category: 'validation',
            })
            this.name = 'InputTooLargeError'
        }
    }

    class PeraNetworkError extends AppError {
        public readonly kind: string
        public readonly status?: number
        public readonly backendCode?: string

        constructor(
            kind: string,
            {
                status,
                originalError,
                backendCode,
            }: {
                status?: number
                originalError?: Error
                backendCode?: string
            } = {},
        ) {
            super(
                `[network:${kind}]`,
                {
                    severity: SEVERITY_BY_KIND[kind] ?? 'medium',
                    category: 'network',
                    retryable: RETRYABLE_BY_KIND[kind] ?? false,
                },
                originalError,
            )
            this.kind = kind
            this.status = status
            this.backendCode = backendCode
        }
    }

    // Mirrors packages/shared/src/errors/network.ts's NoConnectionError.
    // Declared here (rather than only in the returned object below) so
    // getNetworkErrorMessageKeys can reference it.
    class NoConnectionError extends AppError {
        constructor() {
            super('No network connection found', {
                severity: 'high',
                category: 'network',
                retryable: true,
            })
        }
    }

    // Mirrors packages/shared/src/errors/blockchain.ts. The real AlgodError
    // extends it, so app specs that load AlgodError need it on this mock.
    class BlockchainError extends AppError {
        constructor(
            message: string,
            originalError?: Error,
            metadata: Partial<AppErrorMetadata> = {},
        ) {
            super(
                message,
                {
                    severity: 'high',
                    category: 'blockchain',
                    retryable: false,
                    messageKey: i18nKey('errors.blockchain.generic'),
                    ...metadata,
                },
                originalError,
            )
        }
    }

    const isPeraNetworkError = (error: unknown): error is PeraNetworkError =>
        error instanceof PeraNetworkError

    // Mirrors packages/shared/src/errors/network.ts. A function declaration so
    // it can reach PeraServiceUnavailableError, declared further down.
    function isChainRefusedError(error: unknown): boolean {
        return (
            (error instanceof PeraServiceUnavailableError &&
                error.isChainRefused) ||
            (isPeraNetworkError(error) &&
                error.status === 422 &&
                (error.backendCode === 'unknown_chain' ||
                    error.backendCode === 'chain_not_enabled'))
        )
    }

    // Mirrors isDeviceAttestationRefusedError in packages/shared/src/errors/network.ts.
    const isDeviceAttestationRefusedError = (error: unknown): boolean =>
        isPeraNetworkError(error) &&
        (error.status === 401 || error.status === 403) &&
        error.backendCode !== undefined &&
        error.backendCode.startsWith('APP_INTEGRITY_') &&
        error.backendCode !== 'APP_INTEGRITY_PLATFORM_NOT_ALLOWED'

    // Mirrors packages/shared/src/errors/integrity.ts: a sibling of
    // PeraNetworkError, never an instance of it.
    class IntegrityRequiredError extends AppError {
        public readonly code: string | null
        public readonly status: number
        public readonly hadToken: boolean
        public readonly tokenExpiresAt: number | null

        constructor({
            code,
            status,
            hadToken,
            tokenExpiresAt = null,
        }: {
            code: string | null
            status: number
            hadToken: boolean
            tokenExpiresAt?: number | null
        }) {
            super(`[integrity] ${status} ${code ?? 'no valid credential'}`, {
                severity: 'medium',
                category: 'network',
                retryable: true,
                expected: true,
                titleKey: i18nKey('errors.integrity.unavailable.title'),
                messageKey: i18nKey('errors.integrity.unavailable.body'),
            })
            this.code = code
            this.status = status
            this.hadToken = hadToken
            this.tokenExpiresAt = tokenExpiresAt
        }
    }

    const isIntegrityRequiredError = (
        error: unknown,
    ): error is IntegrityRequiredError =>
        error instanceof IntegrityRequiredError

    // Mirrors packages/shared/src/errors/pera-service.ts. Thrown by the
    // request layer for a scope with no Pera deployment (betanet, custom) or
    // missing the named service; the crash-reporting sites in QueryProvider
    // branch on the guard below.
    class PeraServiceUnavailableError extends AppError {
        public readonly scope:
            | { chainId: string; networkId: string }
            | undefined
        public readonly targetKey: string
        public readonly service: string | undefined
        public readonly isSwitchedOff: boolean
        public readonly isChainRefused: boolean

        constructor(
            target:
                | string
                | { chainId: string; networkId: string }
                | { deployment: string },
            service?: string,
            {
                isSwitchedOff = false,
                isChainRefused = false,
            }: { isSwitchedOff?: boolean; isChainRefused?: boolean } = {},
        ) {
            const scope =
                typeof target === 'string'
                    ? { chainId: 'algorand', networkId: target }
                    : 'deployment' in target
                      ? undefined
                      : target
            const scopeKey =
                scope === undefined
                    ? `deployment/${(target as { deployment: string }).deployment}`
                    : `${scope.chainId}/${scope.networkId}`
            super(
                `Pera services are not deployed for ${scopeKey}` +
                    (service === undefined ? '' : ` (service: ${service})`),
                {
                    severity: 'low',
                    category: 'network',
                    retryable: false,
                    recoverable: false,
                    messageKey: i18nKey('errors.pera_service.unavailable'),
                    params: { scope: scopeKey, service },
                },
            )
            this.scope = scope
            this.targetKey = scopeKey
            this.service = service
            this.isSwitchedOff = isSwitchedOff
            this.isChainRefused = isChainRefused
        }
    }

    const reportCodeOf = (error: unknown): string | undefined =>
        error instanceof AppError
            ? (error.metadata.reportCode ?? reportCodeOf(error.originalError))
            : undefined

    const isPeraServiceUnavailableError = (
        error: unknown,
    ): error is PeraServiceUnavailableError =>
        error instanceof PeraServiceUnavailableError

    // `ky` isn't a direct dependency of apps/mobile, so this mirrors ky's
    // isNetworkError predicate structurally (same name check used by
    // isTransientNetworkError above) instead of importing the real module.
    const isConnectivityError = (error: unknown): boolean => {
        if (isPeraNetworkError(error)) return error.kind === 'offline'
        if (error instanceof NoConnectionError) return true
        if (!(error instanceof Error)) return false
        return (
            error.name === 'NetworkError' ||
            /network request failed|fetch failed/i.test(error.message)
        )
    }

    const keysFor = (base: string): ErrorMessageKeys => ({
        titleKey: i18nKey(`${base}.title`),
        bodyKey: i18nKey(`${base}.body`),
    })

    const getNetworkErrorMessageKeys = (error: unknown): ErrorMessageKeys => {
        if (error instanceof NoConnectionError) {
            return keysFor('errors.network.no_connection')
        }
        if (isIntegrityRequiredError(error)) {
            return keysFor('errors.integrity.unavailable')
        }

        if (!isPeraNetworkError(error)) return keysFor('errors.general')
        if (isDeviceAttestationRefusedError(error)) {
            return keysFor('errors.general')
        }

        switch (error.kind) {
            case 'offline': {
                return keysFor('errors.network.no_connection')
            }
            case 'timeout': {
                return keysFor('errors.network.timeout')
            }
            case 'server': {
                return keysFor('errors.api.server_error')
            }
            case 'client': {
                if (error.status === 404) return keysFor('errors.api.not_found')
                if (error.status === 401 || error.status === 403) {
                    return keysFor('errors.api.unauthorized')
                }
                return keysFor('errors.api.generic')
            }
            default: {
                return keysFor('errors.general')
            }
        }
    }

    return {
        ALGO_ASSET_NAME: 'ALGO',
        ALGO_DECIMALS: 6,
        describeNodeError: vi.fn(() => undefined),
        ...unitConversion,
        percentChange,
        stringifyTypedJson,
        parseTypedJson,
        isAlgoAssetName: (value: string) => value === 'ALGO',
        logger: {
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
        },
        // Real implementations — package schemas evaluate uint64IdSchema at
        // import time, so it must be a genuine zod schema.
        uint64IdSchema: (await import('zod')).z
            .union([
                (await import('zod')).z.number().int().nonnegative(),
                (await import('zod')).z.string().regex(/^\d+$/),
            ])
            .transform(String),
        // Same reason — the card response schemas evaluate httpsUrlSchema at
        // import time. Taken from the module itself rather than hand-copied:
        // it imports only zod, so pulling it in by path is side-effect free.
        httpsUrlSchema: (
            await vi.importActual<
                typeof import('@packages/shared/src/api/schemas')
            >('@packages/shared/src/api/schemas')
        ).httpsUrlSchema,
        truncateMiddle: vi.fn(a => a),
        SHORT_ADDRESS_LENGTH: 11,
        LONG_ADDRESS_LENGTH: 20,
        dedupeSecondaryLabel: (primary: string, secondary?: string | null) =>
            secondary && secondary !== primary ? secondary : undefined,
        // Faithful to the real impl — useReturnToDapp builds browser-scheme
        // URLs from the stripped host+path, so an identity stub would leave
        // the https:// prefix embedded in the assertion targets.
        stripUrlScheme: vi.fn((url?: string) => {
            if (!url) return url
            const index = url.indexOf('//')
            return index >= 0 ? url.substring(index + 2) : url
        }),
        originOf,
        getDateTimeFormatter,
        isSameOrigin,
        isUrlFromApprovedSource,
        // Real implementations — serialized route params round-trip through
        // these, so a stub would silently corrupt every public key fixture.
        hexToBytes: (hex: string): Uint8Array => {
            const bytes = new Uint8Array(hex.length / 2)
            for (let i = 0; i < hex.length; i += 2) {
                bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16)
            }
            return bytes
        },
        bytesToHex: (bytes: Uint8Array): string =>
            Array.from(bytes)
                .map(b => b.toString(16).padStart(2, '0'))
                .join(''),
        toBytes,
        decodeBytesToText,
        hasUnprintableChars,
        // Must mirror the real constant (packages/shared/src/models/constants.ts).
        // The precision policy reads this, so a wrong value silently invalidates
        // every precision/formatting assertion.
        DEFAULT_PRECISION: 2,
        PROVISIONAL_SEEDS_STORAGE_KEY: 'kms-provisional-seeds',
        ASSET_MAX_PRECISION: 6,
        resolveAssetDisplayPrecision,
        abbreviateLargeAmount,
        roundAssetAmountForDisplay,
        ZERO_DECIMAL: new (require('decimal.js').Decimal)(0),
        ALGO_EXPLORER_URL: 'https://explorer.perawallet.app',
        // Must mirror packages/shared/src/models/base-types.ts — period pills
        // render from this list, so a missing member silently drops a pill.
        HISTORY_PERIODS: ['one-day', 'one-week', 'one-month', 'one-year'],
        formatDatetime: vi.fn(d => String(d)),
        formatRelativeTime: vi.fn(d => String(d)),
        formatTimeRemaining: vi.fn(() => '52m'),
        formatCurrency: vi.fn(
            (value, _decimals, currency) => `${currency || '$'}${value}`,
        ),
        formatNumber: vi.fn(value => String(value)),
        formatPercentage: vi.fn(
            (value: { toFixed: (p: number) => string }, precision = 2) =>
                `${value.toFixed(precision)}%`,
        ),
        // i18n/index.ts calls setActiveLocale at import time — any spec that
        // transitively imports it needs this mock to include the export.
        getActiveLocale: vi.fn(() => 'en'),
        setActiveLocale: vi.fn(),
        subscribeActiveLocale: vi.fn(() => () => undefined),
        useActiveLocale: vi.fn(() => 'en'),
        generateUniqueId: vi.fn(() => 'mock-uuid'),
        generateOrderedUniqueId: vi.fn(() => 'mock-time-uuid'),
        encodeToBase64: (bytes: Uint8Array) =>
            Buffer.from(bytes).toString('base64'),
        decodeFromBase64: (value: string) =>
            new Uint8Array(Buffer.from(value, 'base64')),
        // The mock replaces the module wholesale, so anything a package parser
        // reaches for has to be listed here or it reads as undefined and the
        // parser rejects valid input. bounds.ts pulls in strings.ts and its
        // decimal/locale/logging chain, which is why these are mirrored rather
        // than imported. They throw a plain Error: nothing outside bounds.ts's
        // own spec tests for InputTooLargeError, and both parsers catch every
        // throw.
        InputTooLargeError,
        assertMaxLength: (value: string, maxChars: number, label: string) => {
            if (value.length > maxChars) {
                throw new InputTooLargeError(label, maxChars, value.length)
            }
        },
        decodeBoundedBase64: (
            base64: string,
            maxBytes: number,
            label = 'base64 input',
        ) => {
            const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
            if (bytes.length > maxBytes) {
                throw new InputTooLargeError(label, maxBytes, bytes.length)
            }
            return bytes
        },
        toError: vi.fn((e: unknown) =>
            e instanceof Error ? e : new Error(String(e)),
        ),
        describeError,
        isPromiseLike: (value: unknown) =>
            typeof value === 'object' &&
            value !== null &&
            'then' in value &&
            typeof value.then === 'function',
        // Mirrors the real semantics (packages/shared/src/utils/async.ts):
        // reject with rejectWith(operation, ms) after `ms`, clear the timer
        // when the promise settles. Ledger timeout tests drive this with
        // fake timers, so it must be a genuine implementation.
        withTimeout: <T>(
            promise: Promise<T>,
            ms: number,
            operation: string,
            rejectWith?: (operation: string, ms: number) => Error,
        ): Promise<T> => {
            let timerId: ReturnType<typeof setTimeout> | undefined
            return new Promise<T>((resolve, reject) => {
                timerId = setTimeout(() => {
                    reject(
                        rejectWith
                            ? rejectWith(operation, ms)
                            : new Error(`${operation} timed out after ${ms}ms`),
                    )
                }, ms)
                promise.then(resolve, reject)
            }).finally(() => {
                if (timerId !== undefined) clearTimeout(timerId)
            })
        },
        timeoutErrorOf: (operation: string, ms: number): Error => {
            const error = new Error(`${operation} timed out after ${ms}ms`)
            error.name = 'TimeoutError'
            return error
        },
        // Mirrors the real semantics (packages/shared/src/api/query-client.ts):
        // timeouts, network errors, and 5xx HTTPErrors are transient. ky's own
        // guards match on error name, so name checks are faithful here.
        isTransientNetworkError: (error: unknown): boolean => {
            const e = error as {
                name?: string
                response?: { status?: number }
            } | null
            if (!e) return false
            if (isPeraNetworkError(error)) return error.metadata.retryable
            if (isIntegrityRequiredError(error)) return true
            if (e.name === 'TimeoutError' || e.name === 'NetworkError')
                return true
            return e.name === 'HTTPError' && (e.response?.status ?? 0) >= 500
        },
        AppError,
        BlockchainError,
        PeraNetworkError,
        isPeraNetworkError,
        isChainRefusedError,
        isDeviceAttestationRefusedError,
        INTEGRITY_TOKEN_REQUIRED_CODE: 'APP_INTEGRITY_TOKEN_REQUIRED',
        INTEGRITY_TOKEN_INVALID_CODE: 'APP_INTEGRITY_TOKEN_INVALID',
        IntegrityRequiredError,
        isIntegrityRequiredError,
        PeraServiceUnavailableError,
        isPeraServiceUnavailableError,
        reportCodeOf,
        isConnectivityError,
        getNetworkErrorMessageKeys,
        ErrorSeverity: {
            LOW: 'low',
            MEDIUM: 'medium',
            HIGH: 'high',
            CRITICAL: 'critical',
        },
        ErrorCategory,
        useClearAllData: vi.fn(() => vi.fn().mockResolvedValue(undefined)),
        registerStore: vi.fn(),
        bytesEqual,
        concatBytes,
        gateWritesOnHydration,
        guardedPersist,
        isPersistedStoreIntact,
        readQuarantinedStates,
        clearAllStores: vi.fn(),
        resetStoreRegistry: vi.fn(),
        getStoreRegistry: vi.fn(() => []),
        registerAccountCleanup: vi.fn(),
        runAccountCleanups: vi.fn().mockResolvedValue(undefined),
        resetAccountCleanupRegistry: vi.fn(),
        getAccountCleanupRegistry: vi.fn(() => []),
        createPersistStorage: () => ({
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        }),
        buildPrismUrl: vi.fn((url: string, width: number) =>
            url ? `${url}?width=${width}&quality=70` : undefined,
        ),
        getInitials: vi.fn((label: string, maxLetters: number = 2) => {
            const words = label.trim().split(/\s+/)
            if (words.length >= maxLetters) {
                return words
                    .slice(0, maxLetters)
                    .map((w: string) => w[0])
                    .join('')
                    .toUpperCase()
            }
            if (words.length === 1 && words[0].length > 0) {
                return words[0][0].toUpperCase()
            }
            return '?'
        }),
        useDebouncedValue: <T>(value: T) => value,
        // OFF-004 mutation policy. `mutationDefaults` is read at module-eval
        // time by QueryProvider, so it must be a real object (not a vi.fn).
        // Mirrors packages/shared/src/api/mutation-policy.ts.
        mutationDefaults: { throwOnError: false, networkMode: 'always' },
        assertOnline: vi.fn(),
        NoConnectionError,
        isExpectedError,
        isRawPlatformNetworkError,
        setDeviceSecretProvider: vi.fn(),
        setIntegrityTokenProvider: vi.fn(),
        readIntegrityToken: vi.fn(() => null),
        waitForIntegrityToken: vi.fn(async () => undefined),
        setIntegrityTokenWaiter: vi.fn(),
        setOnIntegrityRefused: vi.fn(() => () => undefined),
        createIntegrityHolds: () => ({ isHeld: () => false, hold: vi.fn() }),
        withLock: async <T>(_name: string, fn: () => Promise<T>) => fn(),
        withLockIfFree: async <T>(_name: string, fn: () => Promise<T>) => fn(),
        isLockHeld: async () => false,
        // The real provider's keystore revisions report and gate through these
        // when a spec boots it; the stubs never destroy anything.
        reportMigrationOutcome: vi.fn(),
        migrationId: (value: string) => value,
        readValue: (value: unknown) => ({ status: 'read', value }),
        readAbsent: () => ({ status: 'absent' }),
        readFailed: (reason: string) => ({ status: 'failed', reason }),
        deleteVerified: vi.fn(async () => ({
            outcome: 'refused',
            reason: 'no-replacement',
        })),
    }
})
