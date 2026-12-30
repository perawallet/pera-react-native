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

import {
    CHAIN_CAPABILITIES,
    type ChainModule,
} from '@perawallet/wallet-core-chain-contract'
import { fixtureCapabilityDefaults } from './capability-defaults'
import type { Complete } from './complete'
import { fixtureDescriptor } from './descriptor'
import { registerChain } from './register'

export const chainModule: Complete<ChainModule> = {
    descriptor: fixtureDescriptor,
    capabilityDefaults: fixtureCapabilityDefaults,
    supportedCapabilities: CHAIN_CAPABILITIES,
    capabilityRestrictions: {},
    register: registerChain,
    remoteConfigDefaults: {},
}
