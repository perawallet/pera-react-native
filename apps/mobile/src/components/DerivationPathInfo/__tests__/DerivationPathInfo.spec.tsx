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
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { render, screen } from '@test-utils/render'
import { DerivationPathInfo } from '../DerivationPathInfo'

describe('DerivationPathInfo', () => {
    it('labels the path and says what it is for', () => {
        render(
            <DerivationPathInfo
                path="m/44'/60'/1'/0/0"
                helpKey={i18nKey('account_info.derivation_path_help_evm')}
            />,
        )

        expect(screen.getByText('account_info.derivation_path')).toBeTruthy()
        expect(screen.getByTestId('derivation_path_value').textContent).toBe(
            "m/44'/60'/1'/0/0",
        )
        expect(
            screen.getByText('account_info.derivation_path_help_evm'),
        ).toBeTruthy()
    })
})
