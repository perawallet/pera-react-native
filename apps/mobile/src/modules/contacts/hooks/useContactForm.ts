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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    useForm,
    type Control,
    type FieldErrors,
    type UseFormHandleSubmit,
    type UseFormSetError,
} from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
    CHAIN_FAMILIES,
    type ChainFamily,
} from '@perawallet/wallet-core-chain-contract'
import {
    addressFamilyOf,
    contactSchema,
    contactToFormValues,
    isSameFamilyAddress,
    useContacts,
    type AddressFamilyMatch,
    type ContactAddresses,
    type ContactFormValues,
    type NewContact,
} from '@perawallet/wallet-core-contacts'
import { isSameName } from '@perawallet/wallet-core-names'
import { useImagePicker } from '@hooks/useImagePicker'
import { useCapableChainIds } from '@hooks/useCapableChainIds'
import { useNameResolve } from '@hooks/useNameResolve'
import { useNameVerification } from '@hooks/useNameVerification'
import { NAME_EXPIRED_SAVE_COPY } from '@utils/nameServiceCopy'

import type { Optional, Nullable } from '@perawallet/wallet-core-shared'

export type NameResolutionState = {
    resolvedAddress: string
    isNameResolved: boolean
    isNameResolving: boolean
    resolvedName: Optional<string>
}

export type ContactAddressRow = {
    family: ChainFamily
    address: string
    /** Another contact holds the address. Saving is still allowed: one person
     *  kept as two contacts is the user's call. */
    isDuplicate: boolean
}

export type UseContactFormResult = {
    control: Control<ContactFormValues>
    handleSubmit: UseFormHandleSubmit<ContactFormValues>
    setError: UseFormSetError<ContactFormValues>
    errors: FieldErrors<ContactFormValues>
    isValid: boolean
    addresses: ContactAddresses
    /** One per family the contact holds an address on, in family order. */
    addressRows: ContactAddressRow[]
    isAddressInputVisible: boolean
    rawAddressInput: string
    /** Typed or pasted text that no registered family's codec accepts. */
    isAddressInputInvalid: boolean
    /** A name's address is being checked on-chain and isn't on the form yet. */
    isCheckingName: boolean
    /** The entered name couldn't be searched, so it can't be checked. */
    isNameLookupFailed: boolean
    /** An entered address for a family that already holds another, waiting
     *  for the user to confirm the replacement. */
    pendingReplacement: Optional<AddressFamilyMatch>
    imageUri: Optional<string>
    nameResolution: NameResolutionState
    showAddressInput: () => void
    onAddressInputChange: (text: string) => void
    confirmReplacement: () => void
    cancelReplacement: () => void
    removeAddress: (family: ChainFamily) => void
    onPickImage: () => Promise<void>
}

/**
 * Shared form plumbing for Add and Edit Contact screens. Owns the
 * react-hook-form instance, the address being entered and the family it
 * belongs to, name resolution, and the image picker wiring. Each screen
 * supplies its own submit / delete behaviour on top of what this returns.
 */
export const useContactForm = (
    initialContact: Nullable<NewContact>,
): UseContactFormResult => {
    const { pickFromGallery } = useImagePicker()
    const { contacts } = useContacts()

    const {
        control,
        handleSubmit,
        setError,
        setValue,
        watch,
        formState: { isValid, errors },
    } = useForm<ContactFormValues>({
        resolver: zodResolver(contactSchema),
        mode: 'onChange',
        defaultValues: initialContact
            ? contactToFormValues(initialContact)
            : { name: '', addresses: {} },
    })

    const watchedAddresses = watch('addresses')
    const addresses = useMemo(() => watchedAddresses ?? {}, [watchedAddresses])
    const imageUri = watch('image')
    const hasAnyAddress = Object.values(addresses).some(Boolean)
    const [isInputRequested, setIsInputRequested] = useState(false)
    const isAddressInputVisible = isInputRequested || !hasAnyAddress
    const [rawAddressInput, setRawAddressInput] = useState('')
    const [pendingReplacement, setPendingReplacement] =
        useState<Optional<AddressFamilyMatch>>()

    // A contact's EVM address covers every EVM chain, so the name's record on
    // the default one is the one saved.
    const nameChainIds = useCapableChainIds('nameService')
    const {
        resolvedAddress,
        isNameResolved,
        isNameResolving,
        resolvedName,
        resolvedScope,
        isNameLookupFailed,
        retryNameLookup,
    } = useNameResolve(rawAddressInput, nameChainIds)
    // A search isn't limited to the name asked for, and another name's own
    // on-chain record would pass the check.
    const isTypedNameResolved =
        isNameResolved &&
        !!resolvedScope &&
        !!resolvedName &&
        isSameName(resolvedScope, resolvedName, rawAddressInput)
    const {
        verifyName,
        isVerifyingName: isCheckingName,
        cancelNameVerification,
    } = useNameVerification(resolvedScope, {
        expiredCopy: NAME_EXPIRED_SAVE_COPY,
    })
    const [checkAttempt, setCheckAttempt] = useState(0)

    const setAddresses = useCallback(
        (next: ContactAddresses) =>
            setValue('addresses', next, {
                shouldValidate: true,
                shouldDirty: true,
            }),
        [setValue],
    )

    const closeInput = useCallback(() => {
        setRawAddressInput('')
        setIsInputRequested(false)
    }, [])

    const commitAddress = useCallback(
        (match: AddressFamilyMatch) => {
            const held = addresses[match.family]
            if (
                held &&
                !isSameFamilyAddress(match.family, held, match.address)
            ) {
                setPendingReplacement(match)
                return
            }
            setAddresses({ ...addresses, [match.family]: match.address })
            closeInput()
        },
        [addresses, setAddresses, closeInput],
    )

    const onAddressInputChange = useCallback(
        (text: string) => {
            cancelNameVerification()
            setCheckAttempt(attempt => attempt + 1)
            const sanitized = text.replace(/\s/g, '')
            // The same text again changes no search key, so nothing would rerun.
            if (isNameLookupFailed && sanitized === rawAddressInput) {
                retryNameLookup()
            }
            setRawAddressInput(sanitized)
            const match = addressFamilyOf(sanitized)
            if (match) commitAddress(match)
        },
        [
            commitAddress,
            cancelNameVerification,
            isNameLookupFailed,
            rawAddressInput,
            retryNameLookup,
        ],
    )

    // Read when the check answers, so a row removed meanwhile stays removed
    // and editing rows never restarts a check.
    const commitAddressRef = useRef(commitAddress)
    commitAddressRef.current = commitAddress

    useEffect(() => {
        if (!isTypedNameResolved || !resolvedName) return
        const match = addressFamilyOf(resolvedAddress)
        if (!match) return
        void verifyName(resolvedName, resolvedAddress).then(isVerified => {
            if (isVerified) commitAddressRef.current(match)
        })
        return cancelNameVerification
    }, [
        isTypedNameResolved,
        resolvedName,
        resolvedAddress,
        checkAttempt,
        verifyName,
        cancelNameVerification,
    ])

    const confirmReplacement = useCallback(() => {
        if (!pendingReplacement) return
        setAddresses({
            ...addresses,
            [pendingReplacement.family]: pendingReplacement.address,
        })
        setPendingReplacement(undefined)
        closeInput()
    }, [pendingReplacement, addresses, setAddresses, closeInput])

    const cancelReplacement = useCallback(() => {
        setPendingReplacement(undefined)
        closeInput()
    }, [closeInput])

    const removeAddress = useCallback(
        (family: ChainFamily) => {
            const { [family]: _, ...rest } = addresses
            setAddresses(rest)
        },
        [addresses, setAddresses],
    )

    const showAddressInput = useCallback(() => setIsInputRequested(true), [])

    const onPickImage = useCallback(async () => {
        const uri = await pickFromGallery()
        if (uri) {
            setValue('image', uri, { shouldValidate: true, shouldDirty: true })
        }
    }, [pickFromGallery, setValue])

    const addressRows = useMemo(
        (): ContactAddressRow[] =>
            CHAIN_FAMILIES.flatMap(family => {
                const address = addresses[family]
                if (!address) return []
                const isDuplicate = contacts.some(contact => {
                    const other = contact.addresses[family]
                    return (
                        contact.id !== initialContact?.id &&
                        !!other &&
                        isSameFamilyAddress(family, other, address)
                    )
                })
                return [{ family, address, isDuplicate }]
            }),
        [addresses, contacts, initialContact?.id],
    )

    const isAddressInputInvalid =
        rawAddressInput.length > 0 &&
        !isNameResolving &&
        !isTypedNameResolved &&
        !isNameLookupFailed &&
        addressFamilyOf(rawAddressInput) === undefined

    const nameResolution = useMemo<NameResolutionState>(
        () => ({
            resolvedAddress,
            isNameResolved: isTypedNameResolved,
            isNameResolving: isNameResolving || isCheckingName,
            resolvedName,
        }),
        [
            resolvedAddress,
            isTypedNameResolved,
            isNameResolving,
            isCheckingName,
            resolvedName,
        ],
    )

    return useMemo(
        () => ({
            control,
            handleSubmit,
            setError,
            errors,
            isValid,
            addresses,
            addressRows,
            isAddressInputVisible,
            rawAddressInput,
            isAddressInputInvalid,
            isCheckingName,
            isNameLookupFailed,
            pendingReplacement,
            imageUri,
            nameResolution,
            showAddressInput,
            onAddressInputChange,
            confirmReplacement,
            cancelReplacement,
            removeAddress,
            onPickImage,
        }),
        [
            control,
            handleSubmit,
            setError,
            errors,
            isValid,
            addresses,
            addressRows,
            isAddressInputVisible,
            rawAddressInput,
            isAddressInputInvalid,
            isCheckingName,
            isNameLookupFailed,
            pendingReplacement,
            imageUri,
            nameResolution,
            showAddressInput,
            onAddressInputChange,
            confirmReplacement,
            cancelReplacement,
            removeAddress,
            onPickImage,
        ],
    )
}
