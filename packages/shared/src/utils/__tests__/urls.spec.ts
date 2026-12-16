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
import {
    stripUrlScheme,
    buildPrismUrl,
    originOf,
    isSameOrigin,
    isUrlFromApprovedSource,
    type ApprovedUrlSource,
} from '../urls'

describe('utils/urls - stripUrlScheme', () => {
    test('strips https:// prefix', () => {
        expect(stripUrlScheme('https://example.com')).toBe('example.com')
    })

    test('strips http:// prefix', () => {
        expect(stripUrlScheme('http://example.com')).toBe('example.com')
    })

    test('strips wss:// prefix', () => {
        expect(stripUrlScheme('wss://example.com')).toBe('example.com')
    })

    test('preserves path after domain', () => {
        expect(stripUrlScheme('https://example.com/path/to/page')).toBe(
            'example.com/path/to/page',
        )
    })

    test('strips protocol-relative // prefix', () => {
        expect(stripUrlScheme('//example.com')).toBe('example.com')
    })

    test('returns url unchanged when no // present', () => {
        expect(stripUrlScheme('example.com')).toBe('example.com')
    })

    test('returns undefined when given undefined', () => {
        expect(stripUrlScheme(undefined)).toBeUndefined()
    })

    test('returns empty string when given empty string', () => {
        expect(stripUrlScheme('')).toBe('')
    })
})

describe('utils/urls - buildPrismUrl', () => {
    test('appends width and default quality to URL without query params', () => {
        expect(buildPrismUrl('https://cdn.example.com/logo.png', 40)).toBe(
            'https://cdn.example.com/logo.png?width=40&quality=70',
        )
    })

    test('appends with & when URL already has query params', () => {
        expect(buildPrismUrl('https://cdn.example.com/logo.png?v=2', 80)).toBe(
            'https://cdn.example.com/logo.png?v=2&width=80&quality=70',
        )
    })

    test('uses custom quality when provided', () => {
        expect(buildPrismUrl('https://cdn.example.com/logo.png', 100, 90)).toBe(
            'https://cdn.example.com/logo.png?width=100&quality=90',
        )
    })

    test('rounds fractional width values', () => {
        expect(buildPrismUrl('https://cdn.example.com/logo.png', 40.7)).toBe(
            'https://cdn.example.com/logo.png?width=41&quality=70',
        )
    })

    test('returns undefined for null input', () => {
        expect(buildPrismUrl(null, 40)).toBeUndefined()
    })

    test('returns undefined for undefined input', () => {
        expect(buildPrismUrl(undefined, 40)).toBeUndefined()
    })

    test('returns undefined for empty string', () => {
        expect(buildPrismUrl('', 40)).toBeUndefined()
    })
})

describe('utils/urls - originOf', () => {
    test('reduces a url with a path and query to its origin', () => {
        expect(originOf('https://tinyman.org/swap?from=ALGO')).toBe(
            'https://tinyman.org',
        )
    })

    test('returns undefined for an unparseable url', () => {
        expect(originOf('tinyman.org')).toBeUndefined()
    })

    test('returns undefined for an opaque origin', () => {
        expect(originOf('chrome-extension://abcdef/popup.html')).toBeUndefined()
    })
})

describe('utils/urls - isSameOrigin', () => {
    test('matches urls that differ only by path', () => {
        expect(
            isSameOrigin('https://tinyman.org', 'https://tinyman.org/swap'),
        ).toBe(true)
    })

    test('treats a different port or scheme as distinct', () => {
        expect(
            isSameOrigin('https://tinyman.org', 'https://tinyman.org:8443'),
        ).toBe(false)
        expect(isSameOrigin('https://tinyman.org', 'http://tinyman.org')).toBe(
            false,
        )
    })

    test('never matches when either side is missing or opaque', () => {
        expect(isSameOrigin(undefined, 'https://tinyman.org')).toBe(false)
        expect(
            isSameOrigin('chrome-extension://a/x', 'chrome-extension://b/y'),
        ).toBe(false)
    })
})

describe('utils/urls - isUrlFromApprovedSource', () => {
    const sources: readonly ApprovedUrlSource[] = [
        { host: 'perawallet.app', includeSubdomains: true },
        { host: 'cdn.example.net' },
        { host: 'res.cloudinary.com', pathPrefix: '/alchemyapi/' },
    ]

    test.each([
        'https://perawallet.app/a.png',
        'https://mainnet.api.perawallet.app/v1/ipfs-thumbnails/x',
        'https://cdn.example.net/a.png',
        'https://res.cloudinary.com/alchemyapi/image/upload/x.png',
        'HTTPS://CDN.EXAMPLE.NET/a.png',
    ])('accepts %s', url => {
        expect(isUrlFromApprovedSource(url, sources)).toBe(true)
    })

    test.each([
        ['plain http', 'http://cdn.example.net/a.png'],
        ['a subdomain of an exact host', 'https://x.cdn.example.net/a.png'],
        ['a lookalike host', 'https://evil-perawallet.app/a.png'],
        ['an approved host as a label', 'https://perawallet.app.evil.com/a'],
        ['a trailing-dot host', 'https://cdn.example.net./a.png'],
        ['userinfo before another host', 'https://perawallet.app@evil.com/'],
        ['userinfo on an approved host', 'https://x@perawallet.app/a.png'],
        ['an explicit port', 'https://cdn.example.net:8443/a.png'],
        ['a path outside the prefix', 'https://res.cloudinary.com/other/x'],
        ['a lookalike prefix', 'https://res.cloudinary.com/alchemyapi-x/y'],
        ['a dot-segment escape', 'https://res.cloudinary.com/alchemyapi/../x'],
        ['an unparseable string', 'not a url'],
    ])('rejects %s', (_label, url) => {
        expect(isUrlFromApprovedSource(url, sources)).toBe(false)
    })

    test('rejects everything against an empty list', () => {
        expect(isUrlFromApprovedSource('https://perawallet.app/', [])).toBe(
            false,
        )
    })
})
