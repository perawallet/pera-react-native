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

// Crypto and other polyfills; must evaluate before anything that reaches for
// crypto.getRandomValues or TextDecoder.
import './shim'
import 'fast-text-encoding'

import { registerRootComponent } from 'expo'
import { App } from './src/App'
// Imports are hoisted, so every module above has evaluated by the time this
// runs; the call, not the import's position, is what orders startup.
import { initRuntime } from './src/bootstrap/preReact'

initRuntime()

registerRootComponent(App)
