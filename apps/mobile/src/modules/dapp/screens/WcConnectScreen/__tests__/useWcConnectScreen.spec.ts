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

import { Linking } from 'react-native'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSiteSafetyQuery } from '@perawallet/wallet-core-site-safety'
import { useApprovalConfirmedStore } from '@hooks/useApprovalConfirmedStore.web'

const mocks = vi.hoisted(() => ({
    approve: vi.fn(),
    reject: vi.fn(),
    useDappRequest: vi.fn(),
    useSigningAccountsOn: vi.fn(),
    useSelectedAccountId: vi.fn(),
    firstUnreachableChainsNote: vi.fn(),
    allAccounts: [] as unknown[],
    useApprovalArming: vi.fn(),
    useProjectByUrlQuery: vi.fn(),
    selectedNetworks: {} as Record<string, string>,
}))

const NETWORKS: Record<string, { id: string; displayName: string }[]> = {
    algorand: [{ id: 'mainnet', displayName: 'MainNet' }],
    base: [
        { id: 'mainnet', displayName: 'Mainnet' },
        { id: 'sepolia', displayName: 'Sepolia' },
    ],
}

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({
        chainId,
        networkId: mocks.selectedNetworks[chainId] ?? 'mainnet',
    }),
    chainNetworkOf: ({
        chainId,
        networkId,
    }: {
        chainId: string
        networkId: string
    }) => ({
        chain: { algorand: 'Algorand', base: 'Base' }[chainId] ?? chainId,
        network:
            (NETWORKS[chainId] ?? []).find(({ id }) => id === networkId)
                ?.displayName ?? networkId,
    }),
}))

vi.mock('@perawallet/wallet-core-projects', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-projects')
    >()),
    useProjectByUrlQuery: mocks.useProjectByUrlQuery,
}))

vi.mock('../../../hooks/useDappRequest.web', () => ({
    useDappRequest: mocks.useDappRequest,
}))

vi.mock('@hooks/useApprovalArming.web', () => ({
    useApprovalArming: mocks.useApprovalArming,
}))

vi.mock('@hooks/useLanguage')

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    firstPreferredAccountId: (
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    ).firstPreferredAccountId,
    useSigningAccountsOn: mocks.useSigningAccountsOn,
    useSelectedAccountId: mocks.useSelectedAccountId,
    useAllAccounts: () => mocks.allAccounts,
    firstUnreachableChainsNote: mocks.firstUnreachableChainsNote,
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        id: string,
    ) => account.chains[id],
}))

import { useWcConnectScreen } from '../useWcConnectScreen'

const ACCOUNT_A = {
    id: 'account-a',
    name: 'Account A',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: 'AAAA', keyPairId: 'key-a' } },
}
const ACCOUNT_B = {
    id: 'account-b',
    name: 'Account B',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: 'BBBB', keyPairId: 'key-b' } },
}

const PEER = {
    name: 'Test dApp',
    url: 'https://dapp.example',
    icons: ['https://dapp.example/icon.png'],
}

const proposalApproval = (
    overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
    kind: 'connection-proposal',
    requestId: 'connection-proposal-1',
    proposalId: 'proposal-1',
    connectionKind: 'walletconnect-v1',
    origin: 'https://dapp.example',
    peer: PEER,
    requested: {
        networks: ['mainnet'],
        chains: ['algorand'],
        methods: ['algo_signTxn'],
    },
    expiresAt: Date.now() + 60_000,
    ...overrides,
})

const render = (approval: unknown = proposalApproval()) => {
    mocks.useDappRequest.mockReturnValue({
        approval,
        isLoading: false,
        approve: mocks.approve,
        reject: mocks.reject,
    })
    return renderHook(() => useWcConnectScreen())
}

describe('useWcConnectScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.useSigningAccountsOn.mockReturnValue([ACCOUNT_A, ACCOUNT_B])
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: null,
        })
        mocks.useApprovalArming.mockReturnValue(true)
        mocks.useProjectByUrlQuery.mockReturnValue({ data: undefined })
        mocks.selectedNetworks = {}
        mocks.allAccounts = [ACCOUNT_A]
        mocks.firstUnreachableChainsNote.mockReturnValue(null)
    })

    describe('an EVM proposal', () => {
        const EVM_A = {
            id: 'evm-a',
            name: 'EVM A',
            custody: { kind: 'local', seed: null },
            chains: { ethereum: { address: '0xAAAA' } },
        }
        const EVM_B = {
            id: 'evm-b',
            name: 'EVM B',
            custody: { kind: 'local', seed: null },
            chains: { ethereum: { address: '0xBBBB' } },
        }
        const evmProposal = (overrides: Record<string, unknown> = {}) =>
            proposalApproval({
                connectionKind: 'dapp-eip1193',
                requested: {
                    networks: ['mainnet'],
                    chains: ['ethereum'],
                    methods: ['eth_accounts'],
                },
                ...overrides,
            })

        beforeEach(() => {
            mocks.useSigningAccountsOn.mockReturnValue([EVM_A, EVM_B])
            mocks.useSelectedAccountId.mockReturnValue({
                selectedAccountId: 'evm-b',
            })
        })

        // The empty selection is what keeps a decoy under Connect from granting.
        it('starts a page-opened window with no account, so Connect waits for a pick', () => {
            const { result } = render(
                evmProposal({ requesterOrigin: 'https://dapp.example' }),
            )

            expect(result.current.isEvm).toBe(true)
            expect(result.current.selected.size).toBe(0)
            expect(result.current.canConnect).toBe(false)
        })

        it('approves exactly the one account pressed', () => {
            const { result } = render(
                evmProposal({ requesterOrigin: 'https://dapp.example' }),
            )

            act(() => result.current.handleAccountPress('evm-a'))
            act(() => result.current.handleConnect())

            expect([...result.current.selected]).toEqual(['evm-a'])
            expect(mocks.approve).toHaveBeenCalledWith(['0xAAAA'], 'clear')
        })

        it('swaps to the account pressed next, since the chain grants one', () => {
            const { result } = render(
                evmProposal({ requesterOrigin: 'https://dapp.example' }),
            )

            act(() => result.current.handleAccountPress('evm-a'))
            act(() => result.current.handleAccountPress('evm-b'))
            act(() => result.current.handleConnect())

            expect([...result.current.selected]).toEqual(['evm-b'])
            expect(mocks.approve).toHaveBeenCalledWith(['0xBBBB'], 'clear')
        })

        it('keeps the account picked when it is pressed again', () => {
            const { result } = render(
                evmProposal({ requesterOrigin: 'https://dapp.example' }),
            )

            act(() => result.current.handleAccountPress('evm-a'))
            act(() => result.current.handleAccountPress('evm-a'))

            expect([...result.current.selected]).toEqual(['evm-a'])
        })

        it('preselects the active account for a pairing the user started', () => {
            const { result } = render(evmProposal())

            expect([...result.current.selected]).toEqual(['evm-b'])
            expect(result.current.canConnect).toBe(true)
        })

        it('ignores a press before the window is armed', () => {
            mocks.useApprovalArming.mockReturnValue(false)
            const { result } = render(
                evmProposal({ requesterOrigin: 'https://dapp.example' }),
            )

            act(() => result.current.handleAccountPress('evm-a'))

            expect(result.current.selected.size).toBe(0)
        })
    })

    it('is not an EVM proposal on Algorand', () => {
        const { result } = render()

        expect(result.current.isEvm).toBe(false)
    })

    it("explains an empty account list with the kind's note for the requested chain", () => {
        mocks.useSigningAccountsOn.mockReturnValue([])
        mocks.firstUnreachableChainsNote.mockReturnValue(
            'kind.unreachable_note',
        )

        const { result } = render()

        expect(result.current.accounts).toEqual([])
        expect(result.current.noAccountsNote).toBe('kind.unreachable_note')
        expect(mocks.firstUnreachableChainsNote).toHaveBeenCalledWith(
            [ACCOUNT_A],
            [result.current.chainId],
        )
    })

    it('falls back to the generic copy when no kind says why', () => {
        mocks.useSigningAccountsOn.mockReturnValue([])

        const { result } = render()

        expect(result.current.noAccountsNote).toBe(
            'walletconnect.request.no_accounts',
        )
    })

    it('exposes the proposal peer and its requested methods as the permissions list', () => {
        const { result } = render()

        expect(result.current.peer).toEqual(PEER)
        expect(result.current.permissions).toEqual([
            'view-accounts',
            'approve-transactions',
        ])
    })

    it('offers the accounts that can sign on the proposal’s chain', () => {
        const { result } = render(
            proposalApproval({
                connectionKind: 'dapp-eip1193',
                requesterOrigin: 'https://dapp.example',
                requested: {
                    networks: ['mainnet'],
                    chains: ['ethereum'],
                    methods: ['eth_accounts'],
                },
            }),
        )

        expect(result.current.chainId).toBe('ethereum')
        expect(mocks.useSigningAccountsOn).toHaveBeenLastCalledWith([
            'ethereum',
        ])
    })

    it('stays on Algorand until a proposal has loaded', () => {
        const { result } = render(null)

        expect(result.current.chainId).toBe('algorand')
        expect(mocks.useSigningAccountsOn).toHaveBeenLastCalledWith([
            'algorand',
        ])
    })

    describe('chain and network', () => {
        const baseProposal = () =>
            proposalApproval({
                connectionKind: 'dapp-eip1193',
                requesterOrigin: 'https://dapp.example',
                requested: {
                    networks: ['sepolia'],
                    chains: ['base'],
                    methods: ['eth_accounts'],
                },
            })

        it('names another chain and the wallet’s network on it', () => {
            mocks.selectedNetworks = { base: 'sepolia' }

            const { result } = render(baseProposal())

            expect(result.current.chainNetwork).toEqual({
                chain: 'Base',
                network: 'Sepolia',
            })
        })

        it('falls back to the raw ids when the chain or network has no display name', () => {
            mocks.selectedNetworks = { zora: 'testnet' }

            const { result } = render(
                proposalApproval({
                    requested: {
                        networks: ['testnet'],
                        chains: ['zora'],
                        methods: ['eth_accounts'],
                    },
                }),
            )

            expect(result.current.chainNetwork).toEqual({
                chain: 'zora',
                network: 'testnet',
            })
        })

        it('names nothing for an Algorand proposal, whose network the testnet indicator already states', () => {
            expect(render().result.current.chainNetwork).toBeUndefined()
        })

        it('checks every chain’s peer url against the dApp registry on Algorand’s network', () => {
            mocks.selectedNetworks = { algorand: 'testnet', base: 'sepolia' }

            render(baseProposal())

            expect(mocks.useProjectByUrlQuery).toHaveBeenLastCalledWith({
                scope: { chainId: 'algorand', networkId: 'testnet' },
                url: 'https://dapp.example',
                isEnabled: true,
            })
        })
    })

    describe('registry verification tier', () => {
        const PROJECT = {
            url: 'https://dapp.example',
            verificationTier: 'verified',
        }

        it('shows a positive tier when the requesting tab is the registered site', () => {
            mocks.useProjectByUrlQuery.mockReturnValue({ data: PROJECT })

            const { result } = render(
                proposalApproval({ requesterOrigin: 'https://dapp.example' }),
            )

            expect(result.current.verificationTier).toBe('verified')
        })

        it('withholds a positive tier from a tab asserting another site’s url', () => {
            mocks.useProjectByUrlQuery.mockReturnValue({ data: PROJECT })

            const { result } = render(
                proposalApproval({ requesterOrigin: 'https://evil.example' }),
            )

            expect(result.current.verificationTier).toBeUndefined()
        })

        it('still flags a suspicious site', () => {
            mocks.useProjectByUrlQuery.mockReturnValue({
                data: { ...PROJECT, verificationTier: 'suspicious' },
            })

            const { result } = render(
                proposalApproval({ requesterOrigin: 'https://evil.example' }),
            )

            expect(result.current.verificationTier).toBe('suspicious')
        })
    })

    it('pre-selects the active account when it has an address on the proposal’s chain', () => {
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: 'account-evm',
        })
        mocks.useSigningAccountsOn.mockReturnValue([
            {
                ...ACCOUNT_A,
                id: 'account-evm',
                chains: { ethereum: { address: '0xEVM', keyPairId: 'key' } },
            },
        ])
        const { result } = render(
            proposalApproval({
                requested: {
                    networks: ['mainnet'],
                    chains: ['ethereum'],
                    methods: [],
                },
            }),
        )

        expect([...result.current.selected]).toEqual(['account-evm'])
    })

    it('cannot connect until an account is picked, then approves with exactly those accounts', () => {
        const { result } = render()

        expect(result.current.canConnect).toBe(false)

        act(() => {
            result.current.handleAccountPress('account-b')
        })
        expect(result.current.canConnect).toBe(true)

        act(() => {
            result.current.handleConnect()
        })
        expect(mocks.approve).toHaveBeenCalledWith(['BBBB'], 'clear')
    })

    it('approves an account by its address on the proposal’s chain, not its first chain', () => {
        const universal = {
            ...ACCOUNT_A,
            chains: {
                algorand: { address: 'AAAA', keyPairId: 'key-a' },
                ethereum: { address: '0xAAAA', keyPairId: 'key-a' },
            },
        }
        mocks.useSigningAccountsOn.mockReturnValue([universal])
        const { result } = render(
            proposalApproval({
                requested: {
                    networks: ['mainnet'],
                    chains: ['ethereum'],
                    methods: ['eth_accounts'],
                },
            }),
        )

        act(() => result.current.handleAccountPress('account-a'))
        act(() => result.current.handleConnect())

        expect(mocks.approve).toHaveBeenCalledWith(['0xAAAA'], 'clear')
    })

    it('approves several accounts in the order they were picked', () => {
        const { result } = render()

        act(() => result.current.handleAccountPress('account-b'))
        act(() => result.current.handleAccountPress('account-a'))
        act(() => result.current.handleConnect())

        expect(mocks.approve).toHaveBeenCalledWith(['BBBB', 'AAAA'], 'clear')
    })

    it('does not approve a picked account that stopped being offered', () => {
        const { result, rerender } = render()
        act(() => result.current.handleAccountPress('account-a'))
        act(() => result.current.handleAccountPress('account-b'))

        mocks.useSigningAccountsOn.mockReturnValue([ACCOUNT_B])
        rerender()
        act(() => result.current.handleConnect())
        expect(mocks.approve).toHaveBeenCalledWith(['BBBB'], 'clear')
    })

    it('sends no grant when every picked account stopped being offered', () => {
        const { result, rerender } = render()
        act(() => result.current.handleAccountPress('account-a'))

        mocks.useSigningAccountsOn.mockReturnValue([])
        rerender()
        act(() => result.current.handleConnect())

        expect(mocks.approve).not.toHaveBeenCalled()
        expect(result.current.canConnect).toBe(false)
    })

    describe('site safety', () => {
        afterEach(() => {
            vi.mocked(useSiteSafetyQuery).mockReturnValue({
                verdict: { kind: 'clear' },
                isChecking: false,
            })
        })

        it('checks the tab that sent the request before the claimed url', () => {
            render(proposalApproval({ requesterOrigin: 'https://tab.example' }))

            expect(useSiteSafetyQuery).toHaveBeenLastCalledWith({
                urls: ['https://tab.example', PEER.url],
                isEnabled: true,
            })
        })

        it('cannot connect to a blocked site, even with an account picked', () => {
            vi.mocked(useSiteSafetyQuery).mockReturnValue({
                verdict: {
                    kind: 'blocked',
                    host: 'dapp.example',
                    reason: 'phishing-list',
                },
                isChecking: false,
            })
            const { result } = render()

            act(() => {
                result.current.handleAccountPress('account-b')
            })
            act(() => {
                result.current.handleConnect()
            })

            expect(result.current.canConnect).toBe(false)
            expect(mocks.approve).not.toHaveBeenCalled()
        })

        it('neither verifies nor flags a site that could not be checked, and reports what was shown', () => {
            vi.mocked(useSiteSafetyQuery).mockReturnValue({
                verdict: { kind: 'unchecked', host: 'dapp.example' },
                isChecking: false,
            })
            mocks.useProjectByUrlQuery.mockReturnValue({
                data: { url: PEER.url, verificationTier: 'verified' },
            })
            const { result } = render(
                proposalApproval({ requesterOrigin: 'https://dapp.example' }),
            )

            expect(result.current.verificationTier).toBeUndefined()
            act(() => result.current.handleAccountPress('account-b'))
            expect(result.current.canConnect).toBe(false)
            act(() => result.current.siteSafety.handleContinueUnchecked())
            act(() => result.current.handleConnect())

            expect(mocks.approve).toHaveBeenCalledWith(
                expect.any(Array),
                'unchecked',
            )
        })

        it('shows suspicious for a flagged site the registry verifies', () => {
            vi.mocked(useSiteSafetyQuery).mockReturnValue({
                verdict: {
                    kind: 'look-alike',
                    host: 'dapp.example',
                    imitates: { name: 'Uniswap', domain: 'uniswap.org' },
                },
                isChecking: false,
            })
            mocks.useProjectByUrlQuery.mockReturnValue({
                data: { url: PEER.url, verificationTier: 'verified' },
            })

            const { result } = render(
                proposalApproval({ requesterOrigin: 'https://dapp.example' }),
            )

            expect(result.current.verificationTier).toBe('suspicious')
        })
    })

    describe('once the grant is delivered', () => {
        afterEach(() => {
            useApprovalConfirmedStore.getState().resetState()
        })

        it('swaps the spinner for the confirmed state', () => {
            const { result } = render()
            act(() => result.current.handleAccountPress('account-b'))
            act(() => result.current.handleConnect())
            expect(result.current.isConnecting).toBe(true)

            act(() => useApprovalConfirmedStore.getState().setConfirmed())

            expect(result.current.isConfirmed).toBe(true)
            expect(result.current.isConnecting).toBe(false)
        })

        it('does not approve a second time from the confirmed button', () => {
            const { result } = render()
            act(() => result.current.handleAccountPress('account-b'))
            act(() => result.current.handleConnect())
            act(() => useApprovalConfirmedStore.getState().setConfirmed())

            act(() => result.current.handleConnect())

            expect(mocks.approve).toHaveBeenCalledTimes(1)
        })
    })

    it('never approves an empty grant even if the handler is invoked directly', () => {
        const { result } = render()

        act(() => {
            result.current.handleConnect()
        })

        expect(mocks.approve).not.toHaveBeenCalled()
    })

    it('toggles a selected account back off', () => {
        const { result } = render()

        act(() => {
            result.current.handleAccountPress('account-a')
        })
        act(() => {
            result.current.handleAccountPress('account-a')
        })

        expect(result.current.canConnect).toBe(false)
    })

    it('seeds the selection with the active account when it can sign', () => {
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: 'account-b',
        })
        const { result } = render()

        expect(result.current.selected.has('account-b')).toBe(true)
        expect(result.current.canConnect).toBe(true)
    })

    it('seeds once the account store rehydrates after the proposal', () => {
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: 'account-b',
        })
        mocks.useSigningAccountsOn.mockReturnValue([])
        const { result, rerender } = render()

        expect(result.current.selected.size).toBe(0)

        mocks.useSigningAccountsOn.mockReturnValue([ACCOUNT_A, ACCOUNT_B])
        rerender()

        expect(result.current.selected.has('account-b')).toBe(true)
    })

    it('pre-checks nothing for a page-initiated proposal', () => {
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: 'account-b',
        })
        const { result } = render(
            proposalApproval({ requesterOrigin: 'https://dapp.example' }),
        )

        expect(result.current.selected.size).toBe(0)
        expect(result.current.canConnect).toBe(false)
    })

    it('ignores a press on an account before the window is armed', () => {
        mocks.useApprovalArming.mockReturnValue(false)
        const { result } = render()

        act(() => result.current.handleAccountPress('account-a'))

        expect(result.current.selected.size).toBe(0)
    })

    it('cannot connect before the window is armed, even with an account picked', () => {
        mocks.useApprovalArming.mockReturnValue(false)
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: 'account-b',
        })
        const { result } = render()

        expect(result.current.canConnect).toBe(false)
        act(() => result.current.handleConnect())
        expect(mocks.approve).not.toHaveBeenCalled()
    })

    it('pre-checks nothing when the active account cannot sign', () => {
        // A watch-only active account would otherwise arrive pre-selected and
        // fail on approve.
        mocks.useSelectedAccountId.mockReturnValue({
            selectedAccountId: 'account-z',
        })
        const { result } = render()

        expect(result.current.canConnect).toBe(false)
    })

    it('rejects on cancel', () => {
        const { result } = render()

        act(() => {
            result.current.handleCancel()
        })

        expect(mocks.reject).toHaveBeenCalledTimes(1)
        expect(mocks.approve).not.toHaveBeenCalled()
    })

    it('surfaces the browser-verified requester origin untouched, with its host as the label', () => {
        const { result } = render(
            proposalApproval({ requesterOrigin: 'https://real-tab.example' }),
        )

        expect(result.current.requesterOrigin).toBe('https://real-tab.example')
        expect(result.current.requesterOriginLabel).toBe('real-tab.example')
    })

    it('cleans the peer-asserted name of bidi controls and clamps its length', () => {
        const { result } = render(
            proposalApproval({
                peer: { ...PEER, name: `Pera\u202E${'x'.repeat(200)}` },
            }),
        )

        expect(result.current.peerName).not.toContain('\u202E')
        expect(Array.from(result.current.peerName).length).toBeLessThanOrEqual(
            60,
        )
    })

    describe('requester origin vs the peer’s own url claim', () => {
        it('treats a matching origin as not distinct, so the header shows only the badge', () => {
            const { result } = render(
                proposalApproval({
                    origin: 'https://dapp.example',
                    requesterOrigin: 'https://dapp.example',
                }),
            )

            expect(result.current.isRequesterOriginDistinct).toBe(false)
        })

        it('ignores a path or trailing slash on the peer url when comparing', () => {
            // A peer url routinely carries a path while requesterOrigin is
            // always bare; a raw comparison would name the origin twice on
            // every ordinary connection.
            for (const peerUrl of [
                'https://dapp.example/',
                'https://dapp.example/connect?x=1',
                'https://dapp.example:443/deep/path#frag',
            ]) {
                const { result } = render(
                    proposalApproval({
                        origin: peerUrl,
                        requesterOrigin: 'https://dapp.example',
                    }),
                )
                expect(result.current.isRequesterOriginDistinct).toBe(false)
            }
        })

        it('reports a genuinely different origin as distinct, so the spoof stays visible', () => {
            // A page can pair while asserting someone else's url; the badge
            // must not silently vouch for it.
            const { result } = render(
                proposalApproval({
                    origin: 'https://trusted-looking.example',
                    requesterOrigin: 'https://evil.example',
                }),
            )

            expect(result.current.isRequesterOriginDistinct).toBe(true)
        })

        it('treats a different port or scheme as distinct', () => {
            for (const peerUrl of [
                'https://dapp.example:8443',
                'http://dapp.example',
            ]) {
                const { result } = render(
                    proposalApproval({
                        origin: peerUrl,
                        requesterOrigin: 'https://dapp.example',
                    }),
                )
                expect(result.current.isRequesterOriginDistinct).toBe(true)
            }
        })

        it('treats an unparseable peer url as distinct rather than vouching for it', () => {
            const { result } = render(
                proposalApproval({
                    origin: 'not a url',
                    requesterOrigin: 'https://real-tab.example',
                }),
            )

            expect(result.current.isRequesterOriginDistinct).toBe(true)
        })

        it('is never distinct when there is no requester origin to compare', () => {
            expect(render().result.current.isRequesterOriginDistinct).toBe(
                false,
            )
        })
    })

    it('reports no requester origin for a user-initiated pairing', () => {
        // A pasted URI / QR scan has no requesting tab — the header must not
        // then claim a verified origin.
        expect(render().result.current.requesterOrigin).toBeUndefined()
    })

    it('exposes no peer for an approval of another kind', () => {
        const { result } = render({
            kind: 'connection-error',
            requestId: 'x',
            origin: 'https://x.example',
        })

        expect(result.current.peer).toBe(null)
        expect(result.current.permissions).toEqual([])
    })

    describe('peer url link', () => {
        beforeEach(() => {
            vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
        })

        it.each([
            'javascript:alert(document.cookie)',
            'data:text/html,<script>alert(1)</script>',
            'file:///etc/passwd',
            'http://dapp.example',
            '//evil.example',
        ])('does not open %j', url => {
            const { result } = render(
                proposalApproval({ peer: { ...PEER, url } }),
            )

            act(() => result.current.handlePressUrl())

            expect(Linking.openURL).not.toHaveBeenCalled()
            expect(result.current.canOpenPeerUrl).toBe(false)
        })

        it('opens an https peer url in a new tab', () => {
            const { result } = render()

            act(() => result.current.handlePressUrl())

            expect(Linking.openURL).toHaveBeenCalledWith('https://dapp.example')
        })

        it('labels the peer url without its scheme and marks it openable', () => {
            const { result } = render()

            expect(result.current.peerUrlLabel).toBe('dapp.example')
            expect(result.current.canOpenPeerUrl).toBe(true)
        })

        it('labels only the host, in punycode, so a homoglyph or a long path cannot pass for the real site', () => {
            const { result } = render(
                proposalApproval({
                    peer: { ...PEER, url: 'https://\u0430pple.com/login/x' },
                }),
            )

            expect(result.current.peerUrlLabel).toBe('xn--pple-43d.com')
        })
    })
})
