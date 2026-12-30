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

import { expect } from 'vitest'

import type {
    AddressedAccount,
    ConformanceFixtures,
    KeyKindFixture,
    TransferDeclaration,
    TransferFixtures,
} from './fixtures'

export type ConformanceCase = { title: string; run: () => Promise<void> }

const DERIVATION_INDEXES = [0, 1, 5, 7]
const BALANCE_INDEX = 7

const addressCases = <W, A extends AddressedAccount, U>(
    fixtures: ConformanceFixtures<W, A, U>,
    kind: KeyKindFixture<W, A, U>,
): ConformanceCase[] => [
    {
        title: `${kind.name}: derives the address another implementation derives`,
        run: async () => {
            const wallet = await fixtures.openWallet()
            for (const keyIndex of DERIVATION_INDEXES) {
                const account = await kind.createAccount(wallet, keyIndex)

                expect(account.address).toBe(
                    await kind.independentAddressOf(account, keyIndex),
                )
            }
        },
    },
    ...kind.vectors.map(vector => ({
        title: `${kind.name}: reproduces ${vector.name}`,
        run: async () => {
            const wallet = await fixtures.openWallet()

            expect(await vector.deriveAddress(wallet)).toBe(vector.address)
        },
    })),
    {
        title: `${kind.name}: reads the balance credited to the independently derived address`,
        run: async () => {
            const wallet = await fixtures.openWallet()
            const account = await kind.createAccount(wallet, BALANCE_INDEX)

            await fixtures.fund(
                wallet,
                await kind.independentAddressOf(account, BALANCE_INDEX),
                fixtures.creditedAmount,
            )

            expect(
                await fixtures.readNativeBalance(wallet, account.address),
            ).toBe(fixtures.creditedAmount)
        },
    },
]

const sendsOf = <W, A extends AddressedAccount, U>(
    fixtures: ConformanceFixtures<W, A, U>,
    transfers: TransferFixtures<W, A, U>,
    kind: KeyKindFixture<W, A, U>,
) => {
    const openFunded = async () => {
        const wallet = await fixtures.openWallet()
        const sender = await kind.createAccount(wallet, 0)
        await fixtures.fund(wallet, sender.address, transfers.funding)
        return { wallet, sender }
    }

    const send = async (
        wallet: W,
        sender: A,
        declared: TransferDeclaration,
        checkSigned?: (unsigned: U, signedBytes: Uint8Array) => Promise<void>,
    ) => {
        const unsigned = await transfers.buildTransfer(wallet, sender, declared)
        const signedBytes = await transfers.sign(wallet, sender, unsigned)
        await checkSigned?.(unsigned, signedBytes)
        const senderBalanceBefore = await fixtures.readNativeBalance(
            wallet,
            sender.address,
        )
        const txId = await transfers.submitAndConfirm(wallet, signedBytes)
        await transfers.expectConfirmedAsDeclared(wallet, {
            sender,
            declared,
            unsigned,
            signedBytes,
            txId,
            senderBalanceBefore,
        })
        return { senderBalanceBefore }
    }

    const sendNative = async (
        amount: bigint,
        checkSigned?: (
            sender: A,
            unsigned: U,
            signedBytes: Uint8Array,
        ) => Promise<void>,
    ): Promise<void> => {
        const { wallet, sender } = await openFunded()
        const recipient = await kind.createAccount(wallet, 1)
        const balanceOfRecipient = () =>
            fixtures.readNativeBalance(wallet, recipient.address)
        const before = await balanceOfRecipient()

        await send(
            wallet,
            sender,
            {
                from: sender.address,
                to: recipient.address,
                assetRef: fixtures.nativeAsset,
                amount,
            },
            checkSigned &&
                ((unsigned, signedBytes) =>
                    checkSigned(sender, unsigned, signedBytes)),
        )

        expect((await balanceOfRecipient()) - before).toBe(amount)
    }

    return { openFunded, send, sendNative }
}

const transferCases = <W, A extends AddressedAccount, U>(
    fixtures: ConformanceFixtures<W, A, U>,
    transfers: TransferFixtures<W, A, U>,
): ConformanceCase[] => {
    const [first] = fixtures.keyKinds
    const [, ...furtherAmounts] = transfers.nativeAmounts
    const { openFunded, send, sendNative } = sendsOf(fixtures, transfers, first)

    return [
        ...furtherAmounts.map(({ name, amount }) => ({
            title: `sends ${name} exactly`,
            run: () => sendNative(amount),
        })),
        {
            title: 'sends to itself, losing only the fee',
            run: async () => {
                const { wallet, sender } = await openFunded()
                const amount = transfers.funding / 2n

                const { senderBalanceBefore } = await send(wallet, sender, {
                    from: sender.address,
                    to: sender.address,
                    assetRef: fixtures.nativeAsset,
                    amount,
                })
                const lost =
                    senderBalanceBefore -
                    (await fixtures.readNativeBalance(wallet, sender.address))

                expect(lost).toBeGreaterThan(0n)
                expect(lost).toBeLessThan(amount)
            },
        },
        ...transfers.tokens.map(token => ({
            title: `sends ${token.name} exactly`,
            run: async () => {
                const { wallet, sender } = await openFunded()
                const recipient = await first.createAccount(wallet, 1)
                const assetRef = await token.issue(
                    wallet,
                    sender,
                    recipient,
                    token.amount,
                )
                const holdingOf = ({ address }: A) =>
                    transfers.readTokenBalance(wallet, address, assetRef)
                const senderBefore = await holdingOf(sender)
                const recipientBefore = await holdingOf(recipient)

                await send(wallet, sender, {
                    from: sender.address,
                    to: recipient.address,
                    assetRef,
                    amount: token.amount,
                })

                expect((await holdingOf(recipient)) - recipientBefore).toBe(
                    token.amount,
                )
                expect(senderBefore - (await holdingOf(sender))).toBe(
                    token.amount,
                )
            },
        })),
    ]
}

const nativeTransferCase = <W, A extends AddressedAccount, U>(
    fixtures: ConformanceFixtures<W, A, U>,
    transfers: TransferFixtures<W, A, U>,
    kind: KeyKindFixture<W, A, U>,
): ConformanceCase => {
    const { signIndependently } = kind
    const [{ amount }] = transfers.nativeAmounts
    const { sendNative } = sendsOf(fixtures, transfers, kind)

    return {
        title: signIndependently
            ? `${kind.name}: signs a native transfer as an independent signer does, and the node confirms it`
            : `${kind.name}: signs a native transfer the node confirms, with no independent signer to compare`,
        run: () =>
            sendNative(
                amount,
                signIndependently
                    ? async (sender, unsigned, signedBytes) => {
                          expect(signedBytes).toEqual(
                              await signIndependently(sender, unsigned),
                          )
                      }
                    : undefined,
            ),
    }
}

export const conformanceCases = <W, A extends AddressedAccount, U>(
    fixtures: ConformanceFixtures<W, A, U>,
): ConformanceCase[] => {
    const { name, keyKinds, transfers } = fixtures
    // An empty suite would pass.
    if (keyKinds.length === 0) {
        throw new Error(`${name}: there are no key kinds to check`)
    }
    if (transfers && transfers.nativeAmounts.length === 0) {
        throw new Error(`${name}: transfers need at least one native amount`)
    }

    return [
        ...keyKinds.flatMap(kind => [
            ...addressCases(fixtures, kind),
            ...(transfers
                ? [nativeTransferCase(fixtures, transfers, kind)]
                : []),
        ]),
        ...(transfers ? transferCases(fixtures, transfers) : []),
    ]
}
