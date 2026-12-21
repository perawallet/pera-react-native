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

import { describe, expect, it } from 'vitest'
import { parseResponse } from '../http-helpers'

const accepted = (retryAfter?: string): Response =>
    new Response(JSON.stringify({ sessionUrl: null }), {
        status: 202,
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
    })

describe('parseResponse', () => {
    it('reads a Retry-After given in seconds', async () => {
        const response = await parseResponse(accepted('7'))

        expect(response.status).toBe(202)
        expect(response.retryAfterMs).toBe(7000)
    })

    it.each([undefined, 'soon'])(
        'leaves retryAfterMs out for a Retry-After of %s',
        async retryAfter => {
            const response = await parseResponse(accepted(retryAfter))

            expect(response).not.toHaveProperty('retryAfterMs')
        },
    )
})
