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
const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

// A swap whose key no longer matches a resolved path misses silently: the
// real file bundles instead. For Firebase that means modules whose native
// halves aren't linked, so the app red-boxes at launch. Fail the config load
// instead. Keys are realpaths because Metro compares against realpaths.
const assertStubTargets = stubs =>
    Object.fromEntries(
        Object.entries(stubs).map(([source, stub]) => {
            for (const file of [source, stub]) {
                if (!fs.existsSync(file)) {
                    throw new Error(
                        `metro-stubs: ${file} does not exist; update metro-stubs.js so the swap still applies.`,
                    );
                }
            }
            return [fs.realpathSync(source), fs.realpathSync(stub)];
        }),
    );

// Keyed by resolved absolute path, not by specifier, so the swap holds for
// every import form (barrel, relative, alias) that lands on the file.
const buildStubs = assertStubTargets({
    // The only file in the platform driver that imports Firebase; the
    // placeholder keeps its export name. See PlaceholderFirebaseService.ts.
    [path.resolve(monorepoRoot, 'extensions/platform-react-native/src/services/firebase.ts')]:
        path.resolve(projectRoot, 'src/platform/PlaceholderFirebaseService.ts'),
});

module.exports = { assertStubTargets, buildStubs };
