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

// One boot of the current app. Everything here replaces a native leaf or a UI
// library; the code that persists (stores, keystore, database, platform
// services) is never mocked, which is the point of the replay.

import { afterAll, beforeAll, vi } from 'vitest'
import { readBootRequest } from './bootContract'
import { isPera6Set, legacyMigrationModule } from './standIns/legacyMigration'
import '../test-utils/mocks/dom-style'
import '../test-utils/mocks/react-native'
import '../test-utils/mocks/expo'
import '../test-utils/mocks/firebase'
import '../test-utils/mocks/navigation'
import '../test-utils/mocks/animation-gesture'
import '../test-utils/mocks/third-party-ui'
import '../test-utils/mocks/rneui'
import '../test-utils/mocks/pw-icon'
import { createReactNativeApiMocks } from '../test-utils/mocks/react-native-apis'
import { server } from '../test-utils/msw-server'

// The rest of what the tag's `native-modules.ts` mocks.
vi.mock('react-native-vision-camera', () => ({
    Camera: vi.fn(),
    useCameraDevice: vi.fn(() => ({ id: 'device-id' })),
    useCameraPermission: vi.fn(() => ({
        hasPermission: true,
        requestPermission: vi.fn().mockResolvedValue(true),
    })),
}))
vi.mock('react-native-vision-camera-barcode-scanner', () => ({
    useBarcodeScannerOutput: vi.fn(() => ({})),
}))
vi.mock('react-native-quick-base64', () => ({
    toByteArray: vi.fn(),
    fromByteArray: vi.fn(),
    trim: vi.fn(),
}))
vi.mock('react-native-nitro-modules', () => ({
    NitroModules: { get: vi.fn() },
}))
vi.mock('@react-native-community/netinfo', () => ({
    default: {
        configure: vi.fn(),
        addEventListener: vi.fn(() => () => {}),
        fetch: vi.fn(async () => ({
            isConnected: true,
            isInternetReachable: true,
        })),
    },
}))
vi.mock('@react-native-clipboard/clipboard', () => ({
    default: { setString: vi.fn(), getString: vi.fn(), hasString: vi.fn() },
}))
vi.mock('react-native-rate-app', () => ({
    default: {
        requestReview: vi.fn().mockResolvedValue(true),
        openStoreForReview: vi.fn().mockResolvedValue(true),
        getAndroidMarketUrl: vi.fn(() => ''),
    },
    AndroidMarket: {},
}))
vi.mock('react-native-share', () => ({
    default: { open: vi.fn(), shareSingle: vi.fn() },
    Social: {},
}))

// Without the native binding the keystore leaves the Falcon shim out, as it
// does on a build without the module.
vi.mock('@joe-p/react-native-falcon', () => {
    throw new Error('Falcon is not available in an upgrade replay')
})

// No native modules, save the Pera 6 one for a set upgraded from it. `doMock`
// registers after the imports above, which replace `expo` with a stub that lacks
// this export.
vi.doMock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
        name === 'LegacyMigration' && isPera6Set()
            ? legacyMigrationModule()
            : null,
    // Only passkey autofill asks for one. The service in front of it no-ops what
    // the module doesn't define, so an empty module keeps the real service.
    requireNativeModule: () => ({ addListener: () => ({ remove: () => {} }) }),
    reloadAppAsync: async () => {},
}))

void readBootRequest

// The flow tests' react-native: react-native-web, with the native-only APIs
// stubbed. Registered after the imports above so it replaces their stub.
vi.doMock('react-native', async () => {
    const reactNativeWeb =
        await vi.importActual<typeof import('react-native')>('react-native')
    return { ...reactNativeWeb, ...createReactNativeApiMocks() }
})

export class ReplayNetworkError extends Error {
    constructor(url: string) {
        super(`unmocked request during an upgrade replay: ${url}`)
        this.name = 'ReplayNetworkError'
    }
}

// Signing is judged by a real node; every other request must be mocked.
const LOCALNET_HOSTS = new Set(['localhost:4001', 'localhost:8980'])

export const unhandledRequests: string[] = []
const inFlight = new Set<string>()

/** How many requests MSW has started and not yet answered. */
export const requestsInFlight = (): number => inFlight.size

server.events.on('request:start', ({ requestId }) => inFlight.add(requestId))
for (const event of [
    'request:end',
    'response:mocked',
    'response:bypass',
    'request:unhandled',
    'unhandledException',
] as const) {
    server.events.on(event, ({ requestId }: { requestId: string }) => {
        inFlight.delete(requestId)
    })
}

beforeAll(() =>
    server.listen({
        onUnhandledRequest(request: Request) {
            if (LOCALNET_HOSTS.has(new URL(request.url).host)) return
            const url = `${request.method} ${request.url}`
            unhandledRequests.push(url)
            throw new ReplayNetworkError(url)
        },
    }),
)
afterAll(() => server.close())

vi.useFakeTimers({ toFake: ['Date'], now: readBootRequest().clockEpochMs })
