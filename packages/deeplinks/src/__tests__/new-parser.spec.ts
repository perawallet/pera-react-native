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
import { parsePerawalletAppUri } from '../new-parser'
import { parseDeeplink } from '../parser'
import { registerPeraLinkChain } from './peraLinkChain'

// Test addresses from CSV
const TEST_ADDRESS =
    '5CYNWZY5JO7RWAPEQLWOTDULMDSSKJ55PHXNRTGZXUR62B7PR7JIDJGHEA'
const TEST_RECEIVER_ADDRESS =
    'Z73KQDNF5X3OPYUJNKH77CWZTHAYBKDUYRJELNMVFKWWYUJH2V2Y54W4CM'

beforeEach(() => {
    registerPeraLinkChain()
})

afterEach(() => {
    addressCodecs.reset()
    deeplinkAdapters.reset()
})

describe('Deeplink Parser - New Format', () => {
    describe('Add contact', () => {
        it('parses add-contact deeplink', () => {
            const result = parseDeeplink(
                `perawallet://app/add-contact/?address=${TEST_ADDRESS}&label=HELLO%20WORLD%20LABEL`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ADD_CONTACT)
            if (result?.type === DeeplinkType.ADD_CONTACT) {
                expect(result.address).toBe(TEST_ADDRESS)
                expect(result.label).toBe('HELLO WORLD LABEL')
            }
        })

        it('requires address parameter', () => {
            const result = parseDeeplink('perawallet://app/add-contact/')
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.HOME)
        })
    })

    describe('Edit contact', () => {
        it('parses edit-contact deeplink', () => {
            const result = parseDeeplink(
                `perawallet://app/edit-contact/?address=${TEST_ADDRESS}&label=TEST`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.EDIT_CONTACT)
        })
    })

    describe('Asset transfer', () => {
        it('parses asset transfer with assetId=0 as a transfer of the native asset', () => {
            const result = parseDeeplink(
                `perawallet://app/asset-transfer/?assetId=0&receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=99999&note=HELLO%20WORLD%20NOTE`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.receiverAddress).toBe(TEST_RECEIVER_ADDRESS)
                expect(result.assetRef?.assetId).toBe('0')
                expect(result.amount?.toFixed()).toBe('99999')
                expect(result.note).toBe('HELLO WORLD NOTE')
            }
        })

        it('parses asset transfer with non-zero assetId', () => {
            const result = parseDeeplink(
                `perawallet://app/asset-transfer/?assetId=31566704&receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=99999`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.assetRef?.assetId).toBe('31566704')
                expect(result.receiverAddress).toBe(TEST_RECEIVER_ADDRESS)
            }
        })

        it('leaves the asset absent when the link names none, and carries the chain target', () => {
            const result = parseDeeplink(
                `perawallet://app/asset-transfer/?receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=5&xnote=locked`,
            )
            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.assetRef).toBeUndefined()
                expect(result.target.chainId).toBeDefined()
                expect(result.chainData).toMatchObject({ xnote: 'locked' })
            }
        })

        it('returns null for an amount that is not digits', () => {
            expect(
                parsePerawalletAppUri(
                    `perawallet://app/asset-transfer/?receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=1.5`,
                ),
            ).toBeNull()
        })

        it('carries the sender the link names', () => {
            const result = parseDeeplink(
                `perawallet://app/asset-transfer/?receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=0&senderAddress=${TEST_ADDRESS}`,
            )

            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.senderAddress).toBe(TEST_ADDRESS)
            }
        })

        it('leaves the sender absent when the link names an empty one', () => {
            const result = parseDeeplink(
                `perawallet://app/asset-transfer/?receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=0&senderAddress=`,
            )

            expect(result?.type).toBe(DeeplinkType.TRANSFER)
            if (result?.type === DeeplinkType.TRANSFER) {
                expect(result.senderAddress).toBeUndefined()
            }
        })
    })

    describe('WalletConnect', () => {
        it('parses wallet-connect with base64 URI', () => {
            const uri = 'wc:test@1?bridge=test&key=test'
            const encodedUri = btoa(uri)
            const result = parseDeeplink(
                `perawallet://app/wallet-connect/?walletConnectUrl=${encodedUri}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.WALLET_CONNECT)
            if (result?.type === DeeplinkType.WALLET_CONNECT) {
                expect(result.uri).toBe(uri)
            }
        })
    })

    describe('Asset opt-in', () => {
        it('parses asset-opt-in with assetId', () => {
            const result = parseDeeplink(
                'perawallet://app/asset-opt-in/?assetId=31566704',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_OPT_IN)
            if (result?.type === DeeplinkType.ASSET_OPT_IN) {
                expect(result.assetRef.assetId).toBe('31566704')
            }
        })
    })

    describe('Asset detail', () => {
        it('parses asset-detail', () => {
            const result = parseDeeplink(
                `perawallet://app/asset-detail/?address=${TEST_ADDRESS}&assetId=31566704`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_DETAIL)
            if (result?.type === DeeplinkType.ASSET_DETAIL) {
                expect(result.address).toBe(TEST_ADDRESS)
                expect(result.assetRef?.assetId).toBe('31566704')
            }
        })

        it('parses asset-detail with a transactionId as a transaction detail', () => {
            expect(
                parsePerawalletAppUri(
                    `perawallet://app/asset-detail/?address=${TEST_ADDRESS}&transactionId=TXID123`,
                ),
            ).toEqual({
                type: DeeplinkType.TRANSACTION_DETAIL,
                sourceUrl: expect.any(String),
                target: { chainId: 'algorand' },
                address: TEST_ADDRESS,
                transactionId: 'TXID123',
                assetRef: undefined,
            })
        })

        it('parses asset-detail without assetId as the native asset', () => {
            expect(
                parsePerawalletAppUri(
                    `perawallet://app/asset-detail/?address=${TEST_ADDRESS}`,
                ),
            ).toEqual({
                type: DeeplinkType.ASSET_DETAIL,
                sourceUrl: expect.any(String),
                target: { chainId: 'algorand' },
                address: TEST_ADDRESS,
                assetRef: undefined,
            })
        })
    })

    describe('Scan', () => {
        it('parses scan with no parameters', () => {
            const result = parseDeeplink('perawallet://app/scan/')
            expect(result?.type).toBe(DeeplinkType.SCAN)
        })
    })

    describe('Backup', () => {
        it('parses cloud-backup with no parameters', () => {
            const result = parseDeeplink('perawallet://app/cloud-backup/')
            expect(result?.type).toBe(DeeplinkType.CLOUD_BACKUP)
        })

        it('opens an account on its history tab only when asked', () => {
            const history = parseDeeplink(
                `perawallet://app/account-detail/?address=${TEST_ADDRESS}&tab=history`,
            )
            const plain = parseDeeplink(
                `perawallet://app/account-detail/?address=${TEST_ADDRESS}&tab=other`,
            )

            expect(history?.type).toBe(DeeplinkType.ACCOUNT_DETAIL)
            if (history?.type === DeeplinkType.ACCOUNT_DETAIL) {
                expect(history.tab).toBe('history')
            }
            if (plain?.type === DeeplinkType.ACCOUNT_DETAIL) {
                expect(plain.tab).toBeUndefined()
            }
        })

        it('parses portfolio with no parameters', () => {
            expect(parseDeeplink('perawallet://app/portfolio/')?.type).toBe(
                DeeplinkType.PORTFOLIO,
            )
        })

        it('parses inbox and notifications with no parameters', () => {
            expect(parseDeeplink('perawallet://app/inbox/')?.type).toBe(
                DeeplinkType.INBOX,
            )
            expect(parseDeeplink('perawallet://app/notifications/')?.type).toBe(
                DeeplinkType.NOTIFICATIONS,
            )
        })

        it('parses passphrase-backup with no parameters', () => {
            const result = parseDeeplink('perawallet://app/passphrase-backup/')
            expect(result?.type).toBe(DeeplinkType.PASSPHRASE_BACKUP)
        })
    })

    describe('NFT detail', () => {
        it('parses nft-detail without an address', () => {
            const result = parseDeeplink(
                'perawallet://app/nft-detail/?assetId=286018494',
            )
            expect(result?.type).toBe(DeeplinkType.NFT_DETAIL)
            if (result?.type === DeeplinkType.NFT_DETAIL) {
                expect(result.assetRef.assetId).toBe('286018494')
            }
        })

        it('rejects nft-detail with a non-numeric asset id', () => {
            expect(
                parsePerawalletAppUri(
                    'perawallet://app/nft-detail/?assetId=abc',
                ),
            ).toBeNull()
        })
    })

    describe('Non-numeric asset id (ARC-90: assetid = 1*DIGIT)', () => {
        // The app-scheme parser rejects at the boundary (returns null); the
        // orchestrator then falls through to the old parser's safe HOME
        // no-op rather than forming a broken ASSET_* deeplink — same as the
        // other missing/invalid-param cases in this file.
        it('rejects a non-numeric / negative asset id on an opt-in', () => {
            expect(
                parsePerawalletAppUri(
                    'perawallet://app/asset-opt-in/?assetId=abc',
                ),
            ).toBeNull()
            expect(
                parsePerawalletAppUri(
                    'perawallet://app/asset-opt-in/?assetId=-1',
                ),
            ).toBeNull()
            expect(
                parseDeeplink('perawallet://app/asset-opt-in/?assetId=abc')
                    ?.type,
            ).toBe(DeeplinkType.HOME)
        })

        it('rejects a non-numeric asset id on a transfer', () => {
            expect(
                parsePerawalletAppUri(
                    `perawallet://app/asset-transfer/?assetId=abc&receiverAddress=${TEST_RECEIVER_ADDRESS}&amount=99999`,
                ),
            ).toBeNull()
        })

        it('rejects a non-numeric asset id on asset-detail', () => {
            expect(
                parsePerawalletAppUri(
                    `perawallet://app/asset-detail/?address=${TEST_ADDRESS}&assetId=abc`,
                ),
            ).toBeNull()
        })
    })

    describe('Swap', () => {
        it('parses swap with asset IDs', () => {
            const result = parseDeeplink(
                `perawallet://app/swap/?address=${TEST_ADDRESS}&assetInId=0&assetOutId=31566704`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.SWAP)
            if (result?.type === DeeplinkType.SWAP) {
                expect(result.address).toBe(TEST_ADDRESS)
                expect(result.assetInRef?.assetId).toBe('0')
                expect(result.assetOutRef?.assetId).toBe('31566704')
            }
        })
    })

    describe('Buy/Sell', () => {
        it('parses buy deeplink', () => {
            const result = parseDeeplink(
                `perawallet://app/buy/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.BUY)
        })

        it('parses sell deeplink', () => {
            const result = parseDeeplink(
                `perawallet://app/sell/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.SELL)
        })
    })

    describe('Account detail', () => {
        it('parses account-detail', () => {
            const result = parseDeeplink(
                `perawallet://app/account-detail/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ACCOUNT_DETAIL)
        })
    })

    describe('Shared account import', () => {
        it('parses shared-account-import deeplink', () => {
            const result = parseDeeplink(
                `perawallet://app/shared-account-import/?address=${TEST_ADDRESS}`,
            )
            expect(result?.type).toBe(DeeplinkType.SHARED_ACCOUNT_IMPORT)
            if (result?.type === DeeplinkType.SHARED_ACCOUNT_IMPORT) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })

        it('parses the joint-account-import alias from a real QR payload', () => {
            const address =
                'GRW2GWUKSUGKMDMJR2SVDQ2OUX37AES4O4QB354UDIHIIDSN3FUB7BJDTA'
            const result = parseDeeplink(
                `perawallet://app/joint-account-import/?address=${address}`,
            )
            expect(result?.type).toBe(DeeplinkType.SHARED_ACCOUNT_IMPORT)
            if (result?.type === DeeplinkType.SHARED_ACCOUNT_IMPORT) {
                expect(result.address).toBe(address)
            }
        })

        it('rejects shared-account-import without an address', () => {
            const result = parseDeeplink(
                'perawallet://app/joint-account-import/',
            )
            expect(result?.type).not.toBe(DeeplinkType.SHARED_ACCOUNT_IMPORT)
        })
    })

    describe('Sign request', () => {
        it('parses sign-request and its joint/shared aliases', () => {
            for (const path of [
                'sign-request',
                'joint-account-sign-request',
                'shared-account-sign-request',
            ]) {
                const result = parseDeeplink(
                    `perawallet://app/${path}/?signRequestId=req-123`,
                )
                expect(result?.type).toBe(DeeplinkType.SIGN_REQUEST)
                if (result?.type === DeeplinkType.SIGN_REQUEST) {
                    expect(result.signRequestId).toBe('req-123')
                }
            }
        })

        it('rejects a sign request without a signRequestId', () => {
            const result = parseDeeplink('perawallet://app/sign-request/')
            expect(result?.type).not.toBe(DeeplinkType.SIGN_REQUEST)
        })
    })

    describe('Internal browser', () => {
        it('parses internal-browser with base64 URL', () => {
            const encodedUrl = btoa('https://perawallet.app/')
            const result = parseDeeplink(
                `perawallet://app/internal-browser/?url=${encodedUrl}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.INTERNAL_BROWSER)
            if (result?.type === DeeplinkType.INTERNAL_BROWSER) {
                expect(result.url).toBe('https://perawallet.app/')
            }
        })
    })

    describe('HTTPS format', () => {
        it('parses https://perawallet.app/qr/perawallet/app/ format', () => {
            const result = parseDeeplink(
                `https://perawallet.app/qr/perawallet/app/add-contact/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ADD_CONTACT)
        })
    })

    describe('Cards', () => {
        it('parses cards path', () => {
            // Coverage for new-parser.ts lines 245-251
            const result = parseDeeplink(
                'perawallet://app/cards/?path=onboarding/select-country',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.CARDS)
        })
    })

    describe('Staking', () => {
        it('parses staking path', () => {
            // Coverage for new-parser.ts lines 253-259
            const result = parseDeeplink('perawallet://app/staking/?path=test')
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.STAKING)
        })
    })

    describe('Asset Inbox', () => {
        it('parses asset inbox', () => {
            // Coverage for new-parser.ts lines 218-225
            const result = parseDeeplink(
                `perawallet://app/asset-inbox/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ASSET_INBOX)
            if (result?.type === DeeplinkType.ASSET_INBOX) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })
    })

    describe('Discover Browser', () => {
        it('parses discover browser', () => {
            // Coverage for new-parser.ts lines 227-235
            const encodedUrl = btoa('https://tinyman.org/')
            const result = parseDeeplink(
                `perawallet://app/discover-browser/?url=${encodedUrl}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.DISCOVER_BROWSER)
            if (result?.type === DeeplinkType.DISCOVER_BROWSER) {
                expect(result.url).toBe('https://tinyman.org/')
            }
        })

        it.each([
            ['javascript:alert(1)'],
            ['data:text/html,<script>alert(1)</script>'],
            ['http://example.com/'],
            ['file:///etc/passwd'],
        ])(
            'decodes adversarial base64 URL %s verbatim so the caller can validate it',
            payload => {
                const encoded = btoa(payload)
                const result = parseDeeplink(
                    `perawallet://app/discover-browser/?url=${encoded}`,
                )
                expect(result?.type).toBe(DeeplinkType.DISCOVER_BROWSER)
                if (result?.type === DeeplinkType.DISCOVER_BROWSER) {
                    expect(result.url).toBe(payload)
                }
            },
        )

        it('returns the raw input when the url param is not valid base64', () => {
            const result = parseDeeplink(
                'perawallet://app/discover-browser/?url=not-valid-base64!',
            )
            expect(result?.type).toBe(DeeplinkType.DISCOVER_BROWSER)
            if (result?.type === DeeplinkType.DISCOVER_BROWSER) {
                expect(result.url).toBe('not-valid-base64!')
            }
        })
    })

    describe('Discover Path', () => {
        it('parses discover path', () => {
            // Coverage for new-parser.ts lines 237-243
            const result = parseDeeplink(
                'perawallet://app/discover-path/?path=main/markets',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.DISCOVER_PATH)
        })
    })

    describe('Keyreg', () => {
        it('parses keyreg', () => {
            const result = parseDeeplink(
                `perawallet://app/keyreg/?senderAddress=${TEST_ADDRESS}&type=keyreg`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.CHAIN_ACTION)
            if (result?.type === DeeplinkType.CHAIN_ACTION) {
                expect(result.chainData.sender).toBe(TEST_ADDRESS)
            }
        })

        it('infers offline when no participation keys are present', () => {
            const result = parseDeeplink(
                `perawallet://app/keyreg/?senderAddress=${TEST_ADDRESS}&type=keyreg`,
            )
            expect(result?.type).toBe(DeeplinkType.CHAIN_ACTION)
            if (result?.type === DeeplinkType.CHAIN_ACTION) {
                expect(result.chainData.keyregType).toBe('offline')
            }
        })

        it('infers online from camelCase voteKey', () => {
            const result = parseDeeplink(
                `perawallet://app/keyreg/?senderAddress=${TEST_ADDRESS}&type=keyreg&voteKey=UU8&selkey=lfw&sprfkey=3No&votefst=1300&votelst=11300&votekd=100`,
            )
            expect(result?.type).toBe(DeeplinkType.CHAIN_ACTION)
            if (result?.type === DeeplinkType.CHAIN_ACTION) {
                expect(result.chainData.keyregType).toBe('online')
            }
        })

        // Pera's own links state the intent outright; that wins over inference.
        it('honours an explicit type=offline over inference', () => {
            const result = parseDeeplink(
                `perawallet://app/keyreg/?senderAddress=${TEST_ADDRESS}&type=offline`,
            )
            expect(result?.type).toBe(DeeplinkType.CHAIN_ACTION)
            if (result?.type === DeeplinkType.CHAIN_ACTION) {
                expect(result.chainData.keyregType).toBe('offline')
            }
        })
    })

    describe('Recover Address', () => {
        it('parses recover address', () => {
            // Coverage for new-parser.ts lines 162-169
            const result = parseDeeplink(
                'perawallet://app/recover-address/?mnemonic=test mnemonic',
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.RECOVER_ADDRESS)
            if (result?.type === DeeplinkType.RECOVER_ADDRESS) {
                expect(result.mnemonic).toBe('test mnemonic')
            }
        })
    })

    describe('Receiver Account Selection', () => {
        it('parses receiver account selection', () => {
            // Coverage for new-parser.ts lines 95-102
            const result = parseDeeplink(
                `perawallet://app/receiver-account-selection/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.RECEIVER_ACCOUNT_SELECTION)
            if (result?.type === DeeplinkType.RECEIVER_ACCOUNT_SELECTION) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })
    })

    describe('Address Actions', () => {
        it('parses address actions', () => {
            // Coverage for new-parser.ts lines 104-112
            const result = parseDeeplink(
                `perawallet://app/address-actions/?address=${TEST_ADDRESS}&label=test`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ADDRESS_ACTIONS)
            if (result?.type === DeeplinkType.ADDRESS_ACTIONS) {
                expect(result.address).toBe(TEST_ADDRESS)
                expect(result.label).toBe('test')
            }
        })
    })

    describe('Add Watch Account', () => {
        it('parses add watch account', () => {
            // Coverage for new-parser.ts lines 85-93
            const result = parseDeeplink(
                `perawallet://app/register-watch-account/?address=${TEST_ADDRESS}&label=test`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.ADD_WATCH_ACCOUNT)
            if (result?.type === DeeplinkType.ADD_WATCH_ACCOUNT) {
                expect(result.address).toBe(TEST_ADDRESS)
                expect(result.label).toBe('test')
            }
        })
    })

    describe('Direct Parser Calls', () => {
        it('returns null for invalid app uri', () => {
            // Coverage for new-parser.ts lines 49-51
            expect(parsePerawalletAppUri('perawallet://invalid')).toBeNull()
        })

        it('returns null for account-detail without address', () => {
            // Coverage for new-parser.ts line 288
            expect(
                parseDeeplink('perawallet://app/account-detail/'),
            ).toBeDefined()
            expect(
                parseDeeplink('perawallet://app/account-detail/')?.type,
            ).toBe(DeeplinkType.HOME)
        })

        it('returns null for internal-browser without url', () => {
            // Coverage for new-parser.ts line 297
            expect(
                parseDeeplink('perawallet://app/internal-browser/'),
            ).toBeDefined()
            expect(
                parseDeeplink('perawallet://app/internal-browser/')?.type,
            ).toBe(DeeplinkType.HOME)
        })

        it('returns DISCOVER_PATH for discover-browser without url (fallback to old parser)', () => {
            // Coverage for new-parser.ts line 228
            expect(
                parseDeeplink('perawallet://app/discover-browser/'),
            ).toBeDefined()
            expect(
                parseDeeplink('perawallet://app/discover-browser/')?.type,
            ).toBe(DeeplinkType.DISCOVER_PATH)
        })
    })

    describe('Home', () => {
        it('returns home for just /app/', () => {
            const result = parseDeeplink('perawallet://app/')
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.HOME)
        })

        it('returns home for /app/ with params', () => {
            // Coverage for new-parser.ts lines 306-311
            const result = parseDeeplink('perawallet://app/?foo=bar')
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.HOME)
        })
    })

    describe('Shared Account Import', () => {
        it('parses shared-account-import deeplink', () => {
            const result = parseDeeplink(
                `perawallet://app/shared-account-import/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.SHARED_ACCOUNT_IMPORT)
            if (result?.type === DeeplinkType.SHARED_ACCOUNT_IMPORT) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })

        it('parses legacy joint-account-import deeplink as SHARED_ACCOUNT_IMPORT', () => {
            const result = parseDeeplink(
                `perawallet://app/joint-account-import/?address=${TEST_ADDRESS}`,
            )
            expect(result).toBeDefined()
            expect(result?.type).toBe(DeeplinkType.SHARED_ACCOUNT_IMPORT)
            if (result?.type === DeeplinkType.SHARED_ACCOUNT_IMPORT) {
                expect(result.address).toBe(TEST_ADDRESS)
            }
        })

        it('returns null for shared-account-import without address', () => {
            expect(
                parsePerawalletAppUri(
                    'perawallet://app/shared-account-import/',
                ),
            ).toBeNull()
        })

        it('returns null for legacy joint-account-import without address', () => {
            expect(
                parsePerawalletAppUri('perawallet://app/joint-account-import/'),
            ).toBeNull()
        })
    })

    describe('Edge Cases & Missing Params', () => {
        it('returns null for recover-address without mnemonic', () => {
            // Coverage for new-parser.ts line 170
            expect(
                parsePerawalletAppUri('perawallet://app/recover-address'),
            ).toBeNull()
        })

        it('returns null for wallet-connect without uri', () => {
            // Coverage for new-parser.ts line 180
            expect(
                parsePerawalletAppUri('perawallet://app/wallet-connect'),
            ).toBeNull()
        })

        it('returns null for asset-opt-in without assetId', () => {
            // Coverage for new-parser.ts line 192
            expect(
                parsePerawalletAppUri('perawallet://app/asset-opt-in'),
            ).toBeNull()
        })

        it('returns null for asset-detail without address', () => {
            expect(
                parsePerawalletAppUri('perawallet://app/asset-detail'),
            ).toBeNull()
            expect(
                parsePerawalletAppUri(
                    'perawallet://app/asset-detail?assetId=123',
                ),
            ).toBeNull()
        })

        it('returns null for asset-inbox without address', () => {
            // Coverage for new-parser.ts line 212
            expect(
                parsePerawalletAppUri('perawallet://app/asset-inbox'),
            ).toBeNull()
        })

        it('uses empty string fallback for cards path', () => {
            // Coverage for new-parser.ts line 242
            const result = parsePerawalletAppUri('perawallet://app/cards')
            expect(result).toBeDefined()
            if (result?.type === DeeplinkType.CARDS) {
                expect(result.path).toBe('')
            }
        })
    })
})
