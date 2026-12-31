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

import { descriptorContractTests } from '@perawallet/wallet-core-chain-contract/testing'
// From the entry, which every chain package's copy of this spec has too.
import { chainModule } from '..'

descriptorContractTests(chainModule.descriptor, chainModule.capabilityDefaults)
