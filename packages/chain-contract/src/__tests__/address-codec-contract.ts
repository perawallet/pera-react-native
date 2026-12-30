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
import type { AddressCodec } from '../contracts/address-codec'
import type { DeriveOpts, PaymentUriOpts } from '../models/domain'
import type { NetworkId } from '../models/identity'

export interface AddressCodecContractFixtures {
    publicKey: Uint8Array
    deriveOpts: DeriveOpts
    /** Spellings of one address that must compare equal, e.g. case or checksum variants. */
    equivalentSpellings?: readonly [string, string, ...string[]]
    /** Two different valid addresses whose `truncate` forms read alike. */
    lookAlikePair: readonly [string, string]
    /**
     * Two different valid addresses that share each shown end except its
     * innermost character, so their `truncate` forms differ.
     */
    nearMissPair: readonly [string, string]
    invalid: readonly string[]
    /** Invalid input at or near full length, such as an address a character short. */
    malformed: readonly string[]
    /** The start of an address, as typed while searching. */
    partial: readonly string[]
    /** Input a name or account search means, which must not read as an address. */
    notAddressShaped: readonly string[]
    /** A payment URI of another scheme, which the codec must decline. */
    foreignUri: string
    paymentUriOpts: PaymentUriOpts
    /** Every network the chain declares; addresses and payment URIs round-trip on each. */
    networkIds: readonly NetworkId[]
}

/** Every chain package runs this against its own codec. */
export const addressCodecContractTests = (
    makeCodec: () => AddressCodec,
    fixtures: AddressCodecContractFixtures,
): void => {
    const derive = (codec: AddressCodec) =>
        codec.fromPublicKey(fixtures.publicKey, fixtures.deriveOpts)

    describe(`AddressCodec contract: ${makeCodec().chainId}`, () => {
        it('derives the same valid address from the same public key', () => {
            const codec = makeCodec()

            const address = derive(codec)

            expect(derive(codec)).toBe(address)
            expect(codec.isValid(address, fixtures.deriveOpts.networkId)).toBe(
                true,
            )
        })

        it('normalizes idempotently to a valid address', () => {
            const codec = makeCodec()
            const spellings = fixtures.equivalentSpellings ?? [derive(codec)]

            for (const spelling of spellings) {
                const normalized = codec.normalize(spelling)
                expect(codec.normalize(normalized)).toBe(normalized)
                expect(codec.isValid(normalized)).toBe(true)
            }
        })

        it('normalizes every spelling of an address to the same one', () => {
            const codec = makeCodec()
            const spellings = fixtures.equivalentSpellings ?? [derive(codec)]

            const normalized = spellings.map(spelling =>
                codec.normalize(spelling),
            )

            expect(new Set(normalized).size).toBe(1)
        })

        it('normalizes input not shaped like its addresses to itself', () => {
            const codec = makeCodec()

            for (const input of [
                '',
                ...fixtures.notAddressShaped,
                fixtures.foreignUri,
            ]) {
                expect(codec.normalize(input)).toBe(input)
            }
        })

        it('compares addresses reflexively and symmetrically', () => {
            const codec = makeCodec()
            const spellings = fixtures.equivalentSpellings ?? [derive(codec)]

            for (const a of spellings) {
                for (const b of spellings) {
                    expect(codec.areEqual(a, b)).toBe(true)
                    expect(codec.areEqual(b, a)).toBe(true)
                }
            }
        })

        it('truncates an address to a shorter form that keeps its ends', () => {
            const codec = makeCodec()
            const address = derive(codec)

            const truncated = codec.truncate(address)

            expect(truncated.length).toBeLessThan(address.length)
            const [head, tail] = truncated.split('...')
            expect(address.startsWith(head)).toBe(true)
            expect(address.endsWith(tail)).toBe(true)
        })

        it('finds a look-alike pair resembling each other both ways', () => {
            const codec = makeCodec()
            const [a, b] = fixtures.lookAlikePair

            expect(codec.isValid(a)).toBe(true)
            expect(codec.isValid(b)).toBe(true)
            expect(codec.resembles(a, b)).toBe(true)
            expect(codec.resembles(b, a)).toBe(true)
        })

        it('takes an address one character short of the shown ends for a look-alike', () => {
            const codec = makeCodec()
            const [a, b] = fixtures.nearMissPair

            expect(codec.isValid(a)).toBe(true)
            expect(codec.isValid(b)).toBe(true)
            expect(codec.truncate(a)).not.toBe(codec.truncate(b))
            const [head, tail] = codec.truncate(a).toLowerCase().split('...')
            const other = b.toLowerCase()
            expect(other.startsWith(head.slice(0, -1))).toBe(true)
            expect(other.endsWith(tail.slice(1))).toBe(true)
            expect(codec.resembles(a, b)).toBe(true)
            expect(codec.resembles(b, a)).toBe(true)
        })

        it('never takes an address, or another spelling of it, for a look-alike', () => {
            const codec = makeCodec()
            const spellings = fixtures.equivalentSpellings ?? [derive(codec)]

            for (const a of spellings) {
                for (const b of spellings) {
                    expect(codec.resembles(a, b)).toBe(false)
                }
            }
        })

        it('does not take addresses that read differently for look-alikes', () => {
            const codec = makeCodec()
            const [lookAlike] = fixtures.lookAlikePair

            expect(codec.resembles(lookAlike, derive(codec))).toBe(false)
        })

        it('rejects the empty string and every invalid fixture', () => {
            const codec = makeCodec()

            for (const address of ['', ...fixtures.invalid]) {
                expect(codec.isValid(address)).toBe(false)
            }
        })

        it('reads a valid address and near-full-length malformed input as complete', () => {
            const codec = makeCodec()

            expect(codec.addressShape(derive(codec))).toBe('complete')
            for (const input of fixtures.malformed) {
                expect(codec.isValid(input)).toBe(false)
                expect(codec.addressShape(input)).toBe('complete')
            }
        })

        it('reads the start of an address as partial', () => {
            const codec = makeCodec()

            for (const input of fixtures.partial) {
                expect(codec.addressShape(input)).toBe('partial')
            }
        })

        it('does not read names or search terms as an address', () => {
            const codec = makeCodec()

            for (const input of ['', ...fixtures.notAddressShaped]) {
                expect(codec.addressShape(input)).toBe('none')
            }
        })

        it('parses its own payment URI back to the same address and options', () => {
            const codec = makeCodec()
            const address = derive(codec)

            const parsed = codec.parsePaymentUri(
                codec.toPaymentUri(address, fixtures.paymentUriOpts),
            )

            expect(parsed).toBeDefined()
            const { address: parsedAddress, amount, ...rest } = parsed!
            const { amount: expectedAmount, ...expectedRest } =
                fixtures.paymentUriOpts
            expect(codec.areEqual(parsedAddress, address)).toBe(true)
            expect(amount?.toString()).toBe(expectedAmount?.toString())
            expect(rest).toEqual(expectedRest)
        })

        it('parses a bare payment URI to the address alone', () => {
            const codec = makeCodec()
            const address = derive(codec)

            const parsed = codec.parsePaymentUri(codec.toPaymentUri(address))

            expect(parsed && codec.areEqual(parsed.address, address)).toBe(true)
            expect(parsed?.amount).toBeUndefined()
        })

        it.each(fixtures.networkIds)(
            'round-trips an address and its payment URI on %s',
            networkId => {
                const codec = makeCodec()
                const address = codec.fromPublicKey(fixtures.publicKey, {
                    ...fixtures.deriveOpts,
                    networkId,
                })

                expect(codec.isValid(address, networkId)).toBe(true)

                const bare = codec.parsePaymentUri(codec.toPaymentUri(address))
                expect(bare && codec.areEqual(bare.address, address)).toBe(true)
                expect(bare?.amount).toBeUndefined()

                const opts = { ...fixtures.paymentUriOpts, networkId }
                const parsed = codec.parsePaymentUri(
                    codec.toPaymentUri(address, opts),
                )

                expect(parsed).toBeDefined()
                const {
                    address: parsedAddress,
                    amount,
                    // Unset on a chain whose URIs carry no network.
                    networkId: parsedNetworkId = networkId,
                    ...rest
                } = parsed!
                const {
                    amount: expectedAmount,
                    networkId: expectedNetworkId,
                    ...expectedRest
                } = opts
                expect(codec.areEqual(parsedAddress, address)).toBe(true)
                expect(amount?.toString()).toBe(expectedAmount?.toString())
                expect(parsedNetworkId).toBe(expectedNetworkId)
                expect(rest).toEqual(expectedRest)
            },
        )

        it('declines a payment URI of another scheme', () => {
            expect(
                makeCodec().parsePaymentUri(fixtures.foreignUri),
            ).toBeUndefined()
        })
    })
}
