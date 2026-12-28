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

import { describe, test, expect } from 'vitest'
import { PeraNetworkError } from '../../errors/network'
import { describeError, getHttpStatus, toError, assertDefined } from '../errors'

describe('getHttpStatus', () => {
    test('returns the status from a ky-style error object', () => {
        const error = { response: { status: 404 } }
        expect(getHttpStatus(error)).toBe(404)
    })

    test('returns undefined for primitives or null', () => {
        expect(getHttpStatus(null)).toBeUndefined()
        expect(getHttpStatus('oops')).toBeUndefined()
        expect(getHttpStatus(42)).toBeUndefined()
    })

    test('returns undefined when the response lacks a numeric status', () => {
        expect(getHttpStatus({ response: {} })).toBeUndefined()
        expect(getHttpStatus({ response: { status: '200' } })).toBeUndefined()
    })

    // The query client throws PeraNetworkError, which carries the status flat
    // and has no `response` at all — so reading only `response.status` made
    // this helper blind to every error the app actually produces.
    test('returns the status from a PeraNetworkError, which carries it flat', () => {
        expect(
            getHttpStatus(new PeraNetworkError('client', { status: 404 })),
        ).toBe(404)
        expect(
            getHttpStatus(new PeraNetworkError('server', { status: 500 })),
        ).toBe(500)
    })

    test('returns undefined for a PeraNetworkError with no status', () => {
        expect(getHttpStatus(new PeraNetworkError('offline'))).toBeUndefined()
    })

    test('returns undefined when a flat status is not numeric', () => {
        expect(getHttpStatus({ status: '404' })).toBeUndefined()
    })
})

describe('toError', () => {
    test('returns the same Error when given one', () => {
        const original = new TypeError('boom')
        expect(toError(original)).toBe(original)
    })

    test('wraps non-Error values in a new Error with stringified message', () => {
        expect(toError('oops').message).toBe('oops')
        expect(toError(42).message).toBe('42')
        expect(toError({ a: 1 }).message).toBe('[object Object]')
    })
})

describe('assertDefined', () => {
    test('returns the value when defined', () => {
        expect(assertDefined('x', 'name')).toBe('x')
        expect(assertDefined(0, 'zero')).toBe(0)
        expect(assertDefined(false, 'bool')).toBe(false)
    })

    test('throws a descriptive error for null or undefined', () => {
        expect(() => assertDefined(null, 'thing')).toThrow(
            'expected thing to be defined',
        )
        expect(() => assertDefined(undefined, 'other')).toThrow(
            'expected other to be defined',
        )
    })
})

describe('describeError', () => {
    test('names an HTTP-shaped error by status and url, without its message', () => {
        const error = Object.assign(new Error('Request failed'), {
            name: 'HTTPError',
            response: { status: 502, url: 'https://api.example/card' },
        })
        expect(describeError(error)).toBe(
            'HTTPError 502 https://api.example/card',
        )
    })

    test('leaves the query out of the url', () => {
        expect(
            describeError({
                name: 'HTTPError',
                response: {
                    status: 401,
                    url: 'https://api.example/record?recordId=ob-1&q=rent',
                },
            }),
        ).toBe('HTTPError 401 https://api.example/record')
    })

    test('falls back to the request url when the response has none', () => {
        expect(
            describeError({
                name: 'TimeoutError',
                request: { url: 'https://api.example/slow' },
            }),
        ).toBe('TimeoutError https://api.example/slow')
    })

    test('never includes the message, which can carry addresses or user data', () => {
        const address = 'A'.repeat(58)
        expect(describeError(new Error(`account ${address} rejected`))).toBe(
            'Error',
        )
        expect(describeError(new TypeError('bad'))).toBe('TypeError')
    })

    test('masks address-shaped path segments in the url', () => {
        const address =
            'HTJGYF56HKP5YLV6MLBOWROMYPZUONKBFLY2P2LNS3AHG5FFLHUKY7DCDY'
        expect(
            describeError({
                name: 'HTTPError',
                response: {
                    status: 404,
                    url: `https://api.example/v1/accounts/${address}/assets`,
                },
            }),
        ).toBe('HTTPError 404 https://api.example/v1/accounts/<address>/assets')
    })

    const notFound = (url: string) =>
        describeError({ name: 'HTTPError', response: { status: 404, url } })

    test.each([
        '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
        '0xd8da6bf26964af9d7eed9e03e53415d37aa96045',
        '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV',
        '11111111111111111111111111111111',
        '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
        '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
        'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
        'BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ',
        'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
        'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx',
    ])('masks %s in a path segment', address => {
        expect(
            notFound(`https://api.example/v1/accounts/${address}/assets`),
        ).toBe('HTTPError 404 https://api.example/v1/accounts/<address>/assets')
    })

    test('masks every address in a percent-encoded list', () => {
        const query = new URLSearchParams({
            accounts:
                'eip155:1:0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045,algorand:x:HTJGYF56HKP5YLV6MLBOWROMYPZUONKBFLY2P2LNS3AHG5FFLHUKY7DCDY,solana:x:7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV,bip122:x:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
        })

        expect(notFound(`https://api.example/v1/history/${query}`)).toBe(
            'HTTPError 404 https://api.example/v1/history/accounts=eip155%3A1%3A<address>%2Calgorand%3Ax%3A<address>%2Csolana%3Ax%3A<address>%2Cbip122%3Ax%3A<address>',
        )
    })

    test('masks an evm address behind a double-encoded separator', () => {
        expect(
            notFound(
                'https://api.example/v1/next=eip155%253A0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
            ),
        ).toBe('HTTPError 404 https://api.example/v1/next=eip155%253A<address>')
    })

    test('leaves transaction hashes and ids readable', () => {
        const url = [
            'https://api.example/v1',
            '0x88df016429689c079f3b2f6ad39fa052532c56795b733da78a91ebe6a713944b',
            'NTRZR6HGMMZGYMJKUNVNLKLA427ACAVIPFNC6JHA5XNBQQHW7MWA',
            '6f1c2a9e-3b4d-4c8a-9f0e-1d2c3b4a5e6f',
        ].join('/')

        expect(notFound(url)).toBe(`HTTPError 404 ${url}`)
    })

    test('masks a base32 run longer than an address', () => {
        const address =
            'HTJGYF56HKP5YLV6MLBOWROMYPZUONKBFLY2P2LNS3AHG5FFLHUKY7DCDY'

        expect(notFound(`https://api.example/v1/${address}ABCD/assets`)).toBe(
            'HTTPError 404 https://api.example/v1/<address>/assets',
        )
    })

    test('degrades to a bare name for non-errors', () => {
        expect(describeError(undefined)).toBe('Error')
        expect(describeError({ name: 'Weird' })).toBe('Weird')
    })
})
