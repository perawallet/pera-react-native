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

import { z } from 'zod'
import { CHAIN_FAMILIES } from '@perawallet/wallet-core-chain-contract'
import type { ContactAddresses, NewContact } from '../models'
import { addressFamilyOf, isValidFamilyAddress } from '../utils/addressFamily'

const heldAddresses = (addresses: ContactAddresses): ContactAddresses =>
    Object.fromEntries(
        Object.entries(addresses).filter(([, address]) => !!address),
    ) as ContactAddresses

export const contactSchema = z.object({
    id: z.string().optional(),
    name: z
        .string('Please enter a valid name')
        .min(1, { message: 'Please enter a valid name' }),
    // Checksum validation (not just shape) is what catches address typos;
    // a name attached to a mistyped address defeats the contact feature.
    addresses: z
        .partialRecord(z.enum(CHAIN_FAMILIES), z.string())
        .refine(addresses => Object.keys(heldAddresses(addresses)).length > 0, {
            message: 'Please add an address',
        })
        .refine(
            addresses =>
                Object.entries(heldAddresses(addresses)).every(
                    ([family, address]) =>
                        isValidFamilyAddress(
                            family as (typeof CHAIN_FAMILIES)[number],
                            address,
                        ),
                ),
            { message: 'Please enter a valid address' },
        ),
    //TODO we can probably do better with the NFD regex
    nfd: z
        .string()
        .regex(new RegExp('.*\\..*$'), {
            message: 'Please enter a valid NF Domain name',
        })
        .optional(),
    image: z.string().optional(),
})

export type ContactFormValues = z.infer<typeof contactSchema>

export const contactToFormValues = ({
    addresses,
    removedFamilies: _,
    ...rest
}: NewContact): ContactFormValues => ({
    ...rest,
    addresses: heldAddresses(addresses),
})

/**
 * The form edits every family, so a family it lacks is one the user removed.
 * A linked or scanned address reaches the form as written, so each is put in
 * its family's canonical form here.
 */
export const contactFromFormValues = ({
    addresses,
    ...rest
}: ContactFormValues): NewContact => ({
    ...rest,
    addresses: Object.fromEntries(
        Object.entries(heldAddresses(addresses)).map(([family, address]) => [
            family,
            addressFamilyOf(address)?.address ?? address,
        ]),
    ),
})
