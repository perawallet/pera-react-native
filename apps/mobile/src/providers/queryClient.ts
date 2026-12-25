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

// The TanStack client singleton, split out of QueryProvider.tsx so it can be
// imported without dragging React, react-native, or the app's `@utils` aliases
// along with it.
//
// The extension's offscreen document (apps/browser/src/offscreen) shares this
// exact instance so both realms hit one cache — but it is headless, and
// pulling the provider component in made apps/browser's tsc program compile a
// react-native file it has no aliases for.
import {
    MutationCache,
    QueryCache,
    QueryClient,
    type Query,
} from '@tanstack/react-query'
import { config } from '@perawallet/wallet-core-config'
import {
    describeError,
    isPeraServiceUnavailableError,
    isTransientNetworkError,
    logger,
    mutationDefaults,
    type PeraServiceUnavailableError,
    type Optional,
} from '@perawallet/wallet-core-shared'

type PeraBackendUnavailableHandler = (
    error: PeraServiceUnavailableError,
) => void

// Set by QueryProvider (a React subtree that can reach the toast layer); this
// module itself stays free of react-native imports so the browser extension's
// offscreen document can share the same QueryClient instance.
let peraBackendUnavailableHandler: Optional<PeraBackendUnavailableHandler>

/**
 * Registers the single handler notified whenever a `backend: 'pera'` request
 * raises `PeraServiceUnavailableError` (a Pera request made on BetaNet/custom).
 * Returns a cleanup that unregisters it. Used by `usePeraServiceUnavailableToast`
 * to surface the "not available on this network" toast in one central place.
 */
export const setOnPeraBackendUnavailable = (
    handler: PeraBackendUnavailableHandler,
): (() => void) => {
    peraBackendUnavailableHandler = handler
    return () => {
        if (peraBackendUnavailableHandler === handler) {
            peraBackendUnavailableHandler = undefined
        }
    }
}

/**
 * A query or mutation that handles some of its failures itself says so in
 * `meta.isExpectedFailure`: `true` for every failure, or a check that picks out
 * its known refusals so anything else it hits still reports. A check that
 * throws counts as no, so a broken check can't hide a failure.
 */
const isExpectedFailure = (
    meta: Optional<Record<string, unknown>>,
    error: unknown,
): boolean => {
    const expected = meta?.isExpectedFailure
    if (expected === true) return true
    if (typeof expected !== 'function') return false
    try {
        return expected(error) === true
    } catch {
        return false
    }
}

/**
 * React Query names a query by its whole key in its own errors, and a key can
 * hold typed text or a user id. Only the module name is kept.
 */
const withoutQueryKey = (error: Error, query: Query<unknown, unknown>): Error =>
    typeof error.message === 'string' && error.message.includes(query.queryHash)
        ? new Error(
              error.message
                  .split(query.queryHash)
                  .join(JSON.stringify(query.queryKey.slice(0, 1))),
          )
        : error

const cache = new QueryCache({
    onError: (error, query) => {
        // A failure the query handles itself must not fire a crash report and
        // a dev RedBox.
        if (isExpectedFailure(query.meta, error)) {
            return
        }
        // Transient connectivity errors are already logged at warn level by
        // the ky `beforeError` hook (see packages/shared/src/api/query-client).
        // Re-logging them at error level here would double-fire the dev RedBox
        // on every flaky network blip without adding signal.
        if (isTransientNetworkError(error)) {
            return
        }
        // A Pera service that is simply not deployed on the active network
        // (betanet, custom) is an expected condition, not a crash: every
        // ungated Pera query — useCurrenciesQuery mounts on any screen with a
        // fiat value — would otherwise fire a crash-report non-fatal and a
        // dev RedBox on every render. Kept separate from
        // isTransientNetworkError, which means "retrying may succeed" and
        // must keep meaning exactly that.
        if (isPeraServiceUnavailableError(error)) {
            peraBackendUnavailableHandler?.(error)
            return
        }
        logger.error('Query failed', {
            errorSummary: describeError(error),
            error: withoutQueryKey(error, query),
        })
    },
})

const mutationCache = new MutationCache({
    onError: (error, _variables, _context, mutation) => {
        // Same expected-, transient- and not-deployed-skip rationale as the
        // query cache above.
        if (isExpectedFailure(mutation.meta, error)) {
            return
        }
        if (isTransientNetworkError(error)) {
            return
        }
        if (isPeraServiceUnavailableError(error)) {
            peraBackendUnavailableHandler?.(error)
            return
        }
        logger.error('Mutation failed', {
            errorSummary: describeError(error),
            error,
            mutationKey: mutation.options.mutationKey,
        })
    },
})

const queryClient = new QueryClient({
    queryCache: cache,
    mutationCache,
    defaultOptions: {
        queries: {
            gcTime: config.reactQueryDefaultGCTime,
            staleTime: config.reactQueryDefaultStaleTime,
            retry: 0, //ky handles retries
            // Focus is wired below solely to pause interval polls in the
            // background. Without this pin, wiring focus would also switch on
            // the library default refetchOnWindowFocus for every mounted stale
            // query, bursting requests on each foreground. Opt in per-query.
            refetchOnWindowFocus: false,
        },
        // OFF-004: mutation policy (networkMode 'always' → fail fast offline,
        // never pause/auto-resume; throwOnError false → surface as
        // `mutation.error`, not render-phase throw). `mutationDefaults` in
        // `@perawallet/wallet-core-shared` is the single source of truth so
        // package-level tests exercise the identical config. Failures are logged
        // centrally by `mutationCache.onError`; user-facing surfacing stays at
        // the call site.
        mutations: mutationDefaults,
    },
})

export { cache, mutationCache, queryClient }
