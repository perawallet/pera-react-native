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

// @vitest-environment jsdom
import { beforeEach, vi } from 'vitest'
import {
    accountsChainAdapters,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { cardContractTests } from '@perawallet/wallet-core-card/testing'

const { getAlgorandClient, submit, submitWithFeeDelegation } = vi.hoisted(
    () => ({
        getAlgorandClient: vi.fn(),
        submit: vi.fn(async () => ({ txIds: [] })),
        submitWithFeeDelegation: vi.fn(async () => undefined),
    }),
)
vi.mock('../../blockchain', async () => ({
    ...(await vi.importActual<object>('../../blockchain')),
    getAlgorandClient,
}))
// A deployed switch contract; the delegation leg before the on-chain check is
// covered in useAlgorandCardAutoDraw.spec.
vi.mock('../config', async () => ({
    algorandCardConfig: () => ({
        mainAppId: '111',
        killswitchAppId: '222',
        autoDrawProgramHash: '',
        usdcAssetId: '10458941',
    }),
}))
vi.mock('../escrow/lsig', async () => ({
    ...(await vi.importActual<object>('../escrow/lsig')),
    compileAutoDrawProgram: async () => new Uint8Array([6, 129, 1]),
}))
// The escrow calls' own builds are covered in withdrawal.spec; here they only
// need to hand the adapter a real transaction to wrap.
vi.mock('../escrow/withdrawal', async () => {
    const { makeTestAddress, makeTestPaymentTx } =
        await import('../../signing/__tests__/transactions')
    const build = async () => [
        makeTestPaymentTx(makeTestAddress(1), { receiver: makeTestAddress(2) }),
    ]
    return {
        ...(await vi.importActual<object>('../escrow/withdrawal')),
        algorandEscrowWithdrawals: {
            buildRequest: build,
            buildWithdraw: build,
            buildCancel: build,
            getPending: async () => null,
            getWaitTimeSeconds: async () => null,
        },
    }
})
vi.mock('@perawallet/wallet-core-card', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-card')),
    postAutoDrawDelegation: async () => undefined,
}))
vi.mock('@perawallet/wallet-core-signing', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-signing')),
    useProgramSigner: () => ({ signProgram: async () => new Uint8Array(64) }),
    encodeProgramAccount: () => new Uint8Array([9]),
    useSignAndSubmitGroup: () => ({ submit }),
}))
vi.mock('../../fee-delegation', () => ({
    useFeeDelegation: () => ({ submitWithFeeDelegation }),
}))
vi.mock('../../accounts/vocabulary', async () => ({
    ...(await vi.importActual<object>('../../accounts/vocabulary')),
    canSignArc60: () => true,
}))

import { ABIType } from 'algosdk'
import { AlgodError } from '../../blockchain'
import { algorandAccountsAdapter } from '../../accounts/adapter'
import { seedAuthority } from '../../accounts/__tests__/seedAuthority'
import { algorandCardAdapter } from '../adapter'

const ADDRESS = 'A4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DVZ36IB4'
const CARD_ADDRESS =
    'YHHOHURTKJF7VK6UAETAACBGAK3E4XZ4U3HTX7WACDKJCVBWTNCFBAWFRQ'
const CARD_DATA_TYPE = ABIType.from('(address,address,uint64,uint64)')
const REKEYED_ADDRESS = 'REKEYED'
const algorandAccount = (address: string) =>
    ({
        id: address,
        custody: { kind: 'local', seed: null },
        chains: { algorand: { address } },
    }) as unknown as WalletAccount
const signData = { data: 'ZGF0YQ==', authenticatorData: 'YXV0aA==' }

const arrangeClient = (client: object) =>
    getAlgorandClient.mockReturnValue({
        setDefaultValidityWindow: vi.fn(),
        setDefaultSigner: vi.fn(),
        ...client,
    })

const TESTNET: ChainScope = { chainId: 'algorand', networkId: 'testnet' }

beforeEach(() => {
    accountsChainAdapters.reset()
    accountsChainAdapters.register(algorandAccountsAdapter)
    seedAuthority(REKEYED_ADDRESS, ADDRESS, TESTNET)
})

cardContractTests(() => algorandCardAdapter, {
    scope: TESTNET,
    unconfiguredScope: { chainId: 'algorand', networkId: 'betanet' },
    delegationApproval: {
        address: ADDRESS,
        currency: 'usdc',
        txId: 'TX1',
        signData,
        signature: 'c2ln',
        token: 'tok',
    },
    balance: {
        address: ADDRESS,
        assetId: '10458941',
        arrangeNoHolding: () =>
            arrangeClient({
                client: {
                    algod: {
                        accountInformation: () => ({
                            do: async () => ({ assets: [] }),
                        }),
                    },
                },
            }),
    },
    deposit: {
        params: { sender: ADDRESS, cardAddress: ADDRESS, amount: 1n },
        arrangeBuild: () =>
            arrangeClient({
                newGroup: () => ({
                    addAssetTransfer: vi.fn(),
                    build: async () => ({
                        transactions: [{ txn: { sender: 'SENDER' } }],
                    }),
                }),
            }),
    },
    withdrawal: {
        params: {
            scope: { chainId: 'algorand', networkId: 'testnet' },
            sender: ADDRESS,
            cardAddress: ADDRESS,
            amount: 1n,
        },
        arrangeBuild: () => {},
    },
    eligibility: {
        account: algorandAccount(ADDRESS),
        ineligibleAccount: algorandAccount(REKEYED_ADDRESS),
    },
    insufficientBalanceError: new AlgodError('overspend', {} as never),
    ownLegNetwork: 'algorand',
    foreignLegNetwork: 'linea',
    autoDraw: {
        account: algorandAccount(ADDRESS),
        address: ADDRESS,
        cardAddress: ADDRESS,
        // The switch's per-(account, asset) box exists exactly while it is on.
        arrangeState: enabled =>
            arrangeClient({
                client: {
                    algod: {
                        getApplicationBoxByName: () => ({
                            do: async () => {
                                if (!enabled) {
                                    throw Object.assign(new Error('box'), {
                                        response: { status: 404 },
                                    })
                                }
                                return { value: new Uint8Array() }
                            },
                        }),
                    },
                },
            }),
        submissions: () =>
            submit.mock.calls.length +
            submitWithFeeDelegation.mock.calls.length,
    },
    cardOwner: {
        wallet: { address: CARD_ADDRESS, network: 'algorand' },
        ownerAddress: ADDRESS,
        // W3Card's `cards` box exists exactly for a card, holding its owner.
        arrangeOwner: isCard =>
            arrangeClient({
                client: {
                    algod: {
                        getApplicationBoxByName: () => ({
                            do: async () => {
                                if (!isCard) {
                                    throw Object.assign(new Error('box'), {
                                        response: { status: 404 },
                                    })
                                }
                                return {
                                    value: CARD_DATA_TYPE.encode([
                                        ADDRESS,
                                        CARD_ADDRESS,
                                        0n,
                                        0n,
                                    ]),
                                }
                            },
                        }),
                    },
                },
            }),
    },
})
