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
import { InvalidSendParamsError } from '@perawallet/wallet-core-transactions'
import { parseAlgorandAssetId } from '../asset-id'

describe('parseAlgorandAssetId', () => {
    it.each([
        ['0', 0n],
        ['31566704', 31_566_704n],
        ['18446744073709551615', 18_446_744_073_709_551_615n],
    ])('reads %s exactly', (assetId, expected) => {
        expect(parseAlgorandAssetId(assetId)).toBe(expected)
    })

    it.each([
        '',
        '0x0',
        '007',
        '-1',
        ' 7',
        'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    ])('refuses "%s"', assetId => {
        expect(() => parseAlgorandAssetId(assetId)).toThrow(
            InvalidSendParamsError,
        )
    })
})
