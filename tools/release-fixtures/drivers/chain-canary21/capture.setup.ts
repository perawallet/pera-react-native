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

// Runs inside the release tag. Everything here replaces a native leaf or a UI
// library; the code that persists (stores, keystore, database, platform
// services) is never mocked, which is the point of the capture.

import { afterAll, beforeAll, vi } from 'vitest'

// The tag's own mock modules register their `vi.mock`s on import. Skipped on
// purpose: `native-modules` (it mocks the storage and crypto leaves the stand-in
// aliases provide), `platform`, `wallet-core` and `wallet-core-shared` (they
// mock the code under capture).
import '../../src/test-utils/mocks/dom-style'
import '../../src/test-utils/mocks/react-native'
import '../../src/test-utils/mocks/expo'
import '../../src/test-utils/mocks/firebase'
import '../../src/test-utils/mocks/navigation'
import '../../src/test-utils/mocks/animation-gesture'
import '../../src/test-utils/mocks/third-party-ui'
import '../../src/test-utils/mocks/rneui'
import '../../src/test-utils/mocks/pw-icon'
import { createReactNativeApiMocks } from '../../src/test-utils/mocks/react-native-apis'
import { server } from '../../src/test-utils/msw-server'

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

// Quantum keys are not captured: without the native binding the keystore
// leaves the Falcon shim out, as it does on a build without the module.
vi.mock('@joe-p/react-native-falcon', () => {
    throw new Error('Falcon is not available in a release capture')
})

// The Expo module behind passkey autofill. The service in front of it calls
// only what the module defines and no-ops the rest, so an empty module keeps
// the real service in place.
vi.mock('@algorandfoundation/react-native-passkey-autofill', () => ({
    default: { addListener: () => ({ remove: () => {} }) },
}))

// No Pera 6 data to import.
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))

// The flow tests' react-native: react-native-web, with the native-only APIs
// stubbed. Registered after the imports above so it replaces their stub.
vi.doMock('react-native', async () => {
    const reactNativeWeb =
        await vi.importActual<typeof import('react-native')>('react-native')
    return { ...reactNativeWeb, ...createReactNativeApiMocks() }
})

export class CaptureNetworkError extends Error {
    constructor(url: string) {
        super(`unmocked request during a release capture: ${url}`)
        this.name = 'CaptureNetworkError'
    }
}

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
            const url = `${request.method} ${request.url}`
            unhandledRequests.push(url)
            throw new CaptureNetworkError(url)
        },
    }),
)
afterAll(() => server.close())
