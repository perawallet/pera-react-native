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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { secrets, commitSecret, hasSecret, removeSecret } = vi.hoisted(() => {
    const secrets = new Map<string, string>()
    return {
        secrets,
        commitSecret: vi.fn(),
        hasSecret: vi.fn((id: string) => secrets.has(id)),
        removeSecret: vi.fn(async (id: string) => {
            secrets.delete(id)
        }),
    }
})

vi.mock('@perawallet/wallet-core-kms', () => ({
    commitSecret,
    hasSecret,
    removeSecret,
    listSecretIds: () => [...secrets.keys()],
    withSecret: vi.fn(async () => null),
    zeroBytes: vi.fn(),
}))

import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useCardSessionStore } from '../../store/session-store'
import { useCardStore } from '../../store/ux-store'
import {
    settleLegacyCardSession,
    type LegacyCardSessionEvidence,
} from '../settleLegacyCardSession'
import type { LegacyCardSession } from '../../models'

const ACCESS = 'baanx-access-token'
const REFRESH = 'baanx-refresh-token'
const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

const ONLY_MAINNET = { hasUsedMainnet: true, hasUsedTestNetwork: false }
const BOTH = { hasUsedMainnet: true, hasUsedTestNetwork: true }
const ONLY_TEST = { hasUsedMainnet: false, hasUsedTestNetwork: true }
const NEITHER = { hasUsedMainnet: false, hasUsedTestNetwork: false }

let events: MigrationOutcomeEvent[] = []
const settleEvents = () =>
    events.filter(
        event => event.migrationId === 'card-session-store/settle-network',
    )

const givenStore = async (legacySession: LegacyCardSession) => {
    getProvider().keyValueStorage.setItem(
        'card-session-store',
        JSON.stringify({
            state: { authenticatedScopeKeys: [], legacySession },
            version: 2,
        }),
    )
    await useCardSessionStore.persist.rehydrate()
}

const givenTokens = () => {
    secrets.set(ACCESS, 'mainnet-access-bytes')
    secrets.set(REFRESH, 'mainnet-refresh-bytes')
}

const givenCardOn = (
    scope: typeof MAINNET | typeof TESTNET,
    cardUserId: string | null = 'user-1',
) => {
    useCardStore.getState().setEscrowCard({
        cardAddress: 'CARD',
        ownerAddress: 'OWNER',
        scope,
        txId: 'TX',
    })
    useCardStore.setState({ cardUserId })
}

const relaunch = () => useCardSessionStore.persist.rehydrate()

// Not "never called": resetting the card store removes its login password.
const expectNoTokenRemoved = () => {
    expect(removeSecret).not.toHaveBeenCalledWith(ACCESS)
    expect(removeSecret).not.toHaveBeenCalledWith(REFRESH)
}

const expectKeptForMainnet = () => {
    expect(Object.fromEntries(secrets)).toEqual({
        [ACCESS]: 'mainnet-access-bytes',
        [REFRESH]: 'mainnet-refresh-bytes',
    })
    expectNoTokenRemoved()
    expect(commitSecret).not.toHaveBeenCalled()
    expect(useCardSessionStore.getState()).toMatchObject({
        legacySession: 'settled',
        authenticatedScopeKeys: ['algorand/mainnet'],
    })
}

const expectDropped = () => {
    expect([...secrets.keys()]).toEqual([])
    expect(useCardSessionStore.getState()).toMatchObject({
        legacySession: 'settled',
        authenticatedScopeKeys: [],
    })
}

const expectUntouched = (legacySession: LegacyCardSession) => {
    expect([...secrets.keys()]).toEqual([ACCESS, REFRESH])
    expectNoTokenRemoved()
    expect(useCardSessionStore.getState()).toMatchObject({
        legacySession,
        authenticatedScopeKeys: [],
    })
}

describe('settleLegacyCardSession', () => {
    beforeEach(() => {
        secrets.clear()
        useCardSessionStore.getState().resetState()
        useCardStore.getState().resetState()
        vi.clearAllMocks()
        setMigrationOutcomeSink(null)
        events = []
        setMigrationOutcomeSink(event => events.push(event))
        events = []
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
    })

    it.each(['unknown', 'signed-in', 'signed-out'] as const)(
        'settles as signed out when the slot holds nothing and the store says %s',
        async legacySession => {
            await givenStore(legacySession)

            await settleLegacyCardSession(null)

            expectDropped()
            expectNoTokenRemoved()
            expect(settleEvents()).toEqual([])
        },
    )

    it('leaves a settled slot alone, whatever the evidence says now', async () => {
        givenTokens()
        await givenStore('settled')
        useCardSessionStore.getState().setAuthenticated(MAINNET, true)

        await settleLegacyCardSession(BOTH)

        expectKeptForMainnet()
    })

    it('removes the leftovers of a logout', async () => {
        givenTokens()
        await givenStore('signed-out')

        await settleLegacyCardSession(ONLY_MAINNET)

        expectDropped()
        expect(settleEvents()).toEqual([])
    })

    it.each<[string, LegacyCardSession, LegacyCardSessionEvidence | null]>([
        ['the owner of the slot is unknown', 'unknown', ONLY_MAINNET],
        ['a store did not hydrate', 'signed-in', null],
        ['no deployment ever registered a device', 'signed-in', NEITHER],
    ])('defers when %s', async (_case, legacySession, evidence) => {
        givenTokens()
        await givenStore(legacySession)

        await settleLegacyCardSession(evidence)

        expectUntouched(legacySession)
        expect(settleEvents()).toEqual([
            {
                mechanism: 'persisted-store',
                migrationId: 'card-session-store/settle-network',
                operation: 'run',
                outcome: 'deferred',
                reason: 'not-hydrated',
            },
        ])
    })

    it('keeps the tokens for mainnet when the signed-in user has a mainnet card, even after developer mode', async () => {
        givenTokens()
        await givenStore('signed-in')
        givenCardOn(MAINNET)

        await settleLegacyCardSession(BOTH)

        expectKeptForMainnet()
        expect(settleEvents()).toEqual([])
    })

    it('drops a session whose card was made on testnet', async () => {
        givenTokens()
        await givenStore('signed-in')
        givenCardOn(TESTNET)

        await settleLegacyCardSession(ONLY_MAINNET)

        expectDropped()
    })

    it('keeps a user still in KYC, with no card, who only ever used mainnet', async () => {
        givenTokens()
        await givenStore('signed-in')

        await settleLegacyCardSession(ONLY_MAINNET)

        expectKeptForMainnet()
    })

    it.each<[string, LegacyCardSessionEvidence]>([
        ['also used developer mode', BOTH],
        ['only used a test network', ONLY_TEST],
    ])('signs out a user with no card who %s', async (_case, evidence) => {
        givenTokens()
        await givenStore('signed-in')

        await settleLegacyCardSession(evidence)

        expectDropped()
    })

    it('signs out after developer mode when a mainnet card has no recorded user', async () => {
        givenTokens()
        await givenStore('signed-in')
        givenCardOn(MAINNET, null)

        await settleLegacyCardSession(BOTH)

        expectDropped()
    })

    it('does not read a card from another network as mainnet when its user is unknown', async () => {
        givenTokens()
        await givenStore('signed-in')
        givenCardOn(TESTNET, null)

        await settleLegacyCardSession(ONLY_MAINNET)

        expectDropped()
    })

    it('settles on the next launch after a crash before the store write', async () => {
        givenTokens()
        await givenStore('signed-in')
        vi.spyOn(
            getProvider().keyValueStorage,
            'setItem',
        ).mockImplementationOnce(() => {
            throw new Error('disk full')
        })

        await expect(
            settleLegacyCardSession(ONLY_MAINNET),
        ).resolves.toBeUndefined()
        expect(settleEvents()).toEqual([
            expect.objectContaining({ outcome: 'failed', reason: 'threw' }),
        ])
        await relaunch()
        expect(useCardSessionStore.getState().legacySession).toBe('signed-in')

        await settleLegacyCardSession(ONLY_MAINNET)

        expectKeptForMainnet()
    })

    it('finishes a removal a crash cut in half', async () => {
        givenTokens()
        await givenStore('signed-in')
        removeSecret
            .mockImplementationOnce(async id => {
                secrets.delete(id)
            })
            .mockRejectedValueOnce(new Error('killed'))

        await settleLegacyCardSession(BOTH)

        expect([...secrets.keys()]).toEqual([REFRESH])
        expect(useCardSessionStore.getState().legacySession).toBe('signed-in')

        await relaunch()
        await settleLegacyCardSession(BOTH)

        expectDropped()
    })

    it('does not settle while a token it removed is still there', async () => {
        givenTokens()
        await givenStore('signed-out')
        removeSecret.mockImplementationOnce(async () => {})

        await settleLegacyCardSession(ONLY_MAINNET)

        expect(useCardSessionStore.getState().legacySession).toBe('signed-out')
        expect(settleEvents()).toEqual([
            expect.objectContaining({
                outcome: 'failed',
                reason: 'write-failed',
            }),
        ])

        await settleLegacyCardSession(ONLY_MAINNET)

        expectDropped()
    })

    it('never puts a token in an event', async () => {
        givenTokens()
        await givenStore('signed-in')
        removeSecret.mockRejectedValueOnce(new Error('mainnet-access-bytes'))

        await settleLegacyCardSession(BOTH)

        expect(events).toHaveLength(1)
        expect(JSON.stringify(events)).not.toContain('-bytes')
    })
})
