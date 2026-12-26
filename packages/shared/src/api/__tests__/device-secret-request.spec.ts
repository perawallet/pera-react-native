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

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { inspect } from 'node:util'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { setDeviceSecretProvider } from '../device-secret-provider'
import { queryClient, updateBackendHeaders } from '../query-client'
import { PeraNetworkError } from '../../errors/network'
import { logger } from '../../utils'

const SECRETS = { live: 'a1'.repeat(32), developer: 'b2'.repeat(32) }

const urls = vi.hoisted(() => ({ live: '', developer: '', backup: '' }))

vi.mock('@perawallet/wallet-core-config', () => ({
    config: {
        debugEnabled: true,
        backendAPIKey: 'test-api-key',
        webIntegrityBearerEnabled: false,
        get backupBaseUrl() {
            return urls.backup
        },
    },
    getPeraDeploymentConfig: (deployment: 'live' | 'developer') => ({
        backendUrl: urls[deployment],
    }),
    peraDeploymentOf: (scope: { networkId: string }) =>
        scope.networkId === 'mainnet' ? 'live' : 'developer',
    hasPeraService: () => true,
    isPeraBackendSwitchedOff: () => false,
    isPeraScopeRefused: () => false,
    markPeraScopeRefused: () => undefined,
}))

type Received = { host: string; path: string; headers: IncomingHttpHeaders }
type Reply = { status: number; body?: unknown; location?: string }

const received: Received[] = []
const replies: Reply[] = []
const servers: Server[] = []

// Real sockets, so retries and redirects are the platform's own.
const listen = async (host: string): Promise<string> => {
    const server = createServer((request, response) => {
        received.push({
            host,
            path: request.url ?? '',
            headers: request.headers,
        })
        const { status, body, location } = replies.shift() ?? { status: 200 }
        response.writeHead(status, {
            'Content-Type': 'application/json',
            ...(location === undefined ? {} : { Location: location }),
        })
        response.end(JSON.stringify(body ?? {}))
    })
    servers.push(server)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
}

const sentSecrets = () =>
    received.map(({ headers }) => headers['x-device-secret'])

const flagged = {
    backend: 'pera',
    deployment: 'live',
    url: '/v1/private/',
    method: 'GET',
    deviceSecret: 'required',
} as const

describe('the device secret header', () => {
    const consoleOutput: unknown[] = []

    beforeAll(async () => {
        urls.live = await listen('live')
        urls.developer = await listen('developer')
        urls.backup = await listen('backup')
    })

    afterAll(async () => {
        await Promise.all(
            servers.map(
                server => new Promise(resolve => server.close(resolve)),
            ),
        )
    })

    beforeEach(() => {
        received.length = 0
        replies.length = 0
        consoleOutput.length = 0
        for (const method of [
            'debug',
            'info',
            'warn',
            'error',
            'log',
        ] as const) {
            vi.spyOn(console, method).mockImplementation((...args) => {
                consoleOutput.push(args)
            })
        }
        setDeviceSecretProvider(async deployment => SECRETS[deployment])
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it.each(['live', 'developer'] as const)(
        'carries the secret of the %s deployment a request names',
        async deployment => {
            await queryClient({ ...flagged, deployment })

            expect(received).toHaveLength(1)
            expect(received[0].host).toBe(deployment)
            expect(sentSecrets()).toEqual([SECRETS[deployment]])
        },
    )

    it.each([
        ['mainnet', 'live'],
        ['testnet', 'developer'],
    ] as const)(
        'carries the secret of the deployment serving a %s scope',
        async (networkId, deployment) => {
            await queryClient({
                backend: 'pera',
                scope: { chainId: 'algorand', networkId },
                url: '/v1/private/',
                method: 'GET',
                deviceSecret: 'required',
            })

            expect(received[0].host).toBe(deployment)
            expect(sentSecrets()).toEqual([SECRETS[deployment]])
        },
    )

    it('sends none on an unflagged, a Discover news or a backup request, even after a flagged one', async () => {
        await queryClient(flagged)
        updateBackendHeaders(new Map([['X-App', 'pera']]))
        received.length = 0

        await queryClient({ ...flagged, deviceSecret: undefined })
        await queryClient({
            backend: 'pera',
            deployment: 'live',
            url: '/v1/discover/news/',
            method: 'GET',
        })
        await queryClient({ backend: 'backup', url: '/v1/b/', method: 'GET' })

        expect(received.map(({ host }) => host)).toEqual([
            'live',
            'live',
            'backup',
        ])
        expect(sentSecrets()).toEqual([undefined, undefined, undefined])
    })

    it('sends none when the deployment has no secret', async () => {
        setDeviceSecretProvider(async () => null)

        await queryClient(flagged)

        expect(sentSecrets()).toEqual([undefined])
    })

    it("fails a 'required' request with the provider's error before sending anything", async () => {
        const unreadable = new Error('keystore locked')
        setDeviceSecretProvider(() => Promise.reject(unreadable))

        await expect(queryClient(flagged)).rejects.toBe(unreadable)

        expect(received).toEqual([])
    })

    it("sends an 'ifReadable' request with the secret, or without it when it cannot be read", async () => {
        const request = { ...flagged, deviceSecret: 'ifReadable' } as const
        await queryClient(request)
        setDeviceSecretProvider(() =>
            Promise.reject(new Error('keystore locked')),
        )
        await queryClient(request)

        expect(sentSecrets()).toEqual([SECRETS.live, undefined])
    })

    it("keeps the caller's own headers beside it", async () => {
        await queryClient({ ...flagged, headers: { 'X-Integrity': 'token' } })

        expect(received[0].headers).toMatchObject({
            'x-integrity': 'token',
            'x-device-secret': SECRETS.live,
            'x-api-key': 'test-api-key',
        })
    })

    it('keeps a request that carries it, and only that one, out of the HTTP cache', async () => {
        await queryClient(flagged)
        await queryClient({ ...flagged, deviceSecret: undefined })

        expect(received.map(({ headers }) => headers['cache-control'])).toEqual(
            ['no-store', undefined],
        )
    })

    it('carries a secret the caller read before, without asking the provider', async () => {
        const provider = vi.fn(async () => SECRETS.developer)
        setDeviceSecretProvider(provider)

        await queryClient({ ...flagged, deviceSecret: { text: SECRETS.live } })

        expect(received[0].headers).toMatchObject({
            'x-device-secret': SECRETS.live,
            'cache-control': 'no-store',
        })
        expect(provider).not.toHaveBeenCalled()
    })

    it('carries it again on a retry', async () => {
        replies.push({ status: 503 })

        await queryClient(flagged)

        expect(sentSecrets()).toEqual([SECRETS.live, SECRETS.live])
    })

    it('never follows a redirect with it', async () => {
        const redirect = { status: 302, location: `${urls.developer}elsewhere` }
        replies.push(redirect, redirect)

        await expect(queryClient(flagged)).rejects.toBeInstanceOf(
            PeraNetworkError,
        )

        expect(received.map(({ host }) => host)).not.toContain('developer')
    })

    it('still follows a redirect on a request that carries none', async () => {
        replies.push({ status: 302, location: `${urls.developer}elsewhere` })

        await queryClient({ ...flagged, deviceSecret: undefined })

        expect(received.map(({ host }) => host)).toEqual(['live', 'developer'])
    })

    it('is gone from the error by the time the error reporter gets it', async () => {
        const reply = { status: 500, body: { error: 'Server error' } }
        replies.push(reply, reply)
        const seen: { request: boolean; options: boolean }[] = []
        logger.setErrorReporter(({ withoutContext }) => {
            const { request, options } = withoutContext as Error & {
                request: Request
                options: { headers: Headers }
            }
            seen.push({
                request: request.headers.has('X-Device-Secret'),
                options: options.headers.has('X-Device-Secret'),
            })
        })

        await queryClient(flagged).catch(() => undefined)
        logger.setErrorReporter(null)

        expect(sentSecrets()).toEqual([SECRETS.live, SECRETS.live])
        expect(seen).toEqual([{ request: false, options: false }])
    })

    const deletion = {
        ...flagged,
        method: 'DELETE',
        data: { id: 'DEV-1' },
        deviceSecret: { text: SECRETS.live },
    } as const

    it('carries it again when a deletion is retried, but never retries a 422', async () => {
        replies.push({ status: 503 })
        await queryClient(deletion)
        expect(sentSecrets()).toEqual([SECRETS.live, SECRETS.live])

        received.length = 0
        replies.push({ status: 422, body: { code: 'device_secret_mismatch' } })
        await expect(queryClient(deletion)).rejects.toMatchObject({
            status: 422,
        })
        expect(sentSecrets()).toEqual([SECRETS.live])
    })

    it.each([
        [
            'a refused request',
            flagged,
            { status: 403, body: { error: 'Forbidden' } },
        ],
        [
            'a request that got no usable response',
            flagged,
            { status: 302, location: '/elsewhere' },
        ],
        [
            'a refused deletion',
            deletion,
            { status: 422, body: { code: 'device_secret_mismatch' } },
        ],
        [
            'a deletion that got no usable response',
            deletion,
            { status: 302, location: '/elsewhere' },
        ],
    ])(
        'leaves it out of the error and the logs of %s',
        async (_, request, reply) => {
            replies.push(reply, reply)

            const error = await queryClient(request).catch(
                (thrown: unknown) => thrown,
            )

            expect(sentSecrets()[0]).toBe(SECRETS.live)
            expect(error).toBeInstanceOf(PeraNetworkError)
            const { request: sent } = (error as PeraNetworkError)
                .originalError as Error & { request: Request }
            expect(sent.headers.has('X-Device-Secret')).toBe(false)
            expect(inspect(error, { depth: 12 })).not.toContain(SECRETS.live)
            expect(consoleOutput.length).toBeGreaterThan(0)
            expect(inspect(consoleOutput, { depth: 12 })).not.toContain(
                SECRETS.live,
            )
        },
    )
})
