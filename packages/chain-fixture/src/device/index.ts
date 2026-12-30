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
    DeviceChainAdapter,
    DeviceProofAdapter,
} from '@perawallet/wallet-core-device'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

const toBase64 = (bytes: Uint8Array): string =>
    btoa(String.fromCharCode(...bytes))

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const proof: Complete<DeviceProofAdapter> = {
    chain: 'fixturehex',
    namesDeployment: true,
    addressOf: address => address.toLowerCase(),
    payloadOf: message => Uint8Array.from([...encode('FX'), ...message]),
    encodeSignature: toBase64,
    hardware: {
        payloadOf: fields => encode(JSON.stringify(fields)),
        encodeSignature: toBase64,
        isUsable: fields => fields.nonce !== '',
    } satisfies Complete<NonNullable<DeviceProofAdapter['hardware']>>,
}

export const fixtureDeviceAdapter: Complete<DeviceChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    accountTypeOf: account =>
        account.chains[FIXTURE_CHAIN_ID] ? 'fixturehex' : null,
    rankOf: account => (account.chains[FIXTURE_CHAIN_ID] ? 1 : 0),
    isOnV3DevicesApi: false,
    muteChannel: 'accountItems',
    proof,
}
