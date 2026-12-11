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

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { decodeAddress, generateAccount } from 'algosdk'
import { populateAppCallResources } from '@algorandfoundation/algokit-utils'

const { getAlgorandClient } = vi.hoisted(() => ({
    getAlgorandClient: vi.fn(),
}))
vi.mock('../../../blockchain', async () => ({
    ...(await vi.importActual<object>('../../../blockchain')),
    getAlgorandClient,
    FALLBACK_MIN_TXN_FEE: 1000n,
}))
vi.mock('@algorandfoundation/algokit-utils', () => ({
    // Identity passthrough: the "populated" ATC is the one build() returned.
    populateAppCallResources: vi.fn(async (atc: unknown) => atc),
}))

const { algorandCardConfig } = vi.hoisted(() => ({
    algorandCardConfig: vi.fn(),
}))
vi.mock('../../config', () => ({ algorandCardConfig }))

import { ALGORAND_CHAIN_ID } from '../../../chain-id'
import { algorandAutoDraw as autoDraw } from '../killswitch'
import { payloadTransactionOf } from '../../../signing/__tests__/transactions'

const APP_ADDRESS = 'KILLSWITCHAPPADDR'
const ENABLE_CALL = { method: 'enable' }
const KILL_CALL = { method: 'kill' }

let addPayment: Mock
let addAppCallMethodCall: Mock
let paramsCall: Mock
let boxDo: Mock

beforeEach(() => {
    vi.clearAllMocks()
    algorandCardConfig.mockReturnValue({ killswitchAppId: '222' })

    addPayment = vi.fn()
    paramsCall = vi
        .fn()
        .mockImplementation(async ({ method }: { method: string }) =>
            method === 'enable' ? ENABLE_CALL : KILL_CALL,
        )
    addAppCallMethodCall = vi.fn()
    boxDo = vi.fn(async () => ({
        name: new Uint8Array(),
        value: new Uint8Array(),
    }))

    const composer = {
        addPayment,
        addAppCallMethodCall,
        build: vi.fn(async () => ({
            atc: {
                buildGroup: () => [{ txn: { id: 'txn-1', sender: 'SENDER' } }],
            },
        })),
    }
    getAlgorandClient.mockReturnValue({
        setDefaultValidityWindow: vi.fn(),
        setDefaultSigner: vi.fn(),
        newGroup: () => composer,
        getSuggestedParams: vi.fn(async () => ({ minFee: 1000n })),
        client: {
            algod: {
                getApplicationBoxByName: vi.fn(() => ({ do: boxDo })),
            },
            getAppClientById: vi.fn(() => ({
                appAddress: APP_ADDRESS,
                params: { call: paramsCall },
            })),
        },
    })
})

describe('algorandAutoDraw.isConfigured', () => {
    it('is false for the empty / placeholder app id, true for a real one', () => {
        algorandCardConfig.mockReturnValue({ killswitchAppId: '' })
        expect(autoDraw.isConfigured('testnet')).toBe(false)
        algorandCardConfig.mockReturnValue({ killswitchAppId: '0' })
        expect(autoDraw.isConfigured('testnet')).toBe(false)
        algorandCardConfig.mockReturnValue({ killswitchAppId: '222' })
        expect(autoDraw.isConfigured('testnet')).toBe(true)
    })
})

describe('algorandAutoDraw', () => {
    it('buildEnable names every resource enable touches, so a 0-ALGO funding account needs no simulate', async () => {
        algorandCardConfig.mockReturnValue({
            killswitchAppId: '222',
            mainAppId: '111',
        })
        const sender = generateAccount().addr.toString()
        const card = generateAccount().addr.toString()

        const txns = await autoDraw.buildEnable({
            network: 'testnet',
            sender,
            cardAddress: card,
            asset: '10458941',
        })

        // A resource-population simulate would run as the funding account,
        // which may hold 0 ALGO before the sponsor tops it up.
        expect(populateAppCallResources).not.toHaveBeenCalled()
        // No self-funded MBR payment: the accounts-box MBR is funded by the
        // Killswitch app account, and the group's fees by the sponsor.
        expect(addPayment).not.toHaveBeenCalled()

        const accountsBox = new Uint8Array(40)
        accountsBox.set(decodeAddress(sender).publicKey, 0)
        new DataView(accountsBox.buffer).setBigUint64(32, 10458941n)
        const cardBox = new Uint8Array([
            ...new TextEncoder().encode('cf'),
            ...decodeAddress(card).publicKey,
        ])
        expect(paramsCall).toHaveBeenCalledWith({
            method: 'enable',
            args: [card, 10458941n],
            accountReferences: [card],
            assetReferences: [10458941n],
            appReferences: [111n],
            boxReferences: [
                { appId: 222n, name: accountsBox },
                { appId: 111n, name: cardBox },
            ],
        })
        expect(addAppCallMethodCall).toHaveBeenCalledWith(ENABLE_CALL)
        // Zero-fee and ungrouped: the fee-delegation sponsor pays, and the
        // backend re-groups.
        expect(txns.map(payloadTransactionOf)).toEqual([
            { id: 'txn-1', sender: 'SENDER', fee: 0n, group: undefined },
        ])
        expect(txns[0].scope).toEqual({
            chainId: ALGORAND_CHAIN_ID,
            networkId: 'testnet',
        } as const)
    })

    it('buildKill calls kill(asset) with no funding and no extra fee', async () => {
        const txns = await autoDraw.buildKill({
            network: 'testnet',
            sender: 'SENDER',
            asset: '10458941',
        })

        expect(addPayment).not.toHaveBeenCalled()
        expect(paramsCall).toHaveBeenCalledWith({
            method: 'kill',
            args: [10458941n],
        })
        expect(addAppCallMethodCall).toHaveBeenCalledWith(KILL_CALL)
        expect(txns.map(payloadTransactionOf)).toEqual([
            { id: 'txn-1', sender: 'SENDER' },
        ])
    })

    describe('isEnabled', () => {
        // decodeAddress needs a real address; the box name is its raw pubkey
        // followed by the 8-byte big-endian asset id.
        const SENDER = generateAccount().addr.toString()

        it('is true when the sender has an accounts box for that asset', async () => {
            await expect(
                autoDraw.isEnabled({
                    network: 'testnet',
                    sender: SENDER,
                    asset: '10458941',
                }),
            ).resolves.toBe(true)
        })

        it('is false on the box-not-found 404', async () => {
            boxDo.mockRejectedValue(
                Object.assign(new Error('box not found'), {
                    response: { status: 404 },
                }),
            )
            await expect(
                autoDraw.isEnabled({
                    network: 'testnet',
                    sender: SENDER,
                    asset: '10458941',
                }),
            ).resolves.toBe(false)
        })

        it('rethrows non-404 errors instead of reading them as disabled', async () => {
            boxDo.mockRejectedValue(new Error('network down'))
            await expect(
                autoDraw.isEnabled({
                    network: 'testnet',
                    sender: SENDER,
                    asset: '10458941',
                }),
            ).rejects.toThrow('network down')
        })
    })
})
