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
import { Decimal } from 'decimal.js'
import { concat, encodeFunctionData, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { decodeKnownEvmContractCall } from '../known-contract-calls'
import { PERMIT2_ADDRESS } from '../known-contracts'

const BASE: ChainScope = { chainId: 'base', networkId: 'mainnet' }
const BASE_ROUTER: Address = '0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40'
const BASE_SEPOLIA_ROUTER_CHAIN: ChainScope = {
    chainId: 'ethereum',
    networkId: 'mainnet',
}
const BASE_OTHER_ROUTER: Address = '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD'

const ABI = parseAbi([
    'function execute(bytes commands, bytes[] inputs, uint256 deadline)',
    'function execute(bytes commands, bytes[] inputs)',
    'function other(uint256 value)',
])

const WITH_DEADLINE = encodeFunctionData({
    abi: ABI,
    functionName: 'execute',
    args: ['0x0b00', ['0x01', '0x0203'], 1_800_000_000n],
})
const WITHOUT_DEADLINE = encodeFunctionData({
    abi: ABI,
    functionName: 'execute',
    args: ['0x0b00', ['0x01', '0x0203']],
})

describe('decodeKnownEvmContractCall', () => {
    it('names execute with its deadline on a known router', () => {
        const call = decodeKnownEvmContractCall(
            BASE,
            BASE_ROUTER,
            WITH_DEADLINE,
        )

        expect(call).toMatchObject({
            functionName: 'execute',
            signature: 'execute(bytes,bytes[],uint256)',
        })
        expect(call?.arguments.map(argument => argument.name)).toEqual([
            'commands',
            'inputs',
            'deadline',
        ])
        expect(call?.arguments[2].value).toEqual({
            kind: 'integer',
            value: new Decimal(1_800_000_000),
        })
    })

    it('names the variant without a deadline', () => {
        expect(
            decodeKnownEvmContractCall(BASE, BASE_ROUTER, WITHOUT_DEADLINE),
        ).toMatchObject({
            functionName: 'execute',
            signature: 'execute(bytes,bytes[])',
        })
    })

    it('reads the same on another router, whatever the address case', () => {
        expect(
            decodeKnownEvmContractCall(
                BASE,
                BASE_OTHER_ROUTER.toLowerCase(),
                WITH_DEADLINE,
            ),
        ).toMatchObject({ functionName: 'execute' })
    })

    it('reads past the attribution tag the Uniswap app appends', () => {
        const tagged: Hex = concat([WITH_DEADLINE, `0x${'00'.repeat(32)}`])

        expect(
            decodeKnownEvmContractCall(BASE, BASE_ROUTER, tagged),
        ).toMatchObject({ functionName: 'execute' })
    })

    it('reads nothing past more trailing bytes than the router ignores', () => {
        const padded: Hex = concat([WITH_DEADLINE, `0x${'00'.repeat(65)}`])

        expect(
            decodeKnownEvmContractCall(BASE, BASE_ROUTER, padded),
        ).toBeUndefined()
    })

    it('reads nothing for another function of the router', () => {
        const data = encodeFunctionData({
            abi: ABI,
            functionName: 'other',
            args: [1n],
        })

        expect(
            decodeKnownEvmContractCall(BASE, BASE_ROUTER, data),
        ).toBeUndefined()
    })

    it('reads nothing for a known contract with no bundled ABI', () => {
        expect(
            decodeKnownEvmContractCall(
                { chainId: 'ethereum', networkId: 'mainnet' },
                PERMIT2_ADDRESS,
                WITH_DEADLINE,
            ),
        ).toBeUndefined()
    })

    it("reads nothing for a router address on a chain that doesn't list it", () => {
        expect(
            decodeKnownEvmContractCall(
                BASE_SEPOLIA_ROUTER_CHAIN,
                BASE_ROUTER,
                WITH_DEADLINE,
            ),
        ).toBeUndefined()
    })

    it('reads nothing for an unknown address or a chain that is not EVM', () => {
        expect(
            decodeKnownEvmContractCall(
                BASE,
                '0x0000000000000000000000000000000000000abc',
                WITH_DEADLINE,
            ),
        ).toBeUndefined()
        expect(
            decodeKnownEvmContractCall(
                { chainId: 'algorand', networkId: 'mainnet' },
                BASE_ROUTER,
                WITH_DEADLINE,
            ),
        ).toBeUndefined()
        expect(
            decodeKnownEvmContractCall(BASE, 'not-an-address', WITH_DEADLINE),
        ).toBeUndefined()
    })
})
