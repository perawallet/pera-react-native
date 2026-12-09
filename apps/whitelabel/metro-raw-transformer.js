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

// @ts-check
/* eslint-disable @typescript-eslint/no-require-imports */

const fs = require('fs')
const path = require('path')
const svgTransformer = require('react-native-svg-transformer')

// pnpm links @expo/metro-config only where it is a direct dependency; it
// comes in through expo, so resolve it from expo's own directory.
const expoDir = path.dirname(require.resolve('expo/package.json'))
const defaultTransformer = require(
    require.resolve('@expo/metro-config/babel-transformer', {
        paths: [expoDir],
    }),
)

// .sql files become a module exporting their text, matching Vite's `?raw`
// (packages/database imports its migrations that way).
module.exports.transform = function (params) {
    if (params.filename.endsWith('.sql')) {
        const content = fs.readFileSync(params.filename, 'utf8')
        return defaultTransformer.transform({
            ...params,
            src: `module.exports = ${JSON.stringify(content)};`,
        })
    }

    if (params.filename.endsWith('.svg')) {
        return svgTransformer.transform(params)
    }

    return defaultTransformer.transform(params)
}
