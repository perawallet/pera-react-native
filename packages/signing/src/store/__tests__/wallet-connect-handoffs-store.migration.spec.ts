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

import { describe, it } from 'vitest'
import { expectStoreFixture } from '@perawallet/wallet-core-shared/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useWalletConnectHandoffsStore } from '../walletConnectHandoffsStore'
import v1 from '../__fixtures__/wallet-connect-handoffs-store/v1.json'
import v2 from '../__fixtures__/wallet-connect-handoffs-store/v2.json'

describe('wallet-connect-handoffs-store migration', () => {
    it.each([
        {
            fixture: v1,
            expected: {
                handoffs: {
                    'sr-1': {
                        signRequestId: 'sr-1',
                        multisigAddress:
                            '7ZUECA7HFLZTXENRV24SHLU4AVPUTMTTDUFUBNBD64C73F3UHRTHAIOF6Q',
                        deviceId: 'device-1',
                        msigMetadata: v1.state.handoffs['sr-1'].msigMetadata,
                        expectedRawTransactionsBase64: [
                            'iaNhbXTNA+ijZmVlzQPoomZ2ZA==',
                        ],
                        sourceType: 'walletconnect',
                        registeredAt: 1760000000000,
                        scope: { chainId: 'algorand', networkId: 'mainnet' },
                    },
                },
            },
        },
        { fixture: v2, expected: v2.state },
    ])(
        'hydrates the v$fixture.version fixture to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useWalletConnectHandoffsStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
