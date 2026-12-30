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

// An address that came from an NFD name is saved as a contact, added as a
// shared account participant or watched only once the NFD application on chain
// confirms it: the real search, adapter and NFD algod reads, with only the
// network answering from MSW. Copy is asserted by key: this project renders
// i18n keys.

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { onlineManager } from '@tanstack/react-query'
import { generateAccount } from 'algosdk'
import { Notifier } from 'react-native-notifier'
import { http, HttpResponse, server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { isElementDisabled } from '@test-utils/rnw'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { useContactsStore } from '@perawallet/wallet-core-contacts'
import { mockNameSearch } from '@perawallet/wallet-core-names/test-handlers'
import { AddContactScreen } from '@modules/contacts/screens/AddContactScreen/AddContactScreen'
import { useMultisigCreationStore } from '@modules/multisig'
import { CreateMultisigScreen } from '@modules/multisig/screens/CreateMultisigScreen/CreateMultisigScreen'
import { NameAccountScreen } from '@modules/onboarding/screens/NameAccountScreen/NameAccountScreen'
import { WatchAccountScreen } from '@modules/onboarding/screens/WatchAccountScreen/WatchAccountScreen'
import { addressOf } from './__fixtures__/accounts'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

const APP_ID = 1234
const MAINNET_NFD_REGISTRY_APP_ID = '760937186'
const DAY_SECONDS = 86_400

const newAccount = () => {
    const { addr } = generateAccount()
    return { address: addr.toString(), publicKey: addr.publicKey }
}

const ALICE = newAccount()
const OTHER = newAccount()

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

const uint64Bytes = (value: number) => {
    const bytes = Buffer.alloc(8)
    bytes.writeBigUInt64BE(BigInt(value))
    return bytes
}

const registryBoxValue = () =>
    Buffer.concat([uint64Bytes(1), uint64Bytes(APP_ID)]).toString('base64')

/** Pera's backend says `name` is ALICE's. */
const serveSearch = (name: string) =>
    server.use(
        mockNameSearch({
            response: {
                count: 1,
                results: [
                    {
                        name,
                        address: ALICE.address,
                        chain: 'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k',
                        service: { name: 'NFD', logo: '' },
                    },
                ],
            },
        }),
    )

/** What the chain holds for `name`. */
const serveNfd = ({
    name,
    owner = ALICE.publicKey,
    expiry,
}: {
    name: string
    owner?: Uint8Array
    /** Unix seconds; a lifetime name has none. */
    expiry?: number
}) =>
    server.use(
        http.get('*/v2/applications/:appId', () =>
            HttpResponse.json({
                params: {
                    'global-state': [
                        {
                            key: b64('i.name'),
                            value: { type: 1, bytes: b64(name) },
                        },
                        {
                            key: b64('i.owner.a'),
                            value: {
                                type: 1,
                                bytes: Buffer.from(owner).toString('base64'),
                            },
                        },
                        ...(expiry === undefined
                            ? []
                            : [
                                  {
                                      key: b64('i.expirationTime'),
                                      value: {
                                          type: 1,
                                          bytes: uint64Bytes(expiry).toString(
                                              'base64',
                                          ),
                                      },
                                  },
                              ]),
                    ],
                },
            }),
        ),
        http.get('*/v2/applications/:appId/boxes', () =>
            HttpResponse.json({ boxes: [] }),
        ),
        http.get('*/v2/applications/:appId/box', ({ params }) =>
            HttpResponse.json({
                value:
                    params.appId === MAINNET_NFD_REGISTRY_APP_ID
                        ? registryBoxValue()
                        : '',
            }),
        ),
    )

const serveNodeDown = () =>
    server.use(
        http.get(
            '*/v2/applications/*',
            () => new HttpResponse(null, { status: 503 }),
        ),
    )

const REFUSALS = [
    {
        case: 'has expired',
        serve: (name: string) =>
            serveNfd({
                name,
                expiry: Math.floor(Date.now() / 1000) - DAY_SECONDS,
            }),
        title: 'send_funds.destination.name_expired_title',
        body: 'address_entry.name_expired_save_body',
    },
    {
        case: 'points somewhere else on chain',
        serve: (name: string) => serveNfd({ name, owner: OTHER.publicKey }),
        title: 'send_funds.destination.nfd_mismatch_title',
        body: 'send_funds.destination.nfd_mismatch_body',
    },
    {
        case: 'cannot be checked because the node is down',
        serve: () => serveNodeDown(),
        title: 'send_funds.destination.nfd_unavailable_title',
        body: 'send_funds.destination.nfd_unavailable_body',
    },
]

const expectToast = (title: string, body: string) =>
    waitFor(
        () =>
            expect(Notifier.showNotification).toHaveBeenCalledWith(
                expect.objectContaining({ title, description: body }),
            ),
        { timeout: SLOW_WAIT_TIMEOUT_MS },
    )

const savedContacts = () => useContactsStore.getState().contacts

const enterContact = (address: string) => {
    renderWithNavigation(AddContactScreen, 'AddContact')
    fireEvent.change(screen.getByTestId('contact_name_input'), {
        target: { value: 'Alice' },
    })
    fireEvent.change(screen.getByTestId('contact_address_input'), {
        target: { value: address },
    })
}

const addContact = async () => {
    await waitFor(
        () =>
            expect(
                isElementDisabled(screen.getByTestId('add_contact_button')),
            ).toBe(false),
        { timeout: SLOW_WAIT_TIMEOUT_MS },
    )
    fireEvent.click(screen.getByTestId('add_contact_button'))
}

const pickParticipant = async (name: string) => {
    renderWithNavigation(CreateMultisigScreen, 'CreateMultisig', {
        initialParams: { chainId: 'algorand' },
    })
    fireEvent.click(screen.getByTestId('add_participant_button'))
    const search = await screen.findByTestId('address_search_input')
    fireEvent.change(search, { target: { value: name } })
    fireEvent.click(
        await screen.findByTestId(
            `address_result_name_${ALICE.address}`,
            undefined,
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        ),
    )
}

const participants = () => useMultisigCreationStore.getState().participants

const enterWatchAddress = (address: string) => {
    renderWithNavigation(WatchAccountScreen, 'WatchAccount', {
        additionalScreens: [
            { name: 'NameAccount', component: NameAccountScreen },
        ],
    })
    fireEvent.change(screen.getByTestId('watch_account_address_input'), {
        target: { value: address },
    })
}

const watchAccount = async () => {
    await waitFor(
        () =>
            expect(
                isElementDisabled(
                    screen.getByTestId('watch_account_submit_button'),
                ),
            ).toBe(false),
        { timeout: SLOW_WAIT_TIMEOUT_MS },
    )
    fireEvent.click(screen.getByTestId('watch_account_submit_button'))
}

const accounts = () => useAccountsStore.getState().accounts

describe('Flow: add by name', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useContactsStore.getState().resetState()
        useMultisigCreationStore.getState().resetState()
        // Alice is not a shared account.
        server.use(
            http.get(
                '*/v1/joint-accounts/accounts/*',
                () => new HttpResponse(null, { status: 404 }),
            ),
        )
        vi.mocked(Notifier.showNotification).mockClear()
    })

    afterEach(() => {
        act(() => onlineManager.setOnline(true))
    })

    it('Given the chain confirms alice.algo, when the name is entered as a contact, then its address is saved', async () => {
        serveSearch('alice.algo')
        serveNfd({ name: 'alice.algo' })
        enterContact('alice.algo')

        await screen.findByTestId('contact_address_row_algorand', undefined, {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        await addContact()

        await waitFor(() => expect(savedContacts()).toHaveLength(1))
        expect(savedContacts()[0].addresses.algorand).toBe(ALICE.address)
    })

    it.each(REFUSALS)(
        'Given a name that $case, when it is entered as a contact, then nothing is added and the user is told why',
        async ({ serve, title, body }) => {
            serveSearch('refused.algo')
            serve('refused.algo')
            enterContact('refused.algo')

            await expectToast(title, body)

            expect(
                screen.queryByTestId('contact_address_row_algorand'),
            ).toBeNull()
            expect(
                isElementDisabled(screen.getByTestId('add_contact_button')),
            ).toBe(true)
        },
    )

    it('Given the name search fails, when a name is entered as a contact, then the field says it could not be looked up', async () => {
        server.use(
            mockNameSearch({
                response: { count: 0, results: [] },
                status: 503,
            }),
        )
        enterContact('down.algo')

        expect(
            await screen.findByText(
                'address_entry.name_lookup_failed',
                undefined,
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            ),
        ).toBeTruthy()
        expect(
            screen.queryByText('contacts.edit_contact.invalid_address'),
        ).toBeNull()
    })

    it('Given no network, when a plain address is entered as a contact, then it is saved', async () => {
        onlineManager.setOnline(false)
        server.use(http.all('*', () => HttpResponse.error()))
        enterContact(ALICE.address)

        await addContact()

        await waitFor(() => expect(savedContacts()).toHaveLength(1))
        expect(savedContacts()[0].addresses.algorand).toBe(ALICE.address)
    })

    it('Given the chain confirms bob.algo, when it is picked as a participant, then it is added under that name', async () => {
        serveSearch('bob.algo')
        serveNfd({ name: 'bob.algo' })

        await pickParticipant('bob.algo')

        await waitFor(
            () =>
                expect(participants()).toEqual([
                    { address: ALICE.address, name: 'bob.algo' },
                ]),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
    })

    it.each(REFUSALS)(
        'Given a name that $case, when it is picked as a participant, then nobody is added and the user is told why',
        async ({ serve, title, body }) => {
            serveSearch('carol.algo')
            serve('carol.algo')

            await pickParticipant('carol.algo')

            await expectToast(title, body)
            expect(participants()).toEqual([])
            expect(savedContacts()).toEqual([])
        },
    )

    it('Given the chain confirms dave.algo, when the name is watched, then its address is watched under that name', async () => {
        serveSearch('dave.algo')
        serveNfd({ name: 'dave.algo' })
        enterWatchAddress('dave.algo')

        await watchAccount()

        await waitFor(() => expect(accounts()).toHaveLength(1), {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        expect(accounts()[0].custody).toEqual({ kind: 'watch' })
        expect(accounts()[0].name).toBe('dave.algo')
        expect(addressOf(accounts()[0])).toBe(ALICE.address)
    })

    it.each(REFUSALS)(
        'Given a name that $case, when it is watched, then no account is added and the user is told why',
        async ({ serve, title, body }) => {
            serveSearch('erin.algo')
            serve('erin.algo')
            enterWatchAddress('erin.algo')

            await watchAccount()

            await expectToast(title, body)
            expect(accounts()).toEqual([])
        },
    )

    it('Given the name search fails, when a name is entered to watch, then the field says it could not be looked up', async () => {
        server.use(
            mockNameSearch({
                response: { count: 0, results: [] },
                status: 503,
            }),
        )
        enterWatchAddress('gone.algo')

        expect(
            await screen.findByText(
                'address_entry.name_lookup_failed',
                undefined,
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            ),
        ).toBeTruthy()
        expect(
            screen.queryByText('onboarding.watch_account.invalid_address'),
        ).toBeNull()
    })

    it('Given no network, when a plain address is watched, then the account is added', async () => {
        onlineManager.setOnline(false)
        server.use(http.all('*', () => HttpResponse.error()))
        enterWatchAddress(ALICE.address)

        await watchAccount()

        await waitFor(() => expect(accounts()).toHaveLength(1))
        expect(addressOf(accounts()[0])).toBe(ALICE.address)
    })
})
