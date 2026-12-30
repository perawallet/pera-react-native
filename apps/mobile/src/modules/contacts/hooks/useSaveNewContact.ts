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

import { useCallback, useRef } from 'react'
import { useNavigation } from '@react-navigation/native'
import {
    contactFromFormValues,
    useContacts,
    type ContactFormValues,
} from '@perawallet/wallet-core-contacts'

import { bottomSheetNotifier } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'

type UseSaveNewContactResult = (data: ContactFormValues) => void

/** Adds the form's contact, says so, and leaves the screen. */
export const useSaveNewContact = (): UseSaveNewContactResult => {
    const { t } = useLanguage()
    const { successToast } = useToast()
    const { addContact, setSelectedContact } = useContacts()
    const navigation = useNavigation()
    // A second tap lands before the screen has left.
    const hasSavedRef = useRef(false)

    return useCallback(
        (data: ContactFormValues) => {
            if (hasSavedRef.current) return
            const contact = contactFromFormValues(data)
            addContact(contact)
            hasSavedRef.current = true
            // From the Send flow this runs inside a sheet, which covers the
            // root notifier; the sheet's own one is null when no sheet is up.
            successToast(
                t('contacts.add_contact.added_title'),
                t('contacts.add_contact.added_body', { name: contact.name }),
                { notifier: bottomSheetNotifier.current ?? undefined },
            )

            setSelectedContact(null)
            navigation.goBack()
        },
        [addContact, setSelectedContact, navigation, successToast, t],
    )
}
