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

import type { ChainFamily } from './identity'

/** What shared code may read of any family's member, per slot. */
export interface ChainFamilySlots {
    networkRef: object
    accountNative: object
    holdingNative: object
    assetData: object
    submissionData: object
    // `object &`: with only an optional field this is a weak type, which a
    // family's state sharing no field with it would fail to satisfy.
    accountState: object & { authAddress?: string }
    transactionData: object
    paymentData: object
    actionData: { action: string; sender: string }
}

export type ChainFamilySlot = keyof ChainFamilySlots

/** Empty here. Each family's package adds its own entry. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ChainFamilyMembers {}

/** Rejects a missing slot, an unknown one, or one without its shared fields. */
export type DefineChainFamily<
    M extends ChainFamilySlots &
        Record<Exclude<keyof M, ChainFamilySlot>, never>,
> = M

/** A slot the family has nothing to add to. Use `never` for one it doesn't have. */
export type NoFamilyData = Record<never, never>

// Distributes over `T`, so a member that is itself a union stays one and `never`
// drops out. Mapped so a member reads as one object rather than an intersection.
type Tagged<F, T> = T extends unknown
    ? { [K in keyof (T & { family: F })]: (T & { family: F })[K] }
    : never

// A family with no entry in the program still has the slot's shared fields.
type MemberOf<F, S extends ChainFamilySlot> = Tagged<
    F,
    F extends keyof ChainFamilyMembers
        ? ChainFamilyMembers[F] extends Record<S, infer T>
            ? T
            : never
        : ChainFamilySlots[S]
>

type Families = ChainFamily | keyof ChainFamilyMembers

/** One member per family, each tagged with `family`. */
export type ChainFamilyUnion<S extends ChainFamilySlot> = {
    [F in Families]: MemberOf<F, S>
}[Families]
