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
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { fixtureNodeErrorsAdapter } from '@perawallet/wallet-core-chain-fixture/node-errors'
import { requestFixtureNode } from '@perawallet/wallet-core-chain-fixture/node-client'
import { describeNodeError, nodeErrorAdapters } from '../node-errors'

describe('node errors of a chain of another family', () => {
    beforeAll(() =>
        vi.stubGlobal('fetch', async () =>
            Response.json({ code: 'below-min-fee' }, { status: 400 }),
        ),
    )
    afterAll(() => vi.unstubAllGlobals())
    beforeEach(() => {
        nodeErrorAdapters.reset()
        nodeErrorAdapters.register(fixtureNodeErrorsAdapter)
    })

    it("words an error the chain's node raised", async () => {
        const error = await requestFixtureNode('/transactions', {
            body: {},
        }).catch((failure: unknown) => failure)

        expect(describeNodeError(error)).toMatchObject({
            params: { code: 'below-min-fee' },
        })
    })

    it("leaves an error that isn't the chain's own to the caller", () => {
        expect(describeNodeError(new Error('boom'))).toBeUndefined()
    })
})
