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

import { brand } from '../../brand'
import { i18n } from '../index'

describe('i18n instance', () => {
    it('applies the brand override and interpolates the brand name', () => {
        expect(i18n.t('onboarding.welcome.title')).toBe(
            `Meet ${brand.displayName}`,
        )
    })
})
