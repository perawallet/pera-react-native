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

/**
 * Entry point of the headless upgrade check. Metro resolves it in place of
 * entry.native.js when BENCH=1 UPGRADE_CHECK=1 (see metro.config.js).
 *
 * Keep the polyfills in step with entry.native.js: the check must run on the
 * same ones the shipped app does. truncateOnLaunch comes right after them and
 * before anything that loads the wallet packages, because it cuts an MMKV file
 * short and MMKV maps a file once. The check app is deep-imported, not taken
 * from the package barrel, so a plain bench build never loads the truncation.
 */

import './shim'
import '@walletconnect/react-native-compat'
import './src/wdyr'
import 'fast-text-encoding'

import '@perawallet/benchmarks/src/upgrade-check/truncateOnLaunch'

import { registerRootComponent } from 'expo'
import { UpgradeCheckApp } from '@perawallet/benchmarks/src/upgrade-check/UpgradeCheckApp'
import { initRuntime } from './src/bootstrap/preReact'

initRuntime()

registerRootComponent(UpgradeCheckApp)
