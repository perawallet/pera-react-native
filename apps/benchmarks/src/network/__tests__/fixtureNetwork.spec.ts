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

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import {
    directGet,
    queryParam,
    startFixtureNetwork,
    type FixtureNetwork,
} from '../fixtureNetwork'
import { urlsParsedDuring } from './urlsParsedDuring'

describe('queryParam', () => {
    it.each([
        ['asset_ids=1%2C2&include_deleted=true', 'asset_ids', '1,2'],
        ['include_deleted=true&asset_ids=7', 'asset_ids', '7'],
        ['xasset_ids=9&asset_ids=1', 'asset_ids', '1'],
        ['q=two+words', 'q', 'two words'],
        ['asset_ids=', 'asset_ids', ''],
        ['include_deleted=true', 'asset_ids', null],
        ['', 'asset_ids', null],
    ])('reads %j for %s as %j', (query, name, expected) => {
        expect(queryParam(query, name)).toBe(expected)
    })
})

describe('startFixtureNetwork', () => {
    const realFetch = globalThis.fetch
    let network: FixtureNetwork

    beforeEach(() => {
        network = startFixtureNetwork()
    })

    afterEach(() => {
        globalThis.fetch = realFetch
    })

    it('hands the app the handler response itself, never one rebuilt from its body stream', async () => {
        let served: Response | undefined
        network.use(
            http.get('*/v1/assets/', () => {
                served = HttpResponse.json({ results: [{ asset_id: '1' }] })
                return served
            }),
        )

        const response = await fetch('https://backend.test/v1/assets/')

        expect(response).toBe(served)
        expect(await response.json()).toEqual({ results: [{ asset_id: '1' }] })
        expect(network.requestCount()).toBe(1)
    })

    it('lets a later handler override an earlier one for the same request', async () => {
        network.use(http.get('*/flag', () => HttpResponse.json(false)))
        network.use(http.get('*/flag', () => HttpResponse.json(true)))

        const response = await fetch('https://backend.test/flag')

        expect(await response.json()).toBe(true)
    })

    it('answers the connectivity probe without counting it as app traffic', async () => {
        const response = await fetch(
            'https://clients3.google.com/generate_204',
            { method: 'HEAD' },
        )

        expect(response.status).toBe(204)
        expect(network.requestCount()).toBe(0)
        expect(network.unhandledRequests()).toEqual([])
    })

    it('refuses and records a request no handler answers, and reset clears it all', async () => {
        await expect(fetch('https://backend.test/missing')).rejects.toThrow(
            TypeError,
        )
        expect(network.unhandledRequests()).toEqual([
            'GET https://backend.test/missing',
        ])

        network.reset()

        expect(network.requestCount()).toBe(0)
        expect(network.unhandledRequests()).toEqual([])
    })

    it('answers a direct GET with its raw query, without parsing the URL', async () => {
        network.use(
            directGet('/api/v3/asset-prices', query => new Response(query)),
        )
        let body = ''

        const parsed = await urlsParsedDuring(async () => {
            const response = await fetch(
                'https://backend.test/api/v3/asset-prices?asset_ids=1%2C2',
            )
            body = await response.text()
        })

        expect(body).toBe('asset_ids=1%2C2')
        expect(parsed).toEqual([])
        expect(network.requestCount()).toBe(1)
    })

    // The control for every "without parsing the URL" assertion: were MSW to
    // stop parsing, or the helper to stop seeing it, they would pass for nothing.
    it('sees the URL parses a handler-answered GET costs', async () => {
        network.use(http.get('*/flag', () => HttpResponse.text('handler')))

        const parsed = await urlsParsedDuring(async () => {
            await fetch('https://backend.test/flag?x=1')
        })

        expect(parsed).toContain('https://backend.test/flag?x=1')
    })

    it.each([
        ['a Request', () => new Request('https://backend.test/flag?x=1')],
        ['a URL object', () => new URL('https://backend.test/flag?x=1')],
    ])('answers a direct GET handed over as %s', async (_, input) => {
        network.use(directGet('/flag', query => new Response(query)))

        const response = await fetch(input())

        expect(await response.text()).toBe('x=1')
    })

    it('leaves a POST handed over as a Request to the handlers', async () => {
        network.use(directGet('/flag', () => new Response('direct')))
        network.use(http.post('*/flag', () => HttpResponse.text('post')))

        const response = await fetch(
            new Request('https://backend.test/flag', { method: 'POST' }),
        )

        expect(await response.text()).toBe('post')
    })

    it('refuses a GET handler for a route a direct GET already answers', () => {
        network.use(directGet('/flag', () => new Response('direct')))

        expect(() =>
            network.use(http.get('*/flag', () => HttpResponse.text('handler'))),
        ).toThrow('GET */flag')
    })

    it('refuses a GET handler given together with the direct GET for its route', () => {
        expect(() =>
            network.use(
                directGet('/flag', () => new Response('direct')),
                http.get('*/flag', () => HttpResponse.text('handler')),
            ),
        ).toThrow('GET */flag')
    })

    it.each([
        ['without the trailing slash', '*/v1/assets'],
        ['in another case', '*/V1/Assets/'],
    ])('refuses a GET handler that spells the route %s', (_, path) => {
        network.use(directGet('/v1/assets/', () => new Response('direct')))

        expect(() =>
            network.use(http.get(path, () => HttpResponse.text('handler'))),
        ).toThrow(`GET ${path}`)
    })

    it('accepts a GET handler for the slash-ended path a direct GET does not answer', async () => {
        network.use(directGet('/flag', () => new Response('direct')))
        network.use(http.get('*/flag/', () => HttpResponse.text('handler')))

        const response = await fetch('https://backend.test/flag/')

        expect(await response.text()).toBe('handler')
    })

    it('registers nothing from a call it refuses', async () => {
        network.use(directGet('/flag', () => new Response('direct')))

        expect(() =>
            network.use(
                directGet('/other', () => new Response('other')),
                http.get('*/flag', () => HttpResponse.text('handler')),
            ),
        ).toThrow()

        await expect(fetch('https://backend.test/other')).rejects.toThrow(
            TypeError,
        )
    })

    it('lets a direct GET take over a route a handler answered until then', async () => {
        network.use(http.get('*/flag', () => HttpResponse.text('handler')))
        network.use(directGet('/flag', () => new Response('direct')))

        const response = await fetch('https://backend.test/flag')

        expect(await response.text()).toBe('direct')
    })

    it('tries a direct GET before a handler whose pattern it cannot compare', async () => {
        network.use(directGet('/flag', () => new Response('direct')))
        network.use(http.get(/\/flag$/, () => HttpResponse.text('handler')))

        const response = await fetch('https://backend.test/flag')

        expect(await response.text()).toBe('direct')
    })

    it('lets a later direct GET override an earlier one for the same path', async () => {
        network.use(directGet('/flag', () => new Response('first')))
        network.use(directGet('/flag', () => new Response('second')))

        const response = await fetch('https://backend.test/flag')

        expect(await response.text()).toBe('second')
    })

    it('matches a direct GET on the end of the path, under any prefix', async () => {
        network.use(directGet('/v1/assets/', () => new Response('assets')))

        const prefixed = await fetch('https://backend.test/api/v1/assets/?a=1')

        expect(await prefixed.text()).toBe('assets')
        await expect(
            fetch('https://backend.test/v1/assets/7/'),
        ).rejects.toThrow(TypeError)
    })

    it.each(['https://backend.test', 'https://backend.test?next=/v1/assets/'])(
        'reads %s as the root path',
        async url => {
            network.use(directGet('/', () => new Response('root')))
            network.use(directGet('/v1/assets/', () => new Response('assets')))

            const response = await fetch(url)

            expect(await response.text()).toBe('root')
        },
    )

    it('answers a direct GET whatever the case of the method', async () => {
        network.use(directGet('/flag', () => new Response('direct')))

        const response = await fetch('https://backend.test/flag', {
            method: 'get',
        })

        expect(await response.text()).toBe('direct')
    })

    it('leaves a request of another method to the handlers', async () => {
        network.use(directGet('/v1/assets/', () => new Response('direct')))
        network.use(http.post('*/v1/assets/', () => HttpResponse.text('post')))

        const response = await fetch('https://backend.test/v1/assets/', {
            method: 'POST',
        })

        expect(await response.text()).toBe('post')
    })

    it('drops direct GETs on reset', async () => {
        network.use(directGet('/flag', () => new Response('direct')))

        network.reset()

        await expect(fetch('https://backend.test/flag')).rejects.toThrow(
            TypeError,
        )
    })
})
