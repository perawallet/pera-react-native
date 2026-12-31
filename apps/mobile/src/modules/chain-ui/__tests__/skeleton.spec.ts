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
import {
    skeletonChainIcon,
    skeletonNativeAssetGlyph,
    skeletonNativeAssetIcon,
} from '../skeleton/chain-icons'
import * as ui from '../skeleton/chain-ui'
import * as stub from '../skeleton/chain-ui.stub'

const CHAIN_ID = 'skeleton' as Parameters<typeof skeletonChainIcon>[0]

// What `pnpm chain:new` copies into a new family's app module.
describe('the app chain skeleton', () => {
    it('fills no UI slot, with the module or with its stub', () => {
        expect(ui.skeletonChainUi).toEqual({})
        expect(ui.skeletonChainUiOverrides).toEqual({})
        expect(stub.skeletonChainUi).toBeUndefined()
        expect(stub.skeletonChainUiOverrides).toBeUndefined()
    })

    it('draws no chain or native coin art', () => {
        expect(skeletonChainIcon(CHAIN_ID)).toBeUndefined()
        expect(skeletonNativeAssetIcon(CHAIN_ID)).toBeUndefined()
        expect(skeletonNativeAssetGlyph).toBeUndefined()
    })
})
