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

import { describe, expect, it } from 'vitest'
import { includeWearApp } from '../withWearApp'

describe('includeWearApp', () => {
    // Prebuild runs over an existing android folder, so the plugin sees its own output.
    it('adds the module once', () => {
        const once = includeWearApp("include ':app'\n")

        expect(once).toContain("include ':app'")
        expect(once).toContain("include ':wear'")
        expect(includeWearApp(once)).toBe(once)
    })
})
