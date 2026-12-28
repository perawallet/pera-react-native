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

// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { deeplinkAdapters } from '../chain-adapter'
import { DeeplinkType } from '../links'
import { parsePerawalletUri } from '../old-parser'
import { parseDeeplink } from '../parser'
import { registerPeraLinkChain } from './peraLinkChain'

// Test addresses from CSV
const TEST_ADDRESS =
    '5CYNWZY5JO7RWAPEQLWOTDULMDSSKJ55PHXNRTGZXUR62B7PR7JIDJGHEA'
const TEST_SENDER_ADDRESS =
    'Z73KQDNF5X3OPYUJNKH77CWZTHAYBKDUYRJELNMVFKWWYUJH2V2Y54W4CM'

beforeEach(() => {
    registerPeraLinkChain()
})

afterEach(() => {
    addressCodecs.reset()
    deeplinkAdapters.reset()
})

describe('Deeplink Parser - Old Format', () => {
    describe('Address-only deeplinks', () => {
        it('parses basic address deeplink', () => {
            const result = parseDeeplink(`perawallet://${TEST_ADDRESS}`)
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ADDRESS_ACTIONS)
            if (result?.type === DeeplinkType.ADDRESS_ACTIONS) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })
    })

    describe('Native-asset transfer', () => {
        it('parses ALGO transfer with amount and note', () => {
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?amount=99999&note=HELLO%20WORLD%20NOTE`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.receiverAddress).toBe(TEST_ADDRESS)
                expect(result.assetRef).toBeUndefined()
                expect(result.amount?.toFixed()).toBe('99999')
                expect(result.note).toBe('HELLO WORLD NOTE')
            }
        })

        it('carries the sender the link names on a 0-ALGO note transfer', () => {
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?amount=0&note=post&senderAddress=${TEST_SENDER_ADDRESS}`,
            )

            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.receiverAddress).toBe(TEST_ADDRESS)
                expect(result.senderAddress).toBe(TEST_SENDER_ADDRESS)
            }
        })

        it('parses ALGO transfer with xnote', () => {
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?amount=100000&xnote=HELLO%20WORLD%20XNOTE`,
            )
            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.chainData).toMatchObject({
                    xnote: 'HELLO WORLD XNOTE',
                })
            }
        })
    })

    describe('Asset transfer', () => {
        it('parses asset transfer with all parameters', () => {
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?amount=99999&asset=31566704&xnote=HELLO%20WORLD%20XNOTE`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.assetRef?.assetId).toBe('31566704')
                expect(result.receiverAddress).toBe(TEST_ADDRESS)
                expect(result.amount?.toFixed()).toBe('99999')
                expect(result.chainData).toMatchObject({
                    xnote: 'HELLO WORLD XNOTE',
                })
            }
        })
    })

    describe('Asset opt-in', () => {
        it('parses asset opt-in with amount=0', () => {
            const result = parseDeeplink(
                `perawallet://?amount=0&asset=31566704`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_OPT_IN)
            if (result?.type === DeeplinkType.ASSET_OPT_IN) {
                expect(result.assetRef.assetId).toBe('31566704')
            }
        })

        it('parses notification-style opt-in', () => {
            const result = parseDeeplink(
                `perawallet://asset/opt-in?asset=31566704&account=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_OPT_IN)
        })

        it('parses type=asset/opt-in param', () => {
            const result = parseDeeplink(
                `perawallet://?type=asset/opt-in&asset=31566704&account=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_OPT_IN)
        })
    })

    describe('Asset Transactions', () => {
        it('parses asset transactions with type query param', () => {
            const result = parseDeeplink(
                `perawallet://?type=asset/transactions&asset=31566704&account=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_TRANSACTIONS)
            if (result?.type === DeeplinkType.ASSET_TRANSACTIONS) {
                expect(result.assetRef?.assetId).toBe('31566704')
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })

        it('parses asset transactions with path-based URL', () => {
            const result = parseDeeplink(
                `perawallet://asset/transactions?account=${TEST_ADDRESS}&asset=31566704&transactionId=VTACN3KPDVRVVYJMLUHK5UJPK2IRABG7P5DXL77IGKQLE66X5TKA`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_TRANSACTIONS)
            if (result?.type === DeeplinkType.ASSET_TRANSACTIONS) {
                expect(result.assetRef?.assetId).toBe('31566704')
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })

        it('parses asset transactions path URL with asset 0 (ALGO)', () => {
            const result = parseDeeplink(
                `perawallet://asset/transactions?account=${TEST_ADDRESS}&asset=0`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_TRANSACTIONS)
            if (result?.type === DeeplinkType.ASSET_TRANSACTIONS) {
                expect(result.assetRef?.assetId).toBe('0')
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })
    })

    describe('Non-numeric asset id (ARC-90: assetid = 1*DIGIT)', () => {
        it('rejects a non-numeric / negative asset id on an opt-in', () => {
            expect(parseDeeplink('perawallet://?amount=0&asset=abc')).toBeNull()
            expect(parseDeeplink('perawallet://?amount=0&asset=-1')).toBeNull()
            expect(
                parseDeeplink(
                    `perawallet://asset/opt-in?asset=abc&account=${TEST_ADDRESS}`,
                ),
            ).toBeNull()
        })

        it('rejects a non-numeric asset id on a transfer', () => {
            expect(
                parseDeeplink(
                    `perawallet://${TEST_ADDRESS}?amount=99999&asset=abc`,
                ),
            ).toBeNull()
        })
    })

    describe('Asset Inbox', () => {
        it('parses asset inbox', () => {
            // Coverage for old-parser.ts lines 101-107
            const result = parseDeeplink(
                `perawallet://?type=asset-inbox&account=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_INBOX)
            if (result?.type === DeeplinkType.ASSET_INBOX) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })
    })

    describe('Keyreg', () => {
        const chainDataOf = (query: string) => {
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?type=keyreg&${query}`,
            )
            return result?.type === DeeplinkType.CHAIN_ACTION
                ? result.chainData
                : undefined
        }

        it('hands every field to the chain adapter by wire name', () => {
            expect(
                chainDataOf(
                    'votekey=UU8&selkey=lfw&sprfkey=3No&votefst=1300&votelst=11300&votekd=100&fee=2000&note=hello',
                ),
            ).toEqual({
                family: 'algorand',
                action: 'keyreg',
                sender: TEST_ADDRESS,
                votekey: 'UU8',
                selkey: 'lfw',
                sprfkey: '3No',
                votefst: '1300',
                votelst: '11300',
                votekd: '100',
                fee: '2000',
                note: 'hello',
            })
        })

        it('keeps ignoring type, xnote and a camelCase voteKey', () => {
            expect(chainDataOf('xnote=locked&voteKey=UU8')).toEqual({
                family: 'algorand',
                action: 'keyreg',
                sender: TEST_ADDRESS,
            })
        })

        it('is not recognised when the fee is not digits', () => {
            expect(chainDataOf('fee=abc')).toBeUndefined()
        })
    })

    describe('Discover browser', () => {
        it('parses discover browser with base64 URL', () => {
            const encodedUrl = btoa('https://tinyman.org/')
            const result = parseDeeplink(`perawallet://?url=${encodedUrl}`)
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.DISCOVER_BROWSER)
            if (result?.type === DeeplinkType.DISCOVER_BROWSER) {
                expect(result.url).toBe('https://tinyman.org/')
            }
        })
    })

    describe('Discover/Cards/Staking', () => {
        it('parses discover path', () => {
            const result = parseDeeplink(
                'perawallet://discover?path=main/markets',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.DISCOVER_PATH)
            if (result?.type === DeeplinkType.DISCOVER_PATH) {
                expect(result.path).toBe('main/markets')
            }
        })

        it('parses cards path', () => {
            const result = parseDeeplink(
                'perawallet://cards?path=onboarding/select-country',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.CARDS)
        })

        it.each(['staking', 'cards', 'discover'])(
            'reads an address link whose note says "%s" as the payment it asks for',
            word => {
                const result = parseDeeplink(
                    `perawallet://${TEST_ADDRESS}?amount=1000000&note=${word}%20rewards`,
                )

                expect(result).toMatchObject({
                    type: DeeplinkType.TRANSFER,
                    receiverAddress: TEST_ADDRESS,
                    note: `${word} rewards`,
                })
            },
        )

        it('reads an address link whose note holds /app/ as the payment it asks for', () => {
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?amount=1&note=https://x.com/app/staking`,
            )

            expect(result?.type).toBe(DeeplinkType.TRANSFER)
        })

        it('parses staking path', () => {
            const result = parseDeeplink('perawallet://staking?path=test')
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.STAKING)
        })
    })

    describe('Home fallback', () => {
        it('returns home for empty perawallet://', () => {
            const result = parseDeeplink('perawallet://')
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.HOME)
        })

        it('returns home for perawallet:// with only params', () => {
            const result = parseDeeplink(
                'perawallet://?param1=hello&param2=world',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.HOME)
        })
    })

    describe('Direct Parser Calls', () => {
        it('returns null for invalid old uri', () => {
            // Coverage for old-parser.ts lines 39-40
            expect(parsePerawalletUri('invalid://test')).toBeNull()
        })

        it('parses asset opt-in with amount=0 and address', () => {
            // Coverage for old-parser.ts lines 152-159
            const result = parseDeeplink(
                `perawallet://${TEST_ADDRESS}?amount=0&asset=31566704`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_OPT_IN)
            if (result?.type === DeeplinkType.ASSET_OPT_IN) {
                expect(result.assetRef?.assetId).toBe('31566704')
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })
    })
})
