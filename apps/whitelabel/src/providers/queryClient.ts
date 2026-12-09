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

// Split out of QueryProvider.tsx so bootstrap can import the client without
// pulling in React or react-native.
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { config } from '@perawallet/wallet-core-config'
import {
    describeError,
    isPeraServiceUnavailableError,
    isTransientNetworkError,
    logger,
    mutationDefaults,
} from '@perawallet/wallet-core-shared'

const cache = new QueryCache({
    onError: (error, query) => {
        // A query that marks its failure as an expected outcome has already
        // handled it, so it must not fire a crash report and a dev RedBox.
        if (query.meta?.isExpectedFailure) {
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
            return
        }
        logger.error('Query failed', {
            errorSummary: describeError(error),
            error,
        })
    },
})

const mutationCache = new MutationCache({
    onError: (error, _variables, _context, mutation) => {
        // Same transient- and not-deployed-skip rationale as the query cache
        // above.
        if (isTransientNetworkError(error)) {
            return
        }
        if (isPeraServiceUnavailableError(error)) {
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
        // Mutation policy (networkMode 'always' → fail fast offline,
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
