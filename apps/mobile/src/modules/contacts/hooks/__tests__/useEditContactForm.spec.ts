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

import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Contact, NewContact } from '@perawallet/wallet-core-contacts'
import type { BackupActionOutcome } from '@perawallet/wallet-core-backup'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { setCapabilityOverrides } from '@test-utils/capability-overrides'
import {
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import { useEditContactForm } from '../useEditContactForm'

const editContactMock = vi.fn()
const addContactMock = vi.fn()
const deleteContactMock = vi.fn(() => true)
const setSelectedContactMock = vi.fn()
const goBackMock = vi.fn()
const replaceMock = vi.fn()
// Overridable per test: default (below) reflects the in-app path (a contact
// selected in the app, no route params); deeplink tests override the return.
const useContactsMock = vi.fn()
const errorToastMock = vi.fn()
const successToastMock = vi.fn()
const isContactBackedUpMock = vi.fn((_id: string) => false)
const isCloudBackupEnabledMock = vi.fn(() => false)
const deleteContactFromBackupMock = vi.fn(
    async (): Promise<BackupActionOutcome> => 'settled',
)
const keepContactInBackupMock = vi.fn(async () => true)
// Overridable per test: default is the in-app path (no route params);
// deeplink/QR tests supply { params: { address, label } }.
const useRouteMock = vi.fn()

const ALICE = 'ALICE123'
const ALICE_ID = 'alice-id'
const selectedContact: Contact = {
    id: ALICE_ID,
    name: 'Alice',
    addresses: { algorand: ALICE },
}

vi.mock('@perawallet/wallet-core-contacts', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-contacts')
    >('@perawallet/wallet-core-contacts')
    return {
        ...actual,
        useContacts: () => useContactsMock(),
    }
})

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        goBack: goBackMock,
        replace: replaceMock,
    }),
    useRoute: () => useRouteMock(),
}))

vi.mock('../../utils/contactFamily', () => ({
    contactFamilyOf: (chainId?: string) =>
        chainId === 'ethereum' ? 'evm' : 'algorand',
}))

vi.mock('@modules/cloud-backup', () => ({
    useIsContactBackedUp: (id: string) => isContactBackedUpMock(id),
    DeleteFromBackupSheet: () => null,
}))

vi.mock('@hooks/useIsCloudBackupEnabled', () => ({
    useIsCloudBackupEnabled: () => isCloudBackupEnabledMock(),
}))

vi.mock('@perawallet/wallet-core-backup', () => ({
    getBackupSyncManager: () => ({
        deleteContactFromBackup: deleteContactFromBackupMock,
        keepContactInBackup: keepContactInBackupMock,
    }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        errorToast: errorToastMock,
        successToast: successToastMock,
    }),
}))

// Stub the underlying form hook so tests can control `isValid` / observe
// `setError` without wrestling with react-hook-form internals. It's a spy so
// tests can assert which contact the form was seeded from (the prefill).
const setErrorMock = vi.fn()
const formState = { isValid: false }
const useContactFormMock = vi.fn((_initialContact: Contact | null) => ({
    control: {} as unknown,
    handleSubmit: vi.fn(),
    setError: setErrorMock,
    errors: {},
    get isValid() {
        return formState.isValid
    },
    rawAddressInput: '',
    imageUri: undefined,
    nameResolution: {
        resolvedAddress: '',
        isNameResolved: false,
        isNameResolving: false,
        resolvedName: undefined,
    },
    onAddressInputChange: vi.fn(),
    onPickImage: vi.fn(),
}))
vi.mock('../useContactForm', () => ({
    useContactForm: (initialContact: Contact | null) =>
        useContactFormMock(initialContact),
}))

describe('useEditContactForm', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useRemoteConfigStore.getState().resetState()
        editContactMock.mockReset()
        formState.isValid = false
        // Defaults = in-app path: a contact selected in the app, no route
        // params. Deeplink tests override useRouteMock / useContactsMock.
        useContactsMock.mockReturnValue({
            editContact: editContactMock,
            addContact: addContactMock,
            deleteContact: deleteContactMock,
            selectedContact,
            setSelectedContact: setSelectedContactMock,
            contacts: [],
        })
        useRouteMock.mockReturnValue({ params: undefined })
        deleteContactMock.mockReturnValue(true)
        isContactBackedUpMock.mockReturnValue(false)
        isCloudBackupEnabledMock.mockReturnValue(false)
        deleteContactFromBackupMock.mockResolvedValue('settled')
        keepContactInBackupMock.mockResolvedValue(true)
    })

    it('exposes the selected contact from the store', () => {
        const { result } = renderHook(() => useEditContactForm())
        expect(result.current.contact).toEqual(selectedContact)
        // In-app path: the form is seeded from the store selection.
        expect(useContactFormMock).toHaveBeenCalledWith(selectedContact)
    })

    describe('deeplink / QR (route params)', () => {
        const BOB = 'BOB999'
        const bob: Contact = {
            id: 'bob-id',
            name: 'Bob',
            addresses: { algorand: BOB },
        }

        it('targets the contact named by the deeplink address, not the stale in-app selection', () => {
            // Alice is selected in-app, but the link is for Bob's address.
            useContactsMock.mockReturnValue({
                editContact: editContactMock,
                addContact: addContactMock,
                deleteContact: deleteContactMock,
                selectedContact,
                setSelectedContact: setSelectedContactMock,
                contacts: [selectedContact, bob],
            })
            useRouteMock.mockReturnValue({ params: { address: BOB } })

            const { result } = renderHook(() => useEditContactForm())

            // Form is seeded from Bob (resolved from the store by address).
            expect(result.current.contact).toEqual(bob)
            expect(useContactFormMock).toHaveBeenCalledWith(bob)

            // Delete targets Bob — NOT the stale Alice selection.
            act(() => {
                result.current.removeContact()
            })
            expect(deleteContactMock).toHaveBeenCalledWith('bob-id')
        })

        it('saves the contact the deeplink address names, by its id', () => {
            useContactsMock.mockReturnValue({
                editContact: editContactMock,
                addContact: addContactMock,
                deleteContact: deleteContactMock,
                selectedContact,
                setSelectedContact: setSelectedContactMock,
                contacts: [selectedContact, bob],
            })
            useRouteMock.mockReturnValue({ params: { address: BOB } })
            formState.isValid = true

            const { result } = renderHook(() => useEditContactForm())

            act(() => {
                result.current.save({
                    name: 'Bobby',
                    addresses: { algorand: BOB },
                })
            })

            const updated: Contact = {
                id: 'bob-id',
                name: 'Bobby',
                addresses: { algorand: BOB },
            }
            expect(editContactMock).toHaveBeenCalledWith('bob-id', updated)
            expect(setSelectedContactMock).toHaveBeenCalledWith(updated)
            expect(goBackMock).toHaveBeenCalled()
        })

        it('prefills from the deeplink address+label when the contact is not in the store', () => {
            // Cold-start / force-quit case: nothing selected, contact absent.
            useContactsMock.mockReturnValue({
                editContact: editContactMock,
                addContact: addContactMock,
                deleteContact: deleteContactMock,
                selectedContact: null,
                setSelectedContact: setSelectedContactMock,
                contacts: [],
            })
            useRouteMock.mockReturnValue({
                params: { address: 'CAROL789', label: 'Carol' },
            })

            const { result } = renderHook(() => useEditContactForm())

            const expected: NewContact = {
                addresses: { algorand: 'CAROL789' },
                name: 'Carol',
            }
            expect(result.current.contact).toEqual(expected)
            expect(useContactFormMock).toHaveBeenCalledWith(expected)
        })

        it('adds the contact when the link names an address no contact holds', () => {
            useRouteMock.mockReturnValue({
                params: { address: 'CAROL789', label: 'Carol' },
            })
            formState.isValid = true
            const { result } = renderHook(() => useEditContactForm())

            act(() => {
                result.current.save({
                    name: 'Carol',
                    addresses: { algorand: 'CAROL789' },
                })
            })

            expect(addContactMock).toHaveBeenCalledWith({
                name: 'Carol',
                addresses: { algorand: 'CAROL789' },
            })
            expect(successToastMock).toHaveBeenCalled()
            expect(editContactMock).not.toHaveBeenCalled()
            expect(goBackMock).toHaveBeenCalled()
        })

        it('targets a saved EVM contact the link writes in another letter case', () => {
            registerEthereumChain()
            const saved: Contact = {
                id: 'eve',
                name: 'Eve',
                addresses: {
                    evm: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
                },
            }
            useContactsMock.mockReturnValue({
                editContact: editContactMock,
                addContact: addContactMock,
                deleteContact: deleteContactMock,
                selectedContact: null,
                setSelectedContact: setSelectedContactMock,
                contacts: [saved],
            })
            useRouteMock.mockReturnValue({
                params: {
                    address: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
                    chainId: 'ethereum',
                },
            })

            const { result } = renderHook(() => useEditContactForm())
            restoreAlgorandOnlyChains()

            expect(result.current.contact).toEqual(saved)
        })

        it("matches the link's address against its chain's family entry", () => {
            const saved = {
                id: 'eve',
                name: 'Eve',
                addresses: { algorand: 'EVEALGO', evm: '0xEVE' },
            }
            const other = {
                id: 'mallory',
                name: 'Mallory',
                addresses: { algorand: '0xEVE' },
            }
            useContactsMock.mockReturnValue({
                editContact: editContactMock,
                addContact: addContactMock,
                deleteContact: deleteContactMock,
                selectedContact: other,
                setSelectedContact: setSelectedContactMock,
                contacts: [other, saved],
            })
            useRouteMock.mockReturnValue({
                params: { address: '0xEVE', chainId: 'ethereum' },
            })

            const { result } = renderHook(() => useEditContactForm())

            expect(result.current.contact).toEqual(saved)
        })
    })

    it('deletes the selected contact and returns to the list on removeContact', () => {
        const { result } = renderHook(() => useEditContactForm())

        act(() => {
            result.current.removeContact()
        })

        expect(deleteContactMock).toHaveBeenCalledWith(ALICE_ID)
        expect(setSelectedContactMock).toHaveBeenCalledWith(null)
        expect(replaceMock).toHaveBeenCalledWith('Contacts')
    })

    it('no-ops save when the form is invalid (default state)', () => {
        const { result } = renderHook(() => useEditContactForm())

        act(() => {
            result.current.save({
                name: 'Updated',
                addresses: { algorand: ALICE },
            })
        })

        expect(editContactMock).not.toHaveBeenCalled()
        expect(goBackMock).not.toHaveBeenCalled()
    })

    it('saves the selected contact by its id', () => {
        formState.isValid = true

        const { result } = renderHook(() => useEditContactForm())

        act(() => {
            result.current.save({
                name: 'Alice',
                addresses: { algorand: ALICE },
            })
        })

        expect(editContactMock).toHaveBeenCalledWith(ALICE_ID, selectedContact)
        expect(goBackMock).toHaveBeenCalled()
    })

    it('saves only the families the form holds, so a removed one is dropped', () => {
        useContactsMock.mockReturnValue({
            editContact: editContactMock,
            addContact: addContactMock,
            deleteContact: deleteContactMock,
            selectedContact: {
                ...selectedContact,
                addresses: { algorand: ALICE, evm: '0xA11CE' },
            },
            setSelectedContact: setSelectedContactMock,
            contacts: [],
        })
        formState.isValid = true

        const { result } = renderHook(() => useEditContactForm())

        act(() => {
            result.current.save({
                name: 'Alice',
                addresses: { algorand: ALICE },
            })
        })

        expect(editContactMock).toHaveBeenCalledWith(ALICE_ID, {
            id: ALICE_ID,
            name: 'Alice',
            addresses: { algorand: ALICE },
        })
    })

    // The store reports a no-match; a deeplink can name an address that was
    // never saved, so the target is synthesized and there is nothing to delete.
    it('does not report a delete when the store had nothing to remove', () => {
        deleteContactMock.mockReturnValue(false)
        useRouteMock.mockReturnValue({
            params: { address: 'NOTSAVED', label: 'Ghost' },
        })

        const { result } = renderHook(() => useEditContactForm())

        act(() => {
            result.current.removeContact()
        })

        expect(deleteContactMock).toHaveBeenCalled()
        expect(setSelectedContactMock).not.toHaveBeenCalled()
        expect(replaceMock).toHaveBeenCalledWith('Contacts')
    })

    describe('removing a contact the cloud backup holds', () => {
        beforeEach(() => {
            isCloudBackupEnabledMock.mockReturnValue(true)
            isContactBackedUpMock.mockReturnValue(true)
        })

        it('asks for a choice only when backup is on and the contact is in it', () => {
            const { result } = renderHook(() => useEditContactForm())

            expect(result.current.needsBackupChoice).toBe(true)

            isCloudBackupEnabledMock.mockReturnValue(false)
            const { result: off } = renderHook(() => useEditContactForm())

            expect(off.current.needsBackupChoice).toBe(false)
        })

        it('asks for no choice when cloud backup is off on every chain', () => {
            setCapabilityOverrides({ cloudBackup: false })

            const { result } = renderHook(() => useEditContactForm())

            expect(result.current.needsBackupChoice).toBe(false)
        })

        it('deletes the cloud copy when the user chooses Delete', async () => {
            const { result } = renderHook(() => useEditContactForm())

            await act(() => result.current.removeContact('delete'))

            expect(deleteContactFromBackupMock).toHaveBeenCalledWith(ALICE_ID)
            expect(deleteContactMock).toHaveBeenCalledWith(ALICE_ID)
        })

        it('asks the backup about the contact by its id', () => {
            renderHook(() => useEditContactForm())

            expect(isContactBackedUpMock).toHaveBeenCalledWith(ALICE_ID)
        })

        it('ignores a second removal while the first is still recording its choice', async () => {
            let release: (outcome: BackupActionOutcome) => void = () => {}
            deleteContactFromBackupMock.mockImplementationOnce(
                () =>
                    new Promise<BackupActionOutcome>(resolve => {
                        release = resolve
                    }),
            )
            const { result } = renderHook(() => useEditContactForm())

            let first: Promise<void> = Promise.resolve()
            act(() => {
                first = result.current.removeContact('delete')
            })
            expect(result.current.isRemoving).toBe(true)
            await act(() => result.current.removeContact('keep'))

            await act(async () => {
                release('settled')
                await first
            })

            expect(keepContactInBackupMock).not.toHaveBeenCalled()
            expect(deleteContactMock).toHaveBeenCalledTimes(1)
            expect(result.current.isRemoving).toBe(false)
        })

        it('keeps the cloud copy, named, when the user chooses Keep it', async () => {
            const { result } = renderHook(() => useEditContactForm())

            await act(() => result.current.removeContact('keep'))

            expect(keepContactInBackupMock).toHaveBeenCalledWith(
                ALICE_ID,
                selectedContact.name,
            )
            expect(deleteContactMock).toHaveBeenCalledWith(ALICE_ID)
        })

        it('leaves the contact on the device when the backup refused the choice', async () => {
            deleteContactFromBackupMock.mockResolvedValue('refused')
            const { result } = renderHook(() => useEditContactForm())

            await act(() => result.current.removeContact('delete'))

            expect(deleteContactMock).not.toHaveBeenCalled()
            expect(replaceMock).not.toHaveBeenCalled()
            expect(errorToastMock).toHaveBeenCalledWith(
                'cloud_backup.contacts.delete_error',
                '',
            )
        })

        it('removes the contact even when the cloud delete is only queued', async () => {
            deleteContactFromBackupMock.mockResolvedValue('queued')
            const { result } = renderHook(() => useEditContactForm())

            await act(() => result.current.removeContact('delete'))

            expect(deleteContactMock).toHaveBeenCalledWith(ALICE_ID)
            expect(errorToastMock).not.toHaveBeenCalled()
        })
    })
})
