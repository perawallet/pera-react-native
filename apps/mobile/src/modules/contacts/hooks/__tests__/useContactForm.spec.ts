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
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import type { Contact } from '@perawallet/wallet-core-contacts'
import { nameServiceChainAdapters } from '@perawallet/wallet-core-names'
import { registerAlgorandAddressCodec } from '@test-utils/algorandAccountsAdapter'
import {
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import { useContactForm } from '../useContactForm'

const ALGORAND_ADDRESS =
    'CBLWUBRWCWNKZ2Y2Q5HFKN7XISNBVAN47422MZOKH5OGCZ3H5JYLTDPLOA'
const OTHER_ALGORAND_ADDRESS =
    'H325AXRDHRSZU5727LVZKTKYJVRRGD2MNUXVSPUONMSPTRCXQLWIU36CLI'
const EVM_ADDRESS = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'
const CHECKSUMMED_EVM_ADDRESS = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'

const ALICE: Contact = {
    id: 'alice-id',
    name: 'Alice',
    addresses: { algorand: ALGORAND_ADDRESS },
}

const mocks = vi.hoisted(() => ({
    contacts: [] as Contact[],
    verifyNameAddress: vi.fn(),
    errorToast: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-names', async importOriginal => ({
    ...(await importOriginal<object>()),
    verifyNameAddress: mocks.verifyNameAddress,
}))

vi.mock('@hooks/useLanguage')

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mocks.errorToast }),
}))

// Override the global vitest-setup mock so contactSchema (used by the hook's
// zod resolver) and family inference come from the real module.
vi.mock('@perawallet/wallet-core-contacts', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-contacts')
    >('@perawallet/wallet-core-contacts')
    return {
        ...actual,
        useContacts: vi.fn(() => ({
            contacts: mocks.contacts,
            findContacts: vi.fn(() => []),
            addContact: vi.fn(),
            editContact: vi.fn(),
            deleteContact: vi.fn(),
            selectedContact: null,
            setSelectedContact: vi.fn(),
        })),
    }
})

vi.mock('@hooks/useImagePicker', () => ({
    useImagePicker: () => ({
        pickFromGallery: vi.fn().mockResolvedValue(null),
    }),
}))

const mockNameResolve = vi.hoisted(() => vi.fn())

vi.mock('@hooks/useNameResolve', () => ({
    useNameResolve: mockNameResolve,
}))

vi.mock('@hooks/useCapableChainIds', () => ({
    useCapableChainIds: () => ['algorand', 'ethereum'],
}))

const unresolved = {
    resolvedAddress: '',
    isNameResolved: false,
    isNameResolving: false,
    resolvedName: undefined,
    resolvedScope: undefined,
    isNameLookupFailed: false,
    retryNameLookup: vi.fn(),
}

const resolveTo = (name: string, address: string, networkId = 'mainnet') =>
    mockNameResolve.mockImplementation((input: string) =>
        input.includes('.')
            ? {
                  ...unresolved,
                  resolvedAddress: address,
                  isNameResolved: true,
                  resolvedName: name,
                  resolvedScope: {
                      chainId: name.endsWith('.eth') ? 'ethereum' : 'algorand',
                      networkId,
                  },
              }
            : unresolved,
    )

const heldVerdict = () => {
    let answer: (verdict: string) => void = () => {}
    mocks.verifyNameAddress.mockImplementationOnce(
        () =>
            new Promise(resolve => {
                answer = resolve
            }),
    )
    return (verdict: string) => act(async () => answer(verdict))
}

const enter = (
    result: { current: ReturnType<typeof useContactForm> },
    text: string,
) => act(async () => result.current.onAddressInputChange(text))

beforeEach(() => {
    vi.clearAllMocks()
    mockNameResolve.mockReset()
    mockNameResolve.mockReturnValue(unresolved)
    mocks.verifyNameAddress.mockResolvedValue('verified')
    mocks.contacts = [ALICE]
    nameServiceChainAdapters.reset()
    nameServiceChainAdapters.register({
        chainId: 'algorand',
        service: 'nfd',
        isValidAddress: () => true,
    })
    nameServiceChainAdapters.register({
        chainId: 'ethereum',
        service: 'ens',
        isValidAddress: () => true,
    })
    registerAlgorandAddressCodec()
    registerEthereumChain()
})

afterEach(() => {
    restoreAlgorandOnlyChains()
})

describe('useContactForm', () => {
    it('opens with the address field and no rows for a new contact', () => {
        const { result } = renderHook(() => useContactForm(null))

        expect(result.current.addressRows).toEqual([])
        expect(result.current.isAddressInputVisible).toBe(true)
        expect(result.current.isValid).toBe(false)
    })

    it('seeds one row per family the contact holds and hides the field', () => {
        const { result } = renderHook(() =>
            useContactForm({
                ...ALICE,
                addresses: { algorand: ALGORAND_ADDRESS, evm: EVM_ADDRESS },
            }),
        )

        expect(result.current.addressRows.map(({ family }) => family)).toEqual([
            'algorand',
            'evm',
        ])
        expect(result.current.isAddressInputVisible).toBe(false)
    })

    it('files a pasted 0x address under the EVM family, checksummed, without the user picking one', () => {
        const { result } = renderHook(() => useContactForm(null))

        act(() => result.current.onAddressInputChange(` ${EVM_ADDRESS} `))

        expect(result.current.addresses).toEqual({
            evm: CHECKSUMMED_EVM_ADDRESS,
        })
        expect(result.current.rawAddressInput).toBe('')
        expect(result.current.isAddressInputVisible).toBe(false)
    })

    it('files an Algorand address under the Algorand family', () => {
        const { result } = renderHook(() => useContactForm(null))

        act(() => result.current.onAddressInputChange(ALGORAND_ADDRESS))

        expect(result.current.addresses).toEqual({
            algorand: ALGORAND_ADDRESS,
        })
    })

    it('files a verified ENS name under the EVM family at the address it resolves to', async () => {
        resolveTo('alice.eth', EVM_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.eth')

        expect(mocks.verifyNameAddress).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'alice.eth',
                address: EVM_ADDRESS,
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
            }),
        )
        expect(result.current.addresses).toEqual({
            evm: CHECKSUMMED_EVM_ADDRESS,
        })
    })

    it('files a verified NFD name under the Algorand family, however it was typed', async () => {
        resolveTo('alice.algo', ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'Alice.ALGO')

        expect(result.current.addresses).toEqual({
            algorand: ALGORAND_ADDRESS,
        })
    })

    it.each(['mismatch', 'expired', 'unavailable'])(
        'adds nothing for a %s name, and says why',
        async verdict => {
            mocks.verifyNameAddress.mockResolvedValue(verdict)
            resolveTo('alice.algo', ALGORAND_ADDRESS)
            const { result } = renderHook(() => useContactForm(null))

            await enter(result, 'alice.algo')

            expect(result.current.addresses).toEqual({})
            expect(result.current.rawAddressInput).toBe('alice.algo')
            expect(mocks.errorToast).toHaveBeenCalledOnce()
        },
    )

    it('words an expired name for saving rather than sending', async () => {
        mocks.verifyNameAddress.mockResolvedValue('expired')
        resolveTo('alice.algo', ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'send_funds.destination.name_expired_title',
            'address_entry.name_expired_save_body',
            expect.anything(),
        )
    })

    it('shows the check as part of resolving the name', async () => {
        const answer = heldVerdict()
        resolveTo('alice.algo', ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')

        expect(result.current.isCheckingName).toBe(true)
        expect(result.current.nameResolution.isNameResolving).toBe(true)
        expect(result.current.addresses).toEqual({})

        await answer('verified')

        expect(result.current.isCheckingName).toBe(false)
        expect(result.current.nameResolution.isNameResolving).toBe(false)
    })

    it('ignores an answer that arrives after the field was edited', async () => {
        const answer = heldVerdict()
        resolveTo('alice.algo', ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')
        await enter(result, 'alic')
        await answer('verified')

        expect(result.current.addresses).toEqual({})
        expect(result.current.isCheckingName).toBe(false)
        expect(mocks.errorToast).not.toHaveBeenCalled()
    })

    it('ignores an answer that arrives after a network change', async () => {
        const answer = heldVerdict()
        heldVerdict()
        resolveTo('alice.algo', ALGORAND_ADDRESS)
        const { result, rerender } = renderHook(() => useContactForm(null))
        await enter(result, 'alice.algo')

        resolveTo('alice.algo', ALGORAND_ADDRESS, 'testnet')
        await act(async () => rerender())
        await answer('verified')

        expect(result.current.addresses).toEqual({})
        expect(mocks.verifyNameAddress).toHaveBeenLastCalledWith(
            expect.objectContaining({
                scope: { chainId: 'algorand', networkId: 'testnet' },
            }),
        )
    })

    it('checks again when the same name is entered again', async () => {
        mocks.verifyNameAddress.mockResolvedValueOnce('unavailable')
        resolveTo('alice.algo', ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')
        await enter(result, 'alice.algo')

        expect(mocks.verifyNameAddress).toHaveBeenCalledTimes(2)
        expect(result.current.addresses).toEqual({
            algorand: ALGORAND_ADDRESS,
        })
    })

    it('keeps a row removed while the check ran removed, without checking again', async () => {
        const answer = heldVerdict()
        resolveTo('alice.eth', EVM_ADDRESS)
        const { result } = renderHook(() => useContactForm(ALICE))
        act(() => result.current.showAddressInput())
        await enter(result, 'alice.eth')

        act(() => result.current.removeAddress('algorand'))
        await answer('verified')

        expect(result.current.addresses).toEqual({
            evm: CHECKSUMMED_EVM_ADDRESS,
        })
        expect(mocks.verifyNameAddress).toHaveBeenCalledOnce()
    })

    it('asks before a verified name replaces a held address', async () => {
        resolveTo('bob.algo', OTHER_ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(ALICE))
        act(() => result.current.showAddressInput())

        await enter(result, 'bob.algo')

        expect(result.current.pendingReplacement).toEqual({
            family: 'algorand',
            address: OTHER_ALGORAND_ADDRESS,
        })
        expect(result.current.addresses.algorand).toBe(ALGORAND_ADDRESS)
    })

    it('never takes the address of a name other than the typed one', async () => {
        resolveTo('alice.algo.xyz', ALGORAND_ADDRESS)
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')

        expect(mocks.verifyNameAddress).not.toHaveBeenCalled()
        expect(result.current.addresses).toEqual({})
        expect(result.current.isAddressInputInvalid).toBe(true)
        expect(result.current.nameResolution.isNameResolved).toBe(false)
    })

    it('reports a failed lookup instead of an invalid address', async () => {
        mockNameResolve.mockReturnValue({
            ...unresolved,
            isNameLookupFailed: true,
        })
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')

        expect(result.current.isNameLookupFailed).toBe(true)
        expect(result.current.isAddressInputInvalid).toBe(false)
    })

    it('searches again when a name whose lookup failed is entered again', async () => {
        const retryNameLookup = vi.fn()
        mockNameResolve.mockReturnValue({
            ...unresolved,
            isNameLookupFailed: true,
            retryNameLookup,
        })
        const { result } = renderHook(() => useContactForm(null))

        await enter(result, 'alice.algo')
        expect(retryNameLookup).not.toHaveBeenCalled()

        await enter(result, 'alice.algo')
        expect(retryNameLookup).toHaveBeenCalledOnce()
    })

    it('never checks a plain address, or a contact whose address is left alone', async () => {
        const { result } = renderHook(() => useContactForm(null))
        await enter(result, ALGORAND_ADDRESS)
        renderHook(() => useContactForm(ALICE))

        expect(mocks.verifyNameAddress).not.toHaveBeenCalled()
    })

    it('adds nothing for a name that resolves to nothing, and flags the input', () => {
        const { result } = renderHook(() => useContactForm(null))

        act(() => result.current.onAddressInputChange('nobody.eth'))

        expect(result.current.addresses).toEqual({})
        expect(result.current.isAddressInputInvalid).toBe(true)
    })

    it('resolves names on the chains that have a name service', () => {
        renderHook(() => useContactForm(null))

        expect(mockNameResolve).toHaveBeenCalledWith('', [
            'algorand',
            'ethereum',
        ])
    })

    it('marks input no family accepts as invalid and adds nothing', () => {
        const { result } = renderHook(() => useContactForm(null))

        act(() => result.current.onAddressInputChange('not-an-address'))

        expect(result.current.isAddressInputInvalid).toBe(true)
        expect(result.current.addresses).toEqual({})
    })

    it('adds a second family next to the first', () => {
        const { result } = renderHook(() => useContactForm(ALICE))

        act(() => result.current.showAddressInput())
        act(() => result.current.onAddressInputChange(EVM_ADDRESS))

        expect(result.current.addresses).toEqual({
            algorand: ALGORAND_ADDRESS,
            evm: CHECKSUMMED_EVM_ADDRESS,
        })
    })

    it('asks before replacing the address a family already holds, and replaces it on confirm', () => {
        const { result } = renderHook(() => useContactForm(ALICE))

        act(() => result.current.showAddressInput())
        act(() => result.current.onAddressInputChange(OTHER_ALGORAND_ADDRESS))

        expect(result.current.pendingReplacement).toEqual({
            family: 'algorand',
            address: OTHER_ALGORAND_ADDRESS,
        })
        expect(result.current.addresses.algorand).toBe(ALGORAND_ADDRESS)

        act(() => result.current.confirmReplacement())

        expect(result.current.addresses.algorand).toBe(OTHER_ALGORAND_ADDRESS)
        expect(result.current.pendingReplacement).toBeUndefined()
    })

    it('keeps the held address when the replacement is cancelled', () => {
        const { result } = renderHook(() => useContactForm(ALICE))

        act(() => result.current.showAddressInput())
        act(() => result.current.onAddressInputChange(OTHER_ALGORAND_ADDRESS))
        act(() => result.current.cancelReplacement())

        expect(result.current.addresses.algorand).toBe(ALGORAND_ADDRESS)
        expect(result.current.pendingReplacement).toBeUndefined()
        expect(result.current.rawAddressInput).toBe('')
    })

    it('does not ask when the same address is entered again', () => {
        const { result } = renderHook(() => useContactForm(ALICE))

        act(() => result.current.showAddressInput())
        act(() => result.current.onAddressInputChange(ALGORAND_ADDRESS))

        expect(result.current.pendingReplacement).toBeUndefined()
    })

    it('removes a family, and reopens the field once none is left', () => {
        const { result } = renderHook(() =>
            useContactForm({
                ...ALICE,
                addresses: { algorand: ALGORAND_ADDRESS, evm: EVM_ADDRESS },
            }),
        )

        act(() => result.current.removeAddress('evm'))

        expect(result.current.addresses).toEqual({
            algorand: ALGORAND_ADDRESS,
        })

        act(() => result.current.removeAddress('algorand'))

        expect(result.current.addressRows).toEqual([])
        expect(result.current.isAddressInputVisible).toBe(true)
    })

    it('flags a row whose address another contact holds in that family', () => {
        mocks.contacts = [
            ALICE,
            {
                id: 'bob-id',
                name: 'Bob',
                addresses: { evm: CHECKSUMMED_EVM_ADDRESS },
            },
        ]
        const { result } = renderHook(() =>
            useContactForm({
                ...ALICE,
                addresses: { algorand: ALGORAND_ADDRESS, evm: EVM_ADDRESS },
            }),
        )

        expect(result.current.addressRows).toEqual([
            {
                family: 'algorand',
                address: ALGORAND_ADDRESS,
                isDuplicate: false,
            },
            { family: 'evm', address: EVM_ADDRESS, isDuplicate: true },
        ])
    })
})
