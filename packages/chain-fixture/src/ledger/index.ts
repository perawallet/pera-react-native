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

import type {
    HardwareWalletTransport,
    LedgerAppDriver,
    LedgerAppErrorClassifier,
} from '@perawallet/wallet-extension-hardware-wallet'
import {
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import {
    requestFixtureNode,
    type FixtureNodeDeviceKey,
    type FixtureNodeDeviceSignature,
    type FixtureNodeDeviceVersion,
} from '../node-client'

const exchange = async <T>(
    path: string,
    classifyError?: LedgerAppErrorClassifier,
    body?: unknown,
): Promise<T> => {
    try {
        return await requestFixtureNode<T>(path, { body })
    } catch (error) {
        throw classifyError ? classifyError(error) : error
    }
}

export const fixtureLedgerAppDriver: Complete<LedgerAppDriver> = {
    chainId: FIXTURE_CHAIN_ID,
    appName: 'Fixture',
    open: (transport, classifyError) => {
        const version = () =>
            exchange<FixtureNodeDeviceVersion>('/device/version', classifyError)
        const sign = async (accountIndex: number, payload: Uint8Array) => {
            const { signature } = await exchange<FixtureNodeDeviceSignature>(
                `/device/accounts/${accountIndex}/sign`,
                classifyError,
                { payload: Array.from(payload) },
            )
            return Uint8Array.from(signature)
        }

        // `onDisconnect` is undefined on a transport that can't report one.
        return {
            getAddress: async accountIndex => {
                const key = await exchange<FixtureNodeDeviceKey>(
                    `/device/accounts/${accountIndex}`,
                    classifyError,
                )
                const publicKey = Uint8Array.from(key.publicKey)
                return {
                    address: fixtureCodec.fromPublicKey(publicKey, {
                        scheme: TEST_SIGNING_SCHEMES.ed25519,
                        networkId: 'mainnet',
                    }),
                    publicKey,
                    accountIndex,
                }
            },
            signTransaction: sign,
            signMessage: sign,
            assertCanSignMessage: async () => {
                await version()
            },
            getAppVersion: version,
            onDisconnect: transport.on
                ? listener => {
                      transport.on?.('disconnect', listener)
                      return () => transport.off?.('disconnect', listener)
                  }
                : undefined,
            disconnect: () => transport.close(),
        } satisfies Complete<HardwareWalletTransport, 'onDisconnect'> &
            Pick<HardwareWalletTransport, 'onDisconnect'>
    },
}
