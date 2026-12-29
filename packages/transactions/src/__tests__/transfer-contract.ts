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
import { Decimal } from 'decimal.js'
import {
    type AssetOptInIntent,
    type BuildContext,
    type ChainId,
    type FeePreset,
    type TransferIntent,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    SpendableBalanceInput,
    TransferChainAdapter,
} from '../transfer-adapter'

export interface TransferContractFixtures {
    /** On the adapter's chain. */
    context: BuildContext
    /** Moves the chain's native asset between two different addresses. */
    nativeTransfer: TransferIntent
    /** Set when the chain has tokens. */
    tokenTransfer?: TransferIntent
    /** Set if and only if the chain requires an opt-in before holding an asset. */
    assetOptIn?: AssetOptInIntent
    /** The chain's all-zero address, which nobody controls. */
    zeroAddress: string
    spendable: {
        /** Holds `nativeBalance` of the native asset once `arrange()` has run. */
        account: WalletAccount
        /** Base units of the native asset. */
        nativeBalance: Decimal
        /** Base units of the native asset. */
        fee: Decimal
        /** False on a chain that holds nothing back, where MAX is exactly the balance less the fee. */
        hasReserve: boolean
    }
    /** The chain descriptor's `protocol.supportsReplacement`. */
    supportsReplacement: boolean
    /** The chain descriptor's `protocol.canChooseFeePreset`. When set, `arrange()` prices the presets apart. */
    canChooseFeePreset: boolean
    /** The chain descriptor's `protocol.signsMaxFee`. */
    signsMaxFee: boolean
    /** Installs the node handlers and synced state each test needs. */
    arrange(): void
}

/** Every chain package runs this against its own transfer adapter. */
export const transferContractTests = (
    makeAdapter: () => TransferChainAdapter,
    fixtures: TransferContractFixtures,
): void => {
    const { context, nativeTransfer, spendable } = fixtures
    const spendableInput: SpendableBalanceInput = {
        account: spendable.account,
        asset: nativeTransfer.assetRef,
        scope: context.scope,
        fee: spendable.fee,
    }
    const foreignContext: BuildContext = {
        ...context,
        scope: {
            ...context.scope,
            chainId: 'not-this-chain' as ChainId,
        },
    }

    const summaryOf = async (intent: TransferIntent | AssetOptInIntent) => {
        const built = await makeAdapter().build(intent, context)
        expect(built.length).toBeGreaterThan(0)
        return built.map(
            (transaction: UnsignedTransaction) => transaction.summary,
        )
    }

    describe(`TransferChainAdapter contract: ${makeAdapter().chainId}`, () => {
        beforeEach(() => {
            fixtures.arrange()
        })

        it('re-prices pending transactions exactly when its chain supports replacement', () => {
            expect(typeof makeAdapter().buildReplacement === 'function').toBe(
                fixtures.supportsReplacement,
            )
        })

        it('tells its zero address apart from a real one', () => {
            const adapter = makeAdapter()

            expect(adapter.isZeroAddress(fixtures.zeroAddress)).toBe(true)
            expect(adapter.isZeroAddress(nativeTransfer.from)).toBe(false)
            expect(adapter.isZeroAddress(nativeTransfer.to)).toBe(false)
        })

        it("builds for its own chain's scopes", () => {
            expect(makeAdapter().chainId).toBe(context.scope.chainId)
        })

        it('builds a native transfer for the context scope, summarised as an outgoing transfer', async () => {
            const built = await makeAdapter().build(nativeTransfer, context)

            expect(built.length).toBeGreaterThan(0)
            for (const transaction of built) {
                expect(transaction.scope).toEqual(context.scope)
            }
            const transfer = built
                .map(transaction => transaction.summary)
                .find(summary => summary.kind === 'transfer')
            expect(transfer).toMatchObject({
                direction: 'out',
                counterparty: nativeTransfer.to,
                amount: { assetRef: nativeTransfer.assetRef },
            })
            expect(transfer?.amount?.value.equals(nativeTransfer.amount)).toBe(
                true,
            )
        })

        if (fixtures.tokenTransfer) {
            const tokenTransfer = fixtures.tokenTransfer

            it('summarises a token transfer with the token it moves', async () => {
                const summaries = await summaryOf(tokenTransfer)

                expect(summaries).toContainEqual(
                    expect.objectContaining({
                        kind: 'token-transfer',
                        amount: expect.objectContaining({
                            assetRef: tokenTransfer.assetRef,
                        }),
                    }),
                )
            })
        }

        if (fixtures.assetOptIn) {
            const assetOptIn = fixtures.assetOptIn

            it('builds an asset opt-in that moves nothing', async () => {
                const summaries = await summaryOf(assetOptIn)

                expect(summaries).toContainEqual(
                    expect.objectContaining({
                        icon: 'opt-in',
                        direction: 'none',
                    }),
                )
            })
        } else {
            // Matched by shape, not class: a chain package may load the error
            // from transactions' build while this suite loads it from source.
            it('refuses an asset opt-in it has no use for', async () => {
                await expect(
                    makeAdapter().build(
                        {
                            kind: 'asset-opt-in',
                            account: nativeTransfer.from,
                            assetRef: nativeTransfer.assetRef,
                        },
                        context,
                    ),
                ).rejects.toMatchObject({
                    name: 'UnsupportedTransactionIntentError',
                })
            })
        }

        const estimateFee = () =>
            makeAdapter().getFeeEstimate(nativeTransfer, context)

        it('offers fee presets in the native asset, one of them the default', async () => {
            const { assetRef, presets, defaultPresetId } = await estimateFee()

            expect(assetRef).toEqual(nativeTransfer.assetRef)
            const ids = presets.map(preset => preset.id)
            expect(new Set(ids).size).toBe(ids.length)
            expect(ids).toContain(defaultPresetId)
        })

        it('prices each preset at a whole, positive amount, cheapest first', async () => {
            const { presets } = await estimateFee()

            for (const [index, preset] of presets.entries()) {
                expect(preset.amount.isInteger()).toBe(true)
                expect(preset.amount.gt(0)).toBe(true)
                if (index > 0) {
                    expect(preset.amount.gte(presets[index - 1].amount)).toBe(
                        true,
                    )
                }
                const maxAmount = preset.maxAmount ?? preset.amount
                expect(maxAmount.isInteger()).toBe(true)
                expect(maxAmount.gte(preset.amount)).toBe(true)
            }
        })

        it('describes only waits, rates and parts that can be shown as they are', async () => {
            const { presets } = await estimateFee()
            const isWholeFromOne = (seconds: number) =>
                Number.isInteger(seconds) && seconds >= 1
            const sumOf = (parts: NonNullable<FeePreset['parts']>) =>
                parts.reduce(
                    (sum, part) => sum.plus(part.amount),
                    new Decimal(0),
                )

            for (const preset of presets) {
                const { amount, estimatedWaitSeconds, rate, parts } = preset
                expect(isWholeFromOne(estimatedWaitSeconds ?? 1)).toBe(true)
                expect(rate?.value.gt(0) ?? true).toBe(true)
                expect(rate?.unit ?? 'unit').toMatch(/\S/)
                expect((parts ? sumOf(parts) : amount).equals(amount)).toBe(
                    true,
                )
            }
        })

        if (fixtures.canChooseFeePreset) {
            it('gives a sender who can choose more than one preset', async () => {
                const { presets } = await estimateFee()

                expect(presets.length).toBeGreaterThan(1)
            })
        }

        if (fixtures.signsMaxFee) {
            // Without it MAX holds back only the expected cost, less than what gets signed.
            it('gives the most each preset can be charged when the signed fee is a ceiling', async () => {
                const { presets } = await estimateFee()

                for (const preset of presets) {
                    expect(preset.maxAmount).toBeDefined()
                }
            })
        }

        it.each([undefined, 'not-a-preset'])(
            'builds the default preset for the preset id %s',
            async feePresetId => {
                const { defaultPresetId } = await estimateFee()
                const asDefault = await makeAdapter().build(nativeTransfer, {
                    ...context,
                    feePresetId: defaultPresetId,
                })

                const built = await makeAdapter().build(nativeTransfer, {
                    ...context,
                    feePresetId,
                })

                expect(built).toEqual(asDefault)
            },
        )

        it("refuses another chain's scope", async () => {
            await expect(
                makeAdapter().build(nativeTransfer, foreignContext),
            ).rejects.toThrow()
            await expect(
                makeAdapter().getFeeEstimate(nativeTransfer, foreignContext),
            ).rejects.toThrow()
        })

        it('refuses an asset from another chain', async () => {
            await expect(
                makeAdapter().build(
                    {
                        ...nativeTransfer,
                        assetRef: {
                            ...nativeTransfer.assetRef,
                            chainId: 'not-this-chain' as ChainId,
                        },
                    },
                    context,
                ),
            ).rejects.toThrow()
        })

        it('never offers more of the native asset than the balance less the fee', async () => {
            const result = await makeAdapter().spendableBalance(spendableInput)

            expect(result.balance.equals(spendable.nativeBalance)).toBe(true)
            expect(result.max.isInteger()).toBe(true)
            expect(result.max.gte(0)).toBe(true)
            expect(
                result.max.lte(spendable.nativeBalance.sub(spendable.fee)),
            ).toBe(true)
            expect(result.reserved.gte(0)).toBe(true)
        })

        it('never offers more of the native asset while an earlier send is in flight', async () => {
            const adapter = makeAdapter()
            const idle = await adapter.spendableBalance(spendableInput)

            const result = await adapter.spendableBalance({
                ...spendableInput,
                inFlight: [
                    {
                        // Past any synced sequence number, so it reads as unmined.
                        nonce: Number.MAX_SAFE_INTEGER,
                        outflows: [
                            {
                                assetRef: spendableInput.asset,
                                value: spendable.nativeBalance,
                            },
                        ],
                        maxFee: spendable.fee,
                    },
                ],
            })

            expect(result.max.gte(0)).toBe(true)
            expect(result.max.lte(idle.max)).toBe(true)
            expect(result.reserved.gte(idle.reserved)).toBe(true)
        })

        it("refuses to price another chain's scope", async () => {
            await expect(
                makeAdapter().spendableBalance({
                    ...spendableInput,
                    scope: foreignContext.scope,
                }),
            ).rejects.toThrow()
        })

        if (!spendable.hasReserve) {
            it('holds nothing back: MAX is the balance less the fee, with no close-out', async () => {
                const result =
                    await makeAdapter().spendableBalance(spendableInput)

                expect(
                    result.max.equals(
                        spendable.nativeBalance.sub(spendable.fee),
                    ),
                ).toBe(true)
                expect(result.reserved.isZero()).toBe(true)
                expect(result.reserveNotice).toBeUndefined()
                expect(result.emptyAccount).toBeUndefined()
                expect(
                    makeAdapter().holdingReserve?.(context.scope),
                ).toBeUndefined()
            })

            it('has no recipient rule', async () => {
                const warning = await makeAdapter().recipientWarning?.({
                    recipient: nativeTransfer.to,
                    asset: nativeTransfer.assetRef,
                    amount: nativeTransfer.amount,
                    scope: context.scope,
                })

                expect(warning).toBeUndefined()
            })
        }

        if (makeAdapter().addressPoisoning) {
            it('screens recipients with a positive whole look-alike threshold and a non-negative dust ceiling', () => {
                const rules = makeAdapter().addressPoisoning?.()

                expect(Number.isInteger(rules?.lookalikeMatchedChars)).toBe(
                    true,
                )
                expect(rules?.lookalikeMatchedChars).toBeGreaterThan(0)
                expect(rules?.dustCeiling.isNegative()).toBe(false)
            })
        }

        it.each([new Decimal(-1), new Decimal('0.5')])(
            'refuses %s base units rather than rounding it',
            async amount => {
                await expect(
                    makeAdapter().build({ ...nativeTransfer, amount }, context),
                ).rejects.toThrow()
            },
        )
    })
}
