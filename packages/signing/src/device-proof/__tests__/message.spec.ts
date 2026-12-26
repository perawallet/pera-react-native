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

import { beforeEach, describe, expect, it } from 'vitest'
import { deviceChainAdapters } from '@perawallet/wallet-core-device'
import {
    algorandDescriptor,
    algorandDeviceAdapter,
} from '@perawallet/wallet-core-chain-algorand/testing'
import { evmDeviceChains } from '@perawallet/wallet-core-chain-ethereum/testing'
import {
    CHAIN_CAPABILITIES,
    type ChainCapabilities,
} from '@perawallet/wallet-core-chain-contract'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { normalProofMessage, proofNetworkOf } from '../message'
import vectors from './proof-vectors.json'

const NO_CAPABILITIES = Object.fromEntries(
    CHAIN_CAPABILITIES.map(capability => [capability, false]),
) as ChainCapabilities

const normalVectors = vectors.filter(({ format }) => format === 'normal')
const { fields } = normalVectors[0]

const textOf = (changed: Partial<typeof fields>) =>
    new TextDecoder().decode(normalProofMessage({ ...fields, ...changed }))

describe('normalProofMessage', () => {
    it.each(normalVectors)(
        'builds the exact bytes the server builds for $fields.chain',
        vector => {
            expect(normalProofMessage(vector.fields)).toEqual(
                new TextEncoder().encode(vector.message),
            )
        },
    )

    it.each([
        'network',
        'chain',
        'deviceId',
        'secretHash',
        'nonce',
        'address',
    ] as const)('refuses a %s that would add or change a line', name => {
        const value = fields[name]
        for (const bad of [
            '',
            `${value}\n`,
            `\n${value}`,
            `${value}\nextra`,
            `${value}\r`,
            `${value}\u2028`,
            `${value} `,
            `${value}\0`,
        ]) {
            expect(() => textOf({ [name]: bad })).toThrow(name)
        }
    })

    it('refuses an id, hash or nonce of another shape, without repeating it', () => {
        const other = 'AB'.repeat(32)
        for (const [name, bad] of [
            ['deviceId', '12a'],
            ['deviceId', '-1'],
            ['deviceId', '１'],
            ['nonce', other],
            ['nonce', 'ab'.repeat(31)],
            ['secretHash', other],
            ['secretHash', 'ab'.repeat(33)],
        ]) {
            const build = () => textOf({ [name]: bad })
            expect(build).toThrow(name)
            expect(build).not.toThrow(bad)
        }
    })

    it('refuses a missing field', () => {
        for (const name of Object.keys(fields)) {
            expect(() => textOf({ [name]: undefined })).toThrow(name)
        }
    })

    it('writes the device id without leading zeros, as the server reads it', () => {
        expect(textOf({ deviceId: '0012' }).split('\n')[3]).toBe('12')
        expect(textOf({ deviceId: '0' }).split('\n')[3]).toBe('0')
    })
})

describe('proofNetworkOf', () => {
    beforeEach(() => {
        const { chains } = getProvider()
        chains.reset()
        deviceChainAdapters.reset()
        // The naming chain comes last: the order must not decide.
        for (const { descriptor, device } of evmDeviceChains) {
            chains.register(descriptor, NO_CAPABILITIES)
            deviceChainAdapters.register(device)
        }
        chains.register(algorandDescriptor, NO_CAPABILITIES)
    })

    it("is the deployment's Algorand network, whatever is selected", () => {
        deviceChainAdapters.register(algorandDeviceAdapter)
        const networks = algorandDescriptor.networks
        const mainnet = networks.find(({ id }) => id === 'mainnet')?.caip2
        const testnet = networks.find(({ id }) => id === 'testnet')?.caip2
        expect(mainnet).toBe(fields.network)

        const { selectNetwork, setMode } = useNetworkStore.getState()
        selectNetwork('algorand', 'betanet')
        for (const mode of ['live', 'developer'] as const) {
            setMode(mode)
            expect(proofNetworkOf('live')).toBe(mainnet)
            expect(proofNetworkOf('developer')).toBe(testnet)
        }
    })

    it('throws when no registered chain names the deployment', () => {
        expect(() => proofNetworkOf('live')).toThrow('live')
    })
})
