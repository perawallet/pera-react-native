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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    getAddress,
    hashTypedData,
    maxUint160,
    maxUint256,
    maxUint48,
} from 'viem'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    createEvmMessageSignerAdapter,
    typedDataMessageRequest,
} from '../messages'
import {
    DAI_PERMIT_TYPED_DATA,
    EIP2612_PERMIT_TYPED_DATA,
    ERC721_PERMIT_TYPED_DATA,
    ETHEREUM_SIGNER_ACCOUNT,
    MAIL_TYPED_DATA,
    PERMIT2_BATCH_TRANSFER_FROM_TYPED_DATA,
    PERMIT2_BATCH_TYPED_DATA,
    PERMIT2_BATCH_WITNESS_TRANSFER_FROM_TYPED_DATA,
    PERMIT2_SINGLE_TYPED_DATA,
    PERMIT2_SINGLE_UNLIMITED_TYPED_DATA,
    PERMIT2_TRANSFER_FROM_TYPED_DATA,
    PERMIT2_WITNESS_TRANSFER_FROM_TYPED_DATA,
    PERMIT_NOW_MS,
    PERMIT_POSITIONS,
    PERMIT_SPENDER,
    PERMIT_FOR_ALL_TYPED_DATA,
    PERMIT_USDC,
    PERMIT_WETH,
    SENDER,
    TRANSFER_AUTHORIZATION_TYPED_DATA,
} from './fixtures'
import { ETHEREUM } from '../../__tests__/evm-chains'

const MAINNET: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const DAY_MS = 24 * 60 * 60 * 1000
const USDC = getAddress(PERMIT_USDC)
const UNBOUND_DOMAIN = [
    { name: 'name', type: 'string' },
    { name: 'version', type: 'string' },
    { name: 'chainId', type: 'uint256' },
]
const WETH = getAddress(PERMIT_WETH)

const describeTyped = (typedData: unknown) =>
    createEvmMessageSignerAdapter(ETHEREUM).describe(
        typedDataMessageRequest(MAINNET, SENDER, typedData),
    )

const asset = (assetId: string, amount?: string) => ({
    assetRef: { chainId: 'ethereum', assetId },
    ...(amount !== undefined && { amount: new Decimal(amount) }),
})

// A deep copy, so a vector can edit the fixture it starts from.
const edit = <T>(fixture: T, change: (copy: any) => void): T => {
    const copy = structuredClone(fixture)
    change(copy)
    return copy
}

describe('spend approval recognition', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(PERMIT_NOW_MS)
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('reads a PermitSingle and keeps the plain tree', () => {
        const summary = describeTyped(PERMIT2_SINGLE_TYPED_DATA)

        expect(summary.spendApproval).toEqual({
            spender: getAddress(PERMIT_SPENDER),
            allowances: [asset(USDC, '1000000')],
            deadline: 1769817600000,
            isLongLived: false,
        })
        expect(summary.tree?.map(node => node.label)).toEqual([
            'domain',
            'message',
        ])
    })

    it('names a well-known spender, such as the Uniswap Universal Router', () => {
        const typed = edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
            copy.message.spender = '0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85'
        })

        expect(describeTyped(typed).spendApproval?.knownSpender).toEqual({
            name: 'Uniswap Universal Router',
            projectDomain: 'uniswap.org',
        })
    })

    it('leaves knownSpender off a spender outside the registry', () => {
        expect(
            describeTyped(PERMIT2_SINGLE_TYPED_DATA).spendApproval,
        ).not.toHaveProperty('knownSpender')
    })

    it('leaves the amount off an unlimited PermitSingle', () => {
        const approval = describeTyped(
            PERMIT2_SINGLE_UNLIMITED_TYPED_DATA,
        ).spendApproval

        expect(approval?.allowances).toEqual([asset(USDC)])
        expect(approval?.allowances[0]).not.toHaveProperty('amount')
    })

    it('uses the signature deadline when a PermitSingle expiration is 0', () => {
        const typed = edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
            copy.message.details.expiration = '0'
            copy.message.sigDeadline = '1767312000'
        })

        const approval = describeTyped(typed).spendApproval

        expect(approval?.deadline).toBe(1767312000000)
        expect(approval).not.toHaveProperty('signature')
    })

    it('keeps a PermitSingle signature deadline apart from its expiration', () => {
        const typed = edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
            copy.message.sigDeadline = String(PERMIT_NOW_MS / 1000 + 1800)
        })

        expect(describeTyped(typed).spendApproval).toMatchObject({
            deadline: 1769817600000,
            signature: { deadline: PERMIT_NOW_MS + 1_800_000 },
        })
    })

    it('lists a PermitBatch in message order, ending at the latest expiration', () => {
        const approval = describeTyped(PERMIT2_BATCH_TYPED_DATA).spendApproval

        expect(approval?.allowances).toEqual([
            asset(USDC, '1000000'),
            asset(WETH, '1000000'),
        ])
        expect(approval?.deadline).toBe(1772409600000)
    })

    it('treats a PermitBatch with one never-expiring entry as never expiring', () => {
        const typed = edit(PERMIT2_BATCH_TYPED_DATA, copy => {
            copy.message.details[1].expiration = maxUint48.toString()
        })

        const approval = describeTyped(typed).spendApproval

        expect(approval).toBeDefined()
        expect(approval).not.toHaveProperty('deadline')
        expect(approval?.isLongLived).toBe(true)
    })

    it('reads a PermitTransferFrom, with hex amounts and unlimited as maxUint256', () => {
        const hex = edit(PERMIT2_TRANSFER_FROM_TYPED_DATA, copy => {
            copy.message.permitted.amount = '0xf4240'
        })
        const unlimited = edit(PERMIT2_TRANSFER_FROM_TYPED_DATA, copy => {
            copy.message.permitted.amount = maxUint256.toString()
        })

        expect(
            describeTyped(PERMIT2_TRANSFER_FROM_TYPED_DATA).spendApproval,
        ).toEqual({
            spender: getAddress(PERMIT_SPENDER),
            allowances: [asset(USDC, '1000000')],
            deadline: 1769817600000,
            isLongLived: false,
        })
        expect(describeTyped(hex).spendApproval?.allowances).toEqual([
            asset(USDC, '1000000'),
        ])
        expect(describeTyped(unlimited).spendApproval?.allowances).toEqual([
            asset(USDC),
        ])
    })

    it('reads a PermitBatchTransferFrom and rejects an empty batch', () => {
        const empty = edit(PERMIT2_BATCH_TRANSFER_FROM_TYPED_DATA, copy => {
            copy.message.permitted = []
        })

        expect(
            describeTyped(PERMIT2_BATCH_TRANSFER_FROM_TYPED_DATA).spendApproval
                ?.allowances,
        ).toEqual([asset(USDC, '1000000'), asset(WETH, '1000000')])
        expect(describeTyped(empty)).not.toHaveProperty('spendApproval')
    })

    it('rejects a PermitBatch with no details', () => {
        const empty = edit(PERMIT2_BATCH_TYPED_DATA, copy => {
            copy.message.details = []
        })

        expect(describeTyped(empty)).not.toHaveProperty('spendApproval')
    })

    it.each([
        [
            'PermitWitnessTransferFrom',
            PERMIT2_WITNESS_TRANSFER_FROM_TYPED_DATA,
            PERMIT2_TRANSFER_FROM_TYPED_DATA,
        ],
        [
            'PermitBatchWitnessTransferFrom',
            PERMIT2_BATCH_WITNESS_TRANSFER_FROM_TYPED_DATA,
            PERMIT2_BATCH_TRANSFER_FROM_TYPED_DATA,
        ],
    ])(
        'reads a %s like its plain twin and still shows the witness',
        (_name, witnessed, plain) => {
            const summary = describeTyped(witnessed)

            expect(summary.spendApproval).toEqual(
                describeTyped(plain).spendApproval,
            )
            const message = summary.tree?.find(node => node.label === 'message')
            expect(message).toMatchObject({
                children: expect.arrayContaining([
                    expect.objectContaining({ label: 'witness' }),
                ]),
            })
        },
    )

    it('gives a signature transfer no separate signature window: it is spent once, by its deadline', () => {
        expect(
            describeTyped(PERMIT2_TRANSFER_FROM_TYPED_DATA).spendApproval,
        ).not.toHaveProperty('signature')
    })

    it('reads an EIP-2612 Permit from the token that verifies it', () => {
        const asNumber = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.message.value = 1000000
        })
        const unlimited = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.message.value = maxUint256.toString()
        })

        expect(describeTyped(EIP2612_PERMIT_TYPED_DATA).spendApproval).toEqual({
            spender: getAddress(PERMIT_SPENDER),
            allowances: [asset(USDC, '1000000')],
            isLongLived: true,
            signature: { deadline: 1769817600000, isLongLived: false },
        })
        expect(describeTyped(asNumber).spendApproval?.allowances).toEqual([
            asset(USDC, '1000000'),
        ])
        expect(describeTyped(unlimited).spendApproval?.allowances).toEqual([
            asset(USDC),
        ])
    })

    it('reads a DAI-style Permit with allowed true as a lasting unlimited allowance, its expiry the signature deadline', () => {
        expect(describeTyped(DAI_PERMIT_TYPED_DATA).spendApproval).toEqual({
            spender: getAddress(PERMIT_SPENDER),
            allowances: [
                asset(
                    getAddress(DAI_PERMIT_TYPED_DATA.domain.verifyingContract),
                ),
            ],
            isLongLived: true,
            signature: { deadline: 1769817600000, isLongLived: false },
        })
    })

    it('reads a DAI-style Permit with expiry 0 as a signature that never lapses', () => {
        const typed = edit(DAI_PERMIT_TYPED_DATA, copy => {
            copy.message.expiry = '0'
        })

        const approval = describeTyped(typed).spendApproval

        expect(approval).toBeDefined()
        expect(approval).not.toHaveProperty('deadline')
        expect(approval?.isLongLived).toBe(true)
        expect(approval?.signature).toEqual({ isLongLived: true })
    })

    it.each([false, 'true'])(
        'adds no approval to a DAI-style Permit unless allowed is true (%s)',
        allowed => {
            const typed = edit(DAI_PERMIT_TYPED_DATA, copy => {
                copy.message.allowed = allowed
            })

            expect(describeTyped(typed)).not.toHaveProperty('spendApproval')
        },
    )

    it('reads an ERC-721 Permit as access to that token id for the spender', () => {
        expect(describeTyped(ERC721_PERMIT_TYPED_DATA).spendApproval).toEqual({
            spender: getAddress(PERMIT_SPENDER),
            allowances: [
                {
                    assetRef: {
                        chainId: 'ethereum',
                        assetId: `${getAddress(PERMIT_POSITIONS)}/123456`,
                    },
                    amount: new Decimal(1),
                    nft: {
                        collection: getAddress(PERMIT_POSITIONS),
                        tokenId: '123456',
                    },
                },
            ],
            isLongLived: true,
            signature: { deadline: 1769817600000, isLongLived: false },
        })
    })

    it.each(['TransferWithAuthorization', 'ReceiveWithAuthorization'])(
        'reads a %s as one transfer of its amount to its recipient',
        primaryType => {
            const { types, ...fixture } = TRANSFER_AUTHORIZATION_TYPED_DATA

            expect(
                describeTyped({
                    ...fixture,
                    primaryType,
                    types: { [primaryType]: types.TransferWithAuthorization },
                }).spendApproval,
            ).toEqual({
                spender: getAddress(PERMIT_SPENDER),
                isTransfer: true,
                allowances: [asset(USDC, '5000000000')],
                deadline: 1769817600000,
                isLongLived: false,
            })
        },
    )

    it('reads a transfer authorization of any size as its exact amount', () => {
        const typed = edit(TRANSFER_AUTHORIZATION_TYPED_DATA, copy => {
            copy.message.value = maxUint256.toString()
            copy.message.validBefore = maxUint256.toString()
        })

        const approval = describeTyped(typed).spendApproval

        expect(approval?.allowances).toEqual([
            asset(USDC, maxUint256.toString()),
        ])
        expect(approval?.isLongLived).toBe(true)
        expect(approval).not.toHaveProperty('deadline')
    })

    it('reads a PermitForAll as access to the whole collection for its operator', () => {
        expect(describeTyped(PERMIT_FOR_ALL_TYPED_DATA).spendApproval).toEqual({
            spender: getAddress(PERMIT_SPENDER),
            allowances: [
                {
                    ...asset(getAddress(PERMIT_POSITIONS)),
                    isEntireCollection: true,
                },
            ],
            isLongLived: true,
            signature: { deadline: 1769817600000, isLongLived: false },
        })
    })

    it('reads a PermitForAll that withdraws access as no approval', () => {
        const typed = edit(PERMIT_FOR_ALL_TYPED_DATA, copy => {
            copy.message.approved = false
        })

        expect(describeTyped(typed)).not.toHaveProperty('spendApproval')
    })

    it('treats amounts of max uint160 and above as unlimited', () => {
        const nearMax = edit(PERMIT2_TRANSFER_FROM_TYPED_DATA, copy => {
            copy.message.permitted.amount = (maxUint160 + 5n).toString()
        })

        expect(describeTyped(nearMax).spendApproval?.allowances).toEqual([
            asset(USDC),
        ])
    })

    it('flags a signature deadline more than a year out as long-lived', () => {
        const typed = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.message.deadline = String(PERMIT_NOW_MS / 1000 + 400 * 86400)
        })

        expect(describeTyped(typed).spendApproval).toMatchObject({
            isLongLived: true,
            signature: {
                deadline: PERMIT_NOW_MS + 400 * DAY_MS,
                isLongLived: true,
            },
        })
    })

    it('flags a Permit2 expiration more than a year out as long-lived', () => {
        const typed = edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
            copy.message.details.expiration = String(
                PERMIT_NOW_MS / 1000 + 400 * 86400,
            )
        })

        expect(describeTyped(typed).spendApproval).toMatchObject({
            deadline: PERMIT_NOW_MS + 400 * DAY_MS,
            isLongLived: true,
            signature: { isLongLived: false },
        })
    })

    it('reads a max uint256 signature deadline as one that never lapses', () => {
        const typed = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.message.deadline = maxUint256.toString()
        })

        const approval = describeTyped(typed).spendApproval

        expect(approval).toBeDefined()
        expect(approval?.signature).toEqual({ isLongLived: true })
    })

    it('reads a max uint48 expiration as no deadline', () => {
        const typed = edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
            copy.message.details.expiration = maxUint48.toString()
        })

        const approval = describeTyped(typed).spendApproval

        expect(approval).toBeDefined()
        expect(approval).not.toHaveProperty('deadline')
    })

    describe('lookalikes', () => {
        const lookalikes: [string, unknown][] = [
            [
                'a PermitSingle on another contract',
                edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
                    copy.domain.verifyingContract =
                        MAIL_TYPED_DATA.domain.verifyingContract
                }),
            ],
            [
                'a PermitTransferFrom on the USDC domain',
                edit(PERMIT2_TRANSFER_FROM_TYPED_DATA, copy => {
                    copy.domain.verifyingContract = PERMIT_USDC
                }),
            ],
            [
                'a Permit with no verifyingContract',
                edit(EIP2612_PERMIT_TYPED_DATA, copy => {
                    delete copy.domain.verifyingContract
                }),
            ],
            [
                'a DAI-style Permit with allowed typed uint256',
                edit(DAI_PERMIT_TYPED_DATA, copy => {
                    copy.types.Permit[4].type = 'uint256'
                    copy.message.allowed = '1'
                }),
            ],
            [
                'an ERC-721 Permit with tokenId and nonce swapped',
                edit(ERC721_PERMIT_TYPED_DATA, copy => {
                    const { Permit } = copy.types
                    ;[Permit[1], Permit[2]] = [Permit[2], Permit[1]]
                }),
            ],
            [
                'an ERC-721 Permit with no verifyingContract',
                edit(ERC721_PERMIT_TYPED_DATA, copy => {
                    delete copy.domain.verifyingContract
                }),
            ],
            [
                'an ERC-721 Permit whose tokenId is past uint256',
                edit(ERC721_PERMIT_TYPED_DATA, copy => {
                    copy.message.tokenId = (maxUint256 + 1n).toString()
                }),
            ],
            [
                'a TransferWithAuthorization with a string nonce',
                edit(TRANSFER_AUTHORIZATION_TYPED_DATA, copy => {
                    copy.types.TransferWithAuthorization[5].type = 'string'
                }),
            ],
            [
                'a Permit with an extra field',
                edit(EIP2612_PERMIT_TYPED_DATA, copy => {
                    copy.types.Permit.push({ name: 'memo', type: 'string' })
                    copy.message.memo = 'hi'
                }),
            ],
            [
                'a Permit with two fields swapped',
                edit(EIP2612_PERMIT_TYPED_DATA, copy => {
                    const { Permit } = copy.types
                    ;[Permit[3], Permit[4]] = [Permit[4], Permit[3]]
                }),
            ],
            [
                'PermitDetails.amount typed uint256',
                edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
                    copy.types.PermitDetails[1].type = 'uint256'
                }),
            ],
            [
                'a PermitWitnessTransferFrom with only the four base fields',
                edit(PERMIT2_WITNESS_TRANSFER_FROM_TYPED_DATA, copy => {
                    copy.types.PermitWitnessTransferFrom.pop()
                }),
            ],
            [
                'a PermitWitnessTransferFrom with two extra fields',
                edit(PERMIT2_WITNESS_TRANSFER_FROM_TYPED_DATA, copy => {
                    copy.types.PermitWitnessTransferFrom.push({
                        name: 'extra',
                        type: 'uint256',
                    })
                    copy.message.extra = '1'
                }),
            ],
            [
                'a Permit whose declared domain leaves verifyingContract out',
                edit(EIP2612_PERMIT_TYPED_DATA, copy => {
                    copy.types.EIP712Domain = UNBOUND_DOMAIN
                }),
            ],
            [
                'a Permit whose declared domain types verifyingContract as string',
                edit(EIP2612_PERMIT_TYPED_DATA, copy => {
                    copy.types.EIP712Domain = [
                        ...UNBOUND_DOMAIN,
                        { name: 'verifyingContract', type: 'string' },
                    ]
                }),
            ],
            [
                'a PermitSingle whose declared domain leaves verifyingContract out',
                edit(PERMIT2_SINGLE_TYPED_DATA, copy => {
                    copy.types.EIP712Domain = [
                        { name: 'name', type: 'string' },
                        { name: 'chainId', type: 'uint256' },
                    ]
                }),
            ],
            [
                'Mail on the Permit2 domain',
                {
                    ...MAIL_TYPED_DATA,
                    domain: PERMIT2_SINGLE_TYPED_DATA.domain,
                },
            ],
        ]

        it.each(lookalikes)(
            '%s gets the plain tree and no approval',
            (_n, typed) => {
                const summary = describeTyped(typed)

                expect(summary.kind).toBe('typed-data')
                expect(summary).not.toHaveProperty('spendApproval')
            },
        )
    })

    it('reads a Permit whose declared domain binds verifyingContract as an address', () => {
        const typed = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.types.EIP712Domain = [
                ...UNBOUND_DOMAIN,
                { name: 'verifyingContract', type: 'address' },
            ]
        })

        expect(describeTyped(typed).spendApproval?.allowances).toEqual([
            asset(USDC, '1000000'),
        ])
    })

    it('signs the same digest with or without an undeclared verifyingContract', () => {
        const declared = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.types.EIP712Domain = UNBOUND_DOMAIN
        })
        const withoutContract = edit(declared, copy => {
            delete copy.domain.verifyingContract
        })

        expect(hashTypedData(declared as never)).toBe(
            hashTypedData(withoutContract as never),
        )
    })

    it('adds nothing to typed data that is not a permit', () => {
        expect(describeTyped(MAIL_TYPED_DATA)).not.toHaveProperty(
            'spendApproval',
        )
    })
})

describe('wrapped integer values', () => {
    const adapter = createEvmMessageSignerAdapter(ETHEREUM)
    const context = {
        account: ETHEREUM_SIGNER_ACCOUNT,
        accounts: [ETHEREUM_SIGNER_ACCOUNT],
    }
    const expectRefused = (typed: unknown) => {
        expect(describeTyped(typed).kind).toBe('raw')
        expect(() =>
            adapter.plan(
                typedDataMessageRequest(MAINNET, SENDER, typed),
                context,
            ),
        ).toThrow('The typed-data message payload is malformed')
    }

    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(PERMIT_NOW_MS)
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('hashes a wrapped amount to the same digest as the scalar', () => {
        const wrapped = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.message.value = [maxUint256.toString()]
        })
        const scalar = edit(EIP2612_PERMIT_TYPED_DATA, copy => {
            copy.message.value = maxUint256.toString()
        })

        expect(hashTypedData(wrapped as never)).toBe(
            hashTypedData(scalar as never),
        )
    })

    const wrappedLeaves: [string, unknown, (copy: any) => void][] = [
        [
            'EIP-2612 value',
            EIP2612_PERMIT_TYPED_DATA,
            copy => (copy.message.value = [copy.message.value]),
        ],
        [
            'EIP-2612 deadline',
            EIP2612_PERMIT_TYPED_DATA,
            copy => (copy.message.deadline = [copy.message.deadline]),
        ],
        [
            'DAI expiry',
            DAI_PERMIT_TYPED_DATA,
            copy => (copy.message.expiry = [copy.message.expiry]),
        ],
        [
            'DAI allowed',
            DAI_PERMIT_TYPED_DATA,
            copy => (copy.message.allowed = [true]),
        ],
        [
            'ERC-721 tokenId',
            ERC721_PERMIT_TYPED_DATA,
            copy => (copy.message.tokenId = [copy.message.tokenId]),
        ],
        [
            'ERC-721 deadline',
            ERC721_PERMIT_TYPED_DATA,
            copy => (copy.message.deadline = [copy.message.deadline]),
        ],
        [
            'PermitSingle amount',
            PERMIT2_SINGLE_TYPED_DATA,
            copy =>
                (copy.message.details.amount = [copy.message.details.amount]),
        ],
        [
            'PermitSingle expiration',
            PERMIT2_SINGLE_TYPED_DATA,
            copy =>
                (copy.message.details.expiration = [
                    copy.message.details.expiration,
                ]),
        ],
        [
            'PermitSingle sigDeadline',
            PERMIT2_SINGLE_TYPED_DATA,
            copy => (copy.message.sigDeadline = [copy.message.sigDeadline]),
        ],
        [
            'PermitBatch details[1].amount',
            PERMIT2_BATCH_TYPED_DATA,
            copy =>
                (copy.message.details[1].amount = [
                    copy.message.details[1].amount,
                ]),
        ],
        [
            'PermitTransferFrom permitted.amount',
            PERMIT2_TRANSFER_FROM_TYPED_DATA,
            copy =>
                (copy.message.permitted.amount = [
                    copy.message.permitted.amount,
                ]),
        ],
        [
            'PermitTransferFrom deadline',
            PERMIT2_TRANSFER_FROM_TYPED_DATA,
            copy => (copy.message.deadline = [copy.message.deadline]),
        ],
        [
            'PermitBatchTransferFrom permitted[0].amount',
            PERMIT2_BATCH_TRANSFER_FROM_TYPED_DATA,
            copy =>
                (copy.message.permitted[0].amount = [
                    copy.message.permitted[0].amount,
                ]),
        ],
        [
            'PermitWitnessTransferFrom permitted.amount',
            PERMIT2_WITNESS_TRANSFER_FROM_TYPED_DATA,
            copy =>
                (copy.message.permitted.amount = [
                    copy.message.permitted.amount,
                ]),
        ],
        [
            'PermitBatchWitnessTransferFrom deadline',
            PERMIT2_BATCH_WITNESS_TRANSFER_FROM_TYPED_DATA,
            copy => (copy.message.deadline = [copy.message.deadline]),
        ],
    ]

    it.each(wrappedLeaves)(
        'refuses a permit whose %s is array-wrapped',
        (_name, fixture, wrap) => {
            expectRefused(edit(fixture, wrap))
        },
    )

    it.each([[[['1000000']]], [[]], [true], [''], ['  ']])(
        'refuses an EIP-2612 value of %j, which viem hashes as an integer',
        value => {
            expectRefused(
                edit(EIP2612_PERMIT_TYPED_DATA, copy => {
                    copy.message.value = value
                }),
            )
        },
    )
})
