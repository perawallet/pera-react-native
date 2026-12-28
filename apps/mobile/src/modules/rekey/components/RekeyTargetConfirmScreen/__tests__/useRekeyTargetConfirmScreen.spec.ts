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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { config } from '@perawallet/wallet-core-config'
import {
    REKEY_TARGETS,
    type RekeyTargetName,
} from '../../../constants/rekeyTargets'
import { useRekeyTargetConfirmScreen } from '../useRekeyTargetConfirmScreen'

import type {
    RekeyConfirmConfig,
    UseRekeyConfirmScreenResult,
} from '../../../hooks/useRekeyConfirmScreen'

const mockNavigate = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
    }),
}))

vi.mock('@react-navigation/native', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@react-navigation/native')>()
    return {
        ...actual,
        useRoute: () => ({
            params: { sourceAddress: 'SRC', targetAddress: 'TGT' },
        }),
    }
})

const mockUseRekeyConfirmScreen =
    vi.fn<(rekeyConfig: RekeyConfirmConfig) => UseRekeyConfirmScreenResult>()
vi.mock('../../../hooks/useRekeyConfirmScreen', () => ({
    useRekeyConfirmScreen: (rekeyConfig: RekeyConfirmConfig) =>
        mockUseRekeyConfirmScreen(rekeyConfig),
}))

describe.each<[RekeyTargetName, string, string]>([
    ['standard', 'RekeyToStandard', config.rekeyToStandardSupportUrl],
    ['ledger', 'RekeyToLedger', config.rekeyToLedgerSupportUrl],
    ['shared', 'RekeyToShared', config.rekeyToSharedSupportUrl],
])('useRekeyTargetConfirmScreen for %s', (name, parentRoute, supportUrl) => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('passes the routed addresses and its support URL and warning copy to the shared confirm hook', () => {
        renderHook(() => useRekeyTargetConfirmScreen(REKEY_TARGETS[name]))

        expect(mockUseRekeyConfirmScreen).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceAddress: 'SRC',
                targetAddress: 'TGT',
                supportUrl,
                warningCopy: {
                    titleKey: `rekey.to_${name}.confirm.replace_warning.title`,
                    bodyKey: `rekey.to_${name}.confirm.replace_warning.body`,
                    confirmKey: `rekey.to_${name}.confirm.replace_warning.confirm`,
                    cancelKey: `rekey.to_${name}.confirm.replace_warning.cancel`,
                },
                warningTestID: `rekey-to-${name}-previous-rekey-warning-sheet`,
            }),
        )
    })

    it('navigates to its success screen from onSubmitSuccess', () => {
        renderHook(() => useRekeyTargetConfirmScreen(REKEY_TARGETS[name]))

        mockUseRekeyConfirmScreen.mock.calls[0][0].onSubmitSuccess('SRC')

        expect(mockNavigate).toHaveBeenCalledWith(parentRoute, {
            screen: `${parentRoute}Success`,
            params: { sourceAddress: 'SRC' },
        })
    })
})
