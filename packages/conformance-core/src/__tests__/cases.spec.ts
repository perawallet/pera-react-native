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

import { conformanceCases } from '../cases'
import type { ConformanceFixtures } from '../fixtures'
import { fixtureChainConformance, type NodeFaults } from './fixture-chain'

type Fixtures = ReturnType<typeof fixtureChainConformance>
type KeyKind = Fixtures['keyKinds'][number]
type Transfers = NonNullable<Fixtures['transfers']>

const DERIVES = 'plain key: derives the address another implementation derives'
const VECTOR = 'plain key: reproduces the RFC 8032 test key'
const BALANCE =
    'plain key: reads the balance credited to the independently derived address'
const SIGNS =
    'plain key: signs a native transfer as an independent signer does, and the node confirms it'
const SIGNS_ALONE =
    'plain key: signs a native transfer the node confirms, with no independent signer to compare'
const LARGE = 'sends an amount above 2^53 exactly'
const SELF = 'sends to itself, losing only the fee'
const TOKEN = 'sends the fixture token exactly'
const SENDS = [SIGNS, LARGE, SELF, TOKEN]

const WRONG_ADDRESS = `fx${'0'.repeat(40)}`
// The assertion message cuts long strings short.
const EXPECTED_WRONG_ADDRESS = /to be 'fx0000/

const titlesOf = <W, A extends { address: string }, U>(
    fixtures: ConformanceFixtures<W, A, U>,
): string[] => conformanceCases(fixtures).map(({ title }) => title)

const run = async (fixtures: Fixtures, title: string): Promise<void> => {
    const found = conformanceCases(fixtures).find(c => c.title === title)
    if (!found) throw new Error(`no case titled ${title}`)
    await found.run()
}

const withKeyKind = (
    patch: Partial<KeyKind>,
    fixtures: Fixtures = fixtureChainConformance(),
): Fixtures => ({
    ...fixtures,
    keyKinds: [{ ...fixtures.keyKinds[0], ...patch }],
})

const withTransfers = (
    patch: Partial<Transfers>,
    fixtures: Fixtures = fixtureChainConformance(),
): Fixtures => ({
    ...fixtures,
    transfers: { ...fixtures.transfers!, ...patch },
})

// Without the fixture's own check, only the case's assertions can fail.
const onBrokenNode = (faults: NodeFaults): Fixtures =>
    withTransfers(
        { expectConfirmedAsDeclared: async () => {} },
        fixtureChainConformance(faults),
    )

const wrongAt = (index: number): Fixtures => {
    const { keyKinds } = fixtureChainConformance()
    return withKeyKind({
        independentAddressOf: async (account, keyIndex) =>
            keyIndex === index
                ? WRONG_ADDRESS
                : keyKinds[0].independentAddressOf(account, keyIndex),
    })
}

describe('conformanceCases', () => {
    it('lists every case for a chain that can send', () => {
        expect(titlesOf(fixtureChainConformance())).toEqual([
            DERIVES,
            VECTOR,
            BALANCE,
            SIGNS,
            LARGE,
            SELF,
            TOKEN,
        ])
    })

    it('says so when there is no independent signer to compare with', async () => {
        const fixtures = withKeyKind({ signIndependently: null })

        expect(titlesOf(fixtures)).toContain(SIGNS_ALONE)
        expect(titlesOf(fixtures)).not.toContain(SIGNS)
        await expect(run(fixtures, SIGNS_ALONE)).resolves.toBeUndefined()
    })

    it('keeps the address and balance cases for a chain that cannot send yet', () => {
        const fixtures = { ...fixtureChainConformance(), transfers: null }

        expect(titlesOf(fixtures)).toEqual([DERIVES, VECTOR, BALANCE])
    })

    it('refuses fixtures that would leave nothing to check', () => {
        expect(() =>
            conformanceCases({ ...fixtureChainConformance(), keyKinds: [] }),
        ).toThrow(/no key kinds/)
        expect(() =>
            conformanceCases(withTransfers({ nativeAmounts: [] })),
        ).toThrow(/at least one native amount/)
    })
})

describe('each case fails on the fault it guards against', () => {
    it.each([0, 1, 5, 7])(
        'an address that differs at key index %i',
        async index => {
            await expect(run(wrongAt(index), DERIVES)).rejects.toThrow(
                EXPECTED_WRONG_ADDRESS,
            )
        },
    )

    it('a known answer the app does not reproduce', async () => {
        const [vector] = fixtureChainConformance().keyKinds[0].vectors
        const fixtures = withKeyKind({
            vectors: [{ ...vector, address: WRONG_ADDRESS }],
        })

        await expect(run(fixtures, VECTOR)).rejects.toThrow(
            EXPECTED_WRONG_ADDRESS,
        )
    })

    it('a balance read from another account', async () => {
        const base = fixtureChainConformance()
        const fixtures: Fixtures = {
            ...base,
            readNativeBalance: wallet =>
                base.readNativeBalance(wallet, WRONG_ADDRESS),
        }

        await expect(run(fixtures, BALANCE)).rejects.toThrow(
            /expected 0n to be 123456n/,
        )
    })

    it('a credit that went somewhere else than key index 7 derives', async () => {
        await expect(run(wrongAt(7), BALANCE)).rejects.toThrow(
            /expected 0n to be 123456n/,
        )
    })

    it('a transfer not as declared, with no independent signer', async () => {
        const fixtures = withKeyKind(
            { signIndependently: null },
            withTransfers({
                expectConfirmedAsDeclared: async () => {
                    throw new Error('not as declared')
                },
            }),
        )

        await expect(run(fixtures, SIGNS_ALONE)).rejects.toThrow(
            'not as declared',
        )
    })

    it('a recipient credited one unit short, with no independent signer', async () => {
        const fixtures = withKeyKind(
            { signIndependently: null },
            onBrokenNode({ credit: amount => amount - 1n }),
        )

        await expect(run(fixtures, SIGNS_ALONE)).rejects.toThrow(
            /expected 249n to be 250n/,
        )
    })

    it('a signature that differs from the independent one', async () => {
        const fixtures = withKeyKind({
            signIndependently: async () => new Uint8Array([1]),
        })

        await expect(run(fixtures, SIGNS)).rejects.toThrow(/to deeply equal/)
    })

    it.each(SENDS)(
        'a transfer the fixture finds is not as declared: %s',
        async title => {
            const fixtures = withTransfers({
                expectConfirmedAsDeclared: async () => {
                    throw new Error('not as declared')
                },
            })

            await expect(run(fixtures, title)).rejects.toThrow(
                'not as declared',
            )
        },
    )

    it.each([
        [SIGNS, /expected 249n to be 250n/],
        [LARGE, /expected 9007199254740992n to be 9007199254740993n/],
        [TOKEN, /expected 399n to be 400n/],
    ])('a recipient credited one unit short: %s', async (title, message) => {
        const fixtures = onBrokenNode({ credit: amount => amount - 1n })

        await expect(run(fixtures, title)).rejects.toThrow(message)
    })

    it('a sender debited more token units than it sent', async () => {
        const fixtures = onBrokenNode({ debit: amount => amount + 1n })

        await expect(run(fixtures, TOKEN)).rejects.toThrow(
            /expected 401n to be 400n/,
        )
    })

    it('a self-send that loses the amount', async () => {
        const fixtures = onBrokenNode({ credit: () => 0n })

        await expect(run(fixtures, SELF)).rejects.toThrow(/to be less than/)
    })

    it('a self-send that loses nothing, so paid no fee', async () => {
        const fixtures = onBrokenNode({ fee: 0n })

        await expect(run(fixtures, SELF)).rejects.toThrow(/to be greater than/)
    })

    it('a transaction the node takes but never confirms', async () => {
        const fixtures = fixtureChainConformance({ isNeverConfirming: true })

        await expect(run(fixtures, SIGNS)).rejects.toThrow(/is not confirmed/)
    })
})
