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

import { getResponse, type RequestHandler } from 'msw'
import type { Nullable } from '@perawallet/wallet-core-shared'

export type DirectGet = {
    /** An exact, case-sensitive suffix of the URL's path. */
    path: string
    /** Gets the raw query, without its `?`. */
    respond: (query: string) => Response
}

/**
 * A GET answered without parsing its URL, for a request whose query carries an
 * id list: MSW parses the whole URL again for every handler it tries, on the
 * app's JavaScript `URL`, which then costs more than the code being timed.
 */
export const directGet = (
    path: string,
    respond: DirectGet['respond'],
): DirectGet => ({ path, respond })

export type FixtureHandler = RequestHandler | DirectGet

const isDirectGet = (handler: FixtureHandler): handler is DirectGet =>
    'respond' in handler

// Read structurally, not with `instanceof`: a handler built by a package's
// factory can come from another copy of msw than the one this file imports.
const pathOfGetHandler = (handler: RequestHandler): Nullable<string> => {
    const { info } = handler
    return 'method' in info &&
        'path' in info &&
        info.method === 'GET' &&
        typeof info.path === 'string'
        ? info.path
        : null
}

// MSW ignores case and lets a URL end in one more slash than the pattern, so a
// handler spelled either way would still have answered the direct GET's path.
const competesWith = (handlerPath: string, direct: DirectGet): boolean => {
    const pattern = handlerPath.toLowerCase()
    const suffix = direct.path.toLowerCase()
    return pattern.endsWith(suffix) || `${pattern}/`.endsWith(suffix)
}

/**
 * The decoded value of a `name=value` pair in a raw query, or null when there
 * is none. The name is matched as written.
 */
export const queryParam = (query: string, name: string): Nullable<string> => {
    const prefix = `${name}=`
    const pair = query.split('&').find(each => each.startsWith(prefix))
    return pair === undefined
        ? null
        : decodeURIComponent(pair.slice(prefix.length).replace(/\+/g, ' '))
}

// String operations, never `new URL`: that parse is what a direct GET avoids.
const splitUrl = (url: string): { pathname: string; query: string } => {
    const scheme = url.indexOf('://')
    const pathStart = url.indexOf('/', scheme < 0 ? 0 : scheme + 3)
    const queryStart = url.indexOf('?')
    const pathEnd = queryStart < 0 ? url.length : queryStart
    return {
        pathname:
            pathStart < 0 || pathStart > pathEnd
                ? '/'
                : url.slice(pathStart, pathEnd),
        query: url.slice(pathEnd + 1),
    }
}

export type FixtureNetwork = {
    /**
     * Fixtures served until `reset()`; later ones take precedence, and a direct
     * GET is tried before any handler. Throws for a GET handler whose path ends
     * in a direct GET's, in any case, with or without the direct path's last
     * slash.
     */
    use: (...handlers: FixtureHandler[]) => void
    /** Drops every handler `use` added and zeroes the counters. */
    reset: () => void
    /** Requests seen since the last `reset()`, answered or not. */
    requestCount: () => number
    /** `METHOD url` of every request no handler answered since the last `reset()`. */
    unhandledRequests: () => string[]
}

// NetInfo polls this on its own schedule (the bench never applies the app's
// configured URL). Refusing it would read as offline, and counting it would let
// a tick that did nothing pass the request-count check.
const REACHABILITY_PROBE_PATH = '/generate_204'

/**
 * Every request the scenarios make is answered here. An unanswered one is
 * recorded and refused, so a scenario can never reach a real backend.
 *
 * Replaces `fetch` rather than using `msw/native`'s interceptors: they rebuild
 * the mocked response from `response.body`, which RN's whatwg-fetch `Response`
 * does not have, so every fixture reached the app with an empty body. The
 * handler's own `Response` is returned untouched. The app's ky clients read
 * `globalThis.fetch` per request, so replacing it after import still applies.
 */
export const startFixtureNetwork = (): FixtureNetwork => {
    let handlers: RequestHandler[] = []
    let directGets: DirectGet[] = []
    let requests = 0
    let unhandled: string[] = []

    // oxlint-disable-next-line no-restricted-properties -- installs the fixture replayer in place of the network, as the comment above explains
    globalThis.fetch = async (input, init) => {
        const given =
            typeof input === 'object' && 'url' in input ? input : undefined
        const method = init?.method ?? given?.method ?? 'GET'
        const { pathname, query } = splitUrl(given?.url ?? String(input))
        if (pathname === REACHABILITY_PROBE_PATH) {
            return new Response(null, { status: 204 })
        }
        requests += 1
        if (method.toUpperCase() === 'GET') {
            const direct = directGets.find(each => pathname.endsWith(each.path))
            if (direct) return direct.respond(query)
        }
        const request = new Request(input, init)
        const response = await getResponse(handlers, request)
        if (!response) {
            const line = `${request.method} ${request.url}`
            unhandled.push(line)
            throw new TypeError(`No fixture answers ${line}`)
        }
        return response
    }

    return {
        use: (...added) => {
            const direct: DirectGet[] = []
            const mocked: RequestHandler[] = []
            for (const each of added) {
                if (isDirectGet(each)) direct.push(each)
                else mocked.push(each)
            }
            const nextDirectGets = [...direct, ...directGets]
            for (const handler of mocked) {
                const path = pathOfGetHandler(handler)
                const shadow =
                    path === null
                        ? undefined
                        : nextDirectGets.find(each => competesWith(path, each))
                if (shadow) {
                    throw new Error(
                        `GET ${path} competes with the direct GET for ${shadow.path}, which is tried first. Register a directGet in its place.`,
                    )
                }
            }
            directGets = nextDirectGets
            handlers = [...mocked, ...handlers]
        },
        reset: () => {
            handlers = []
            directGets = []
            requests = 0
            unhandled = []
        },
        requestCount: () => requests,
        unhandledRequests: () => [...unhandled],
    }
}
