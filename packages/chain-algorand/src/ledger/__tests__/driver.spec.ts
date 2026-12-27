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

import { Buffer } from 'buffer'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const algorandGetAddressMock = vi.hoisted(() => vi.fn())
const algorandSignMock = vi.hoisted(() => vi.fn())
const algorandGetVersionMock = vi.hoisted(() => vi.fn())
const algorandSignDataMock = vi.hoisted(() => vi.fn())
const algorandAppConstructed = vi.hoisted(() => vi.fn())

vi.mock('@algorandfoundation/ledger-algorand-js', () => ({
    AlgorandApp: class {
        constructor(transport: unknown) {
            algorandAppConstructed(transport)
        }
        getAddressAndPubKey = algorandGetAddressMock
        sign = algorandSignMock
        getVersion = algorandGetVersionMock
        signData = algorandSignDataMock
    },
}))

import { InvalidSignableDataError } from '@perawallet/wallet-core-signing'
import {
    LedgerAppNotOpenError,
    LedgerAppOutdatedError,
    LedgerDeviceBusyError,
    LedgerSigningError,
    LedgerUserRejectedError,
} from '@perawallet/wallet-extension-ledger-shared'
import { encodeAlgorandAddress } from '../../blockchain'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import { algorandLedgerAppDriver } from '../driver'
import { encodeAlgorandLedgerMessage } from '../messagePayload'

const DEVICE_PUBLIC_KEY = Buffer.alloc(32, 7)
const DEVICE_ADDRESS = encodeAlgorandAddress(DEVICE_PUBLIC_KEY)

const arbitrarySignRequest = {
    accountIndex: 0,
    data: 'e30=',
    signerPublicKey: new Uint8Array(32),
    domain: 'example.com',
    authenticatorData: new Uint8Array(37),
    scope: 1,
    encoding: 'base64',
}

describe('algorandLedgerAppDriver', () => {
    const closeMock = vi.fn()
    const raw = { close: closeMock }
    const open = () => algorandLedgerAppDriver.open(raw)

    beforeEach(() => {
        vi.clearAllMocks()
        algorandGetAddressMock.mockResolvedValue({
            address: Buffer.from(DEVICE_ADDRESS),
            publicKey: DEVICE_PUBLIC_KEY,
        })
    })

    test('is keyed by the Algorand chain', () => {
        expect(algorandLedgerAppDriver.chainId).toBe(ALGORAND_CHAIN_ID)
    })

    test('names the Algorand device app', () => {
        expect(algorandLedgerAppDriver.appName).toBe('Algorand')
    })

    test('opens the Algorand app over the transport it is given', () => {
        open()

        expect(algorandAppConstructed).toHaveBeenCalledWith(raw)
    })

    test('getAddress delegates to the Algorand app and returns public key bytes', async () => {
        const account = await open().getAddress(0)

        expect(algorandGetAddressMock).toHaveBeenCalledWith(0, false)
        expect(account.address).toBe(DEVICE_ADDRESS)
        expect(account.publicKey).toBeInstanceOf(Uint8Array)
        expect(account.publicKey.length).toBe(32)
        expect(account.accountIndex).toBe(0)
    })

    test('getAddress reports the app as not open when the reply is not the address of its own key', async () => {
        algorandGetAddressMock.mockResolvedValue({
            address: Buffer.from([0x41, 0x04, 0x9f, 0x00, 0x12]),
            publicKey: DEVICE_PUBLIC_KEY,
        })

        const read = open().getAddress(0)

        await expect(read).rejects.toBeInstanceOf(LedgerAppNotOpenError)
        await expect(read).rejects.toMatchObject({ appName: 'Algorand' })
    })

    test('getAddress passes verify through so the device displays the address', async () => {
        await open().getAddress(3, true)

        expect(algorandGetAddressMock).toHaveBeenCalledWith(3, true)
    })

    test("getAddress classifies the Algorand app's reject code as a user rejection", async () => {
        algorandGetAddressMock.mockRejectedValue({ statusCode: 0x6986 })

        await expect(open().getAddress(0)).rejects.toBeInstanceOf(
            LedgerUserRejectedError,
        )
    })

    test('routes APDU failures through a transport-specific classifier', async () => {
        const failure = new Error('transport-specific')
        algorandGetAddressMock.mockRejectedValue(failure)
        const classifyError = vi.fn(() => new LedgerDeviceBusyError())

        await expect(
            algorandLedgerAppDriver.open(raw, classifyError).getAddress(0),
        ).rejects.toBeInstanceOf(LedgerDeviceBusyError)
        expect(classifyError).toHaveBeenCalledWith(failure)
    })

    test('signTransaction passes the msgpack bytes as a Buffer and returns the signature bytes', async () => {
        algorandSignMock.mockResolvedValue({
            signature: Buffer.from([1, 2, 3]),
        })

        const sig = await open().signTransaction(0, new Uint8Array([10, 20]))

        expect(algorandSignMock).toHaveBeenCalledWith(0, Buffer.from([10, 20]))
        expect(Array.from(sig)).toEqual([1, 2, 3])
    })

    test('signTransaction primes the device via getAddressAndPubKey before every sign call', async () => {
        algorandSignMock.mockResolvedValue({
            signature: Buffer.from([1, 2, 3]),
        })

        await open().signTransaction(0, new Uint8Array([10, 20]))

        expect(algorandGetAddressMock).toHaveBeenCalledWith(0, false)
        expect(algorandGetAddressMock.mock.invocationCallOrder[0]).toBeLessThan(
            algorandSignMock.mock.invocationCallOrder[0],
        )
    })

    test('signTransaction re-primes on every call for the same account index — no caching', async () => {
        algorandSignMock.mockResolvedValue({
            signature: Buffer.from([1, 2, 3]),
        })
        const transport = open()

        await transport.signTransaction(0, new Uint8Array([10]))
        await transport.signTransaction(0, new Uint8Array([20]))
        await transport.signTransaction(0, new Uint8Array([30]))

        expect(algorandGetAddressMock).toHaveBeenCalledTimes(3)
        expect(algorandSignMock).toHaveBeenCalledTimes(3)
    })

    test('signTransaction primes the requested account index, not a hardcoded one', async () => {
        algorandSignMock.mockResolvedValue({
            signature: Buffer.from([1, 2, 3]),
        })

        await open().signTransaction(7, new Uint8Array([10]))

        expect(algorandGetAddressMock).toHaveBeenCalledWith(7, false)
        expect(algorandSignMock).toHaveBeenCalledWith(7, Buffer.from([10]))
    })

    test('signTransaction throws LedgerSigningError on empty signature', async () => {
        algorandSignMock.mockResolvedValue({ signature: Buffer.alloc(0) })

        await expect(
            open().signTransaction(0, new Uint8Array([1])),
        ).rejects.toBeInstanceOf(LedgerSigningError)
    })

    test("signTransaction classifies the Algorand app's reject code as a user rejection", async () => {
        algorandSignMock.mockRejectedValue({ returnCode: 0x6986 })

        await expect(
            open().signTransaction(0, new Uint8Array([1])),
        ).rejects.toBeInstanceOf(LedgerUserRejectedError)
    })

    test('getAppVersion delegates to the app and returns the version triple', async () => {
        algorandGetVersionMock.mockResolvedValue({
            major: 2,
            minor: 1,
            patch: 3,
            deviceLocked: false,
        })

        await expect(open().getAppVersion()).resolves.toEqual({
            major: 2,
            minor: 1,
            patch: 3,
        })
    })

    test("getAppVersion classifies the Algorand app's reject code as a user rejection", async () => {
        algorandGetVersionMock.mockRejectedValue({ returnCode: 0x6986 })

        await expect(open().getAppVersion()).rejects.toBeInstanceOf(
            LedgerUserRejectedError,
        )
    })

    test('names the Algorand app when it is not open', async () => {
        algorandGetAddressMock.mockRejectedValue({ statusCode: 0x6e00 })

        const error = await open()
            .getAddress(0)
            .catch((e: unknown) => e)

        expect(error).toBeInstanceOf(LedgerAppNotOpenError)
        expect((error as Error).message).toBe(
            'Algorand app is not open on the Ledger device',
        )
    })

    test('names the Algorand app when it lacks the instruction', async () => {
        algorandGetVersionMock.mockResolvedValue({
            major: 2,
            minor: 0,
            patch: 0,
        })
        algorandSignDataMock.mockRejectedValue({ returnCode: 0x6d00 })
        const { accountIndex: _accountIndex, ...message } = arbitrarySignRequest

        const error = await open()
            .signMessage(0, encodeAlgorandLedgerMessage(message))
            .catch((e: unknown) => e)

        expect(error).toBeInstanceOf(LedgerAppOutdatedError)
        expect((error as Error).message).toBe(
            'The Ledger Algorand app must be updated to sign this request',
        )
    })

    describe('signMessage', () => {
        const { accountIndex: _accountIndex, ...message } = {
            ...arbitrarySignRequest,
            requestId: 'req-1',
        }
        const payload = encodeAlgorandLedgerMessage(message)

        beforeEach(() => {
            algorandGetVersionMock.mockResolvedValue({
                major: 2,
                minor: 0,
                patch: 0,
            })
            algorandSignDataMock.mockResolvedValue({
                signature: Uint8Array.from([9, 8, 7]),
            })
        })

        test('maps the decoded request onto the app with the Algorand BIP-44 path', async () => {
            const sig = await open().signMessage(2, payload)

            expect(algorandSignDataMock).toHaveBeenCalledWith(
                {
                    data: 'e30=',
                    signer: arbitrarySignRequest.signerPublicKey,
                    domain: 'example.com',
                    authenticationData: arbitrarySignRequest.authenticatorData,
                    requestId: 'req-1',
                    hdPath: "m/44'/283'/2'/0/0",
                },
                { scope: 1, encoding: 'base64' },
            )
            expect(Array.from(sig)).toEqual([9, 8, 7])
        })

        test('assertCanSignMessage refuses an app older than 2.0.0', async () => {
            algorandGetVersionMock.mockResolvedValue({
                major: 1,
                minor: 9,
                patch: 9,
            })

            const error = await open()
                .assertCanSignMessage?.()
                .catch((e: unknown) => e)

            expect(error).toBeInstanceOf(LedgerAppOutdatedError)
            expect((error as LedgerAppOutdatedError).requiredVersion).toEqual({
                major: 2,
                minor: 0,
                patch: 0,
            })
            expect(algorandSignDataMock).not.toHaveBeenCalled()
        })

        test('assertCanSignMessage accepts 2.0.0', async () => {
            await expect(open().assertCanSignMessage?.()).resolves.toBe(
                undefined,
            )
        })

        test('assertCanSignMessage classifies a failed version read', async () => {
            algorandGetVersionMock.mockRejectedValue({ returnCode: 0x6e00 })

            await expect(
                open().assertCanSignMessage?.(),
            ).rejects.toBeInstanceOf(LedgerAppNotOpenError)
        })

        test("classifies the app's reject code as a user rejection", async () => {
            algorandSignDataMock.mockRejectedValue({ returnCode: 0x6986 })

            await expect(open().signMessage(0, payload)).rejects.toBeInstanceOf(
                LedgerUserRejectedError,
            )
        })

        test('throws LedgerSigningError on an empty signature', async () => {
            algorandSignDataMock.mockResolvedValue({
                signature: new Uint8Array(0),
            })

            await expect(open().signMessage(0, payload)).rejects.toBeInstanceOf(
                LedgerSigningError,
            )
        })

        test('refuses a payload that is not an Algorand Ledger message, without retry and without touching the device', async () => {
            const error = await open()
                .signMessage(0, new Uint8Array([1, 2, 3]))
                .catch((e: unknown) => e)

            expect(error).toBeInstanceOf(InvalidSignableDataError)
            expect((error as InvalidSignableDataError).metadata.retryable).toBe(
                false,
            )
            expect(algorandGetVersionMock).not.toHaveBeenCalled()
            expect(algorandSignDataMock).not.toHaveBeenCalled()
        })
    })

    test('disconnect closes the underlying transport', async () => {
        closeMock.mockResolvedValue(undefined)

        await open().disconnect()

        expect(closeMock).toHaveBeenCalled()
    })
})
