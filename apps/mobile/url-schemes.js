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

/* eslint-disable @typescript-eslint/no-require-imports */

const { chainUriSchemes } = require('../../tools/dev/chain-packages.cjs')

// Every custom URL scheme the app registers, which app.config.builder.js asks
// for and the two identity checks verify. A chain's own comes from its package.
const URL_SCHEMES = [
    'perawallet',
    ...chainUriSchemes(),
    'wc',
    'perawallet-wc',
    // Native iOS parity (algorand-wc) + Liquid Auth (liquid). Registered on
    // Android too so there's a single source of truth.
    'algorand-wc',
    'liquid',
]

module.exports = { URL_SCHEMES }
