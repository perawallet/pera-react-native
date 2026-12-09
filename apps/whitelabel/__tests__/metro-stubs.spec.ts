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

import path from 'path'
import { describe, expect, it } from 'vitest'
import { assertStubTargets, buildStubs } from '../metro-stubs'

const PLACEHOLDER = path.resolve(
    __dirname,
    '../src/platform/PlaceholderFirebaseService.ts',
)

describe('metro build stubs', () => {
    it('throws, naming the path, when a swapped file no longer exists', () => {
        const missing = path.resolve(__dirname, 'gone/firebase.ts')

        expect(() => assertStubTargets({ [missing]: PLACEHOLDER })).toThrow(
            missing,
        )
    })

    it('throws when a stub target no longer exists', () => {
        const missing = path.resolve(__dirname, 'gone/Placeholder.ts')

        expect(() => assertStubTargets({ [PLACEHOLDER]: missing })).toThrow(
            missing,
        )
    })

    it('swaps the platform driver Firebase service for the placeholder', () => {
        expect(Object.values(buildStubs)).toEqual([PLACEHOLDER])
        expect(Object.keys(buildStubs)[0]).toMatch(
            /extensions\/platform-react-native\/src\/services\/firebase\.ts$/,
        )
    })
})
