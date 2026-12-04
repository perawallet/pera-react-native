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

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { isValidAlgorandAddress } from '@perawallet/wallet-core-chain-algorand/blockchain'
import { algorandAddressCodec } from '@packages/chain-algorand/src/accounts/address-codec'
import { createChainProvider } from '@test-utils/chainProvider'
import { validateRecipient } from '../validateRecipient'

const provider = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider.current,
}))

const ALGO = '2SSSXMFNG55PKDGKJB7MLTGIRSIYAXFCJAWSQFD6C3M7L6JLG5NJIBTGAA'
// The same address with one key character changed, so the checksum fails.
const ALGO_BAD_CHECKSUM =
    '2SSSXMFNH55PKDGKJB7MLTGIRSIYAXFCJAWSQFD6C3M7L6JLG5NJIBTGAA'
const ALGO_OTHER = '2SSSXMBXVWYMJ33BCFI5PED5O7LMFJZWXXSAJCU44W5M4NP4Q5YIJBTGAA'

const EVM = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
// EIP-55 mixed case with one letter's case flipped: a mistyped checksum.
const EVM_BAD_CHECKSUM = '0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const EVM_OTHER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'

describe('validateRecipient with the real codecs', () => {
    beforeAll(async () => {
        // The unit setup checks Algorand addresses by shape alone; the checksum needs the real check.
        const actual = await vi.importActual<
            typeof import('@packages/chain-algorand/src/blockchain/utils/addresses')
        >('@packages/chain-algorand/src/blockchain/utils/addresses')
        vi.mocked(isValidAlgorandAddress).mockImplementation(
            actual.isValidAlgorandAddress,
        )
        provider.current = createChainProvider()
        if (!addressCodecs.has('algorand')) {
            addressCodecs.register(algorandAddressCodec)
        }
    })

    describe('Algorand', () => {
        it('accepts an address whose checksum holds', () => {
            expect(
                validateRecipient('algorand', ` ${ALGO}\n`, ALGO_OTHER),
            ).toEqual({ address: ALGO })
        })

        it('rejects an address whose checksum fails', () => {
            expect(
                validateRecipient('algorand', ALGO_BAD_CHECKSUM, ALGO_OTHER),
            ).toEqual({ error: 'invalid' })
        })

        it('rejects the sender’s own address', () => {
            expect(validateRecipient('algorand', ALGO, ALGO)).toEqual({
                error: 'self',
            })
        })
    })

    describe('EVM', () => {
        it('accepts an all-lowercase address and returns its EIP-55 form', () => {
            expect(
                validateRecipient('ethereum', EVM.toLowerCase(), EVM_OTHER),
            ).toEqual({ address: EVM })
        })

        it('rejects a mixed-case address whose checksum fails', () => {
            expect(
                validateRecipient('ethereum', EVM_BAD_CHECKSUM, EVM_OTHER),
            ).toEqual({ error: 'invalid' })
        })

        it('rejects the sender’s own address in another letter case', () => {
            expect(
                validateRecipient('ethereum', EVM.toLowerCase(), EVM),
            ).toEqual({ error: 'self' })
        })
    })
})
