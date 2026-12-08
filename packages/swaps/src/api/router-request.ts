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

import { buildIntegrityHeadersWhenReady } from '@perawallet/wallet-core-app-integrity'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    queryClient,
    type Maybe,
    type Nullable,
} from '@perawallet/wallet-core-shared'

export const SWAP_ROUTER_PATH = '/api/v4/swap/'

// The app maps each of these to a user outcome, so a refusal is a breadcrumb,
// not a defect. Codes it can't place (invalid_account, account_chain_mismatch,
// invalid_asset_id, invalid_cursor) stay reportable.
const ROUTER_REFUSAL_CODES: readonly string[] = [
    'amount_too_low',
    'amount_too_high',
    'invalid_amount',
    'pair_not_supported',
    'pair_restricted_in_country',
    'quote_not_found',
    'quote_already_used',
    'order_rejected',
    'insufficient_balance',
    'device_not_found',
    'account_not_on_device',
]

type RouterRequest = {
    scope: ChainScope
    method: 'GET' | 'POST' | 'PATCH'
    /** Relative to the router root, with a trailing slash. */
    path: string
    params?: Record<string, string | number>
    data?: unknown
    /** Refusals the caller handles itself; see `RequestConfiguration`. */
    isExpectedFailure?: (error: unknown) => boolean
}

// Every router route sits behind the app-integrity guard.
export const routerRequest = async ({
    scope,
    method,
    path,
    params,
    data,
    isExpectedFailure,
}: RouterRequest): Promise<unknown> => {
    const response = await queryClient<unknown>({
        backend: 'pera',
        scope,
        method,
        url: `${SWAP_ROUTER_PATH}${path}`,
        headers: await buildIntegrityHeadersWhenReady(),
        expectedErrorCodes: ROUTER_REFUSAL_CODES,
        ...(params ? { params } : {}),
        ...(data !== undefined ? { data } : {}),
        ...(isExpectedFailure ? { isExpectedFailure } : {}),
    })
    return response.data
}

/** Pages carry `next` as a full URL or a bare cursor; either way, the cursor. */
export const cursorOf = (next: Maybe<string>): Nullable<string> => {
    if (!next) return null
    try {
        return new URL(next).searchParams.get('cursor')
    } catch {
        return next
    }
}
