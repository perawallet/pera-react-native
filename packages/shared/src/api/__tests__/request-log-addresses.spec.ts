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

import { createServer, type Server } from 'node:http'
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
import { queryClient } from '../query-client'
import { describeError, logger, type ErrorReportPayload } from '../../utils'

const urls = vi.hoisted(() => ({ backend: '' }))

vi.mock('@perawallet/wallet-core-config', () => ({
    config: {
        debugEnabled: true,
        backendAPIKey: 'test-api-key',
        webIntegrityBearerEnabled: false,
        get backupBaseUrl() {
            return urls.backend
        },
    },
    getPeraDeploymentConfig: () => ({ backendUrl: urls.backend }),
    peraDeploymentOf: () => 'live',
    hasPeraService: () => true,
    isPeraBackendSwitchedOff: () => false,
    isPeraScopeRefused: () => false,
    markPeraScopeRefused: () => undefined,
}))

const ADDRESSES = [
    ['Algorand', 'HTJGYF56HKP5YLV6MLBOWROMYPZUONKBFLY2P2LNS3AHG5FFLHUKY7DCDY'],
    ['EVM', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'],
    ['Solana', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'],
    ['Bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
] as const

// `null` closes the socket without answering.
const STATUSES = [404, 400, 500, null] as const

const CASES = ADDRESSES.flatMap(([chain, address]) =>
    STATUSES.map(status => ({ chain, address, status })),
)

describe('the logs of a failed request', () => {
    const consoleOutput: unknown[] = []
    const reports: ErrorReportPayload[] = []
    let reply: { status: (typeof STATUSES)[number]; body: unknown }
    let server: Server

    // Real sockets, so the errors and their messages are the platform's own.
    beforeAll(async () => {
        server = createServer((request, response) => {
            if (reply.status === null) {
                request.socket.destroy()
                return
            }
            response.writeHead(reply.status, {
                'Content-Type': 'application/json',
            })
            response.end(JSON.stringify(reply.body))
        })
        await new Promise<void>(resolve =>
            server.listen(0, '127.0.0.1', resolve),
        )
        urls.backend = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    })

    afterAll(async () => {
        await new Promise(resolve => server.close(resolve))
    })

    beforeEach(() => {
        consoleOutput.length = 0
        reports.length = 0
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
        logger.setErrorReporter(report => reports.push(report))
    })

    afterEach(() => {
        logger.setErrorReporter(null)
        vi.restoreAllMocks()
    })

    it.each(CASES)(
        'keeps the address out of everything a failed request logs ($chain, $status)',
        async ({ address, status }) => {
            reply = {
                status,
                body: {
                    detail: `account ${address} rejected`,
                    accounts: { [address]: 'invalid' },
                },
            }

            const error = await queryClient({
                backend: 'pera',
                deployment: 'live',
                url: `/v1/accounts/${address}/assets/`,
                method: 'GET',
            }).catch((thrown: unknown) => thrown)
            // As the app's query cache logs it.
            logger.error('Query failed', {
                errorSummary: describeError(error),
                error,
            })

            const written = inspect(
                [
                    consoleOutput,
                    reports.map(({ error: reported, withoutContext }) => [
                        (reported as Error).message,
                        (reported as Error).stack,
                        withoutContext?.message,
                        withoutContext?.stack,
                    ]),
                ],
                { depth: 12, maxStringLength: null, maxArrayLength: null },
            )
            expect(reports.length).toBeGreaterThan(0)
            expect(written).not.toContain(address)
            expect(written).toContain('/v1/accounts/<address>/assets/')
            if (status !== null) expect(written).toContain(String(status))
        },
    )
})
