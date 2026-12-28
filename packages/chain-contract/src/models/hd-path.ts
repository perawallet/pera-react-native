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

import { HdPathPositionError } from '../errors'
import type { SigningScheme } from './domain'

/** Pera's position in a seed, the same on every chain. */
export interface HdPathPosition {
    account: number
    keyIndex: number
}

export type HdPathIndex = keyof HdPathPosition

export interface HdWalkPolicy {
    /** Consecutive unused numbers that end the search. */
    gapLimit: number
    /**
     * Numbers an unattended search tries before it stops and says so. Well past
     * the gap, so a node that reports every address active can't walk forever:
     * each number tried can save a key. Kept low on purpose, as such a walk
     * shouldn't run long on a node's say-so, and the user can ask to go on.
     */
    indexLimit: number
}

export type HdPathSegment =
    | { value: number; isHardened: boolean }
    | { index: HdPathIndex; isHardened: boolean; walk: HdWalkPolicy }

export interface HdPathTemplate {
    /** One of the chain's `schemes`; paths of one chain can sign differently. */
    scheme: SigningScheme
    /** Always hardened. */
    purpose: number
    /** SLIP-0044, always hardened. */
    coinType: number
    /** What follows the coin type, in order. */
    segments: readonly HdPathSegment[]
}

const hasSegment = (template: HdPathTemplate, index: HdPathIndex): boolean =>
    template.segments.some(
        segment => 'index' in segment && segment.index === index,
    )

/** False when a number that isn't 0 has no segment in the template. */
export const hdPathHolds = (
    template: HdPathTemplate,
    { account, keyIndex }: HdPathPosition,
): boolean =>
    (account === 0 || hasSegment(template, 'account')) &&
    (keyIndex === 0 || hasSegment(template, 'keyIndex'))

/**
 * The `m/`-prefixed path, with `'` on hardened segments. Throws
 * {@link HdPathPositionError} for a position the template doesn't hold, so two
 * positions never land on one key.
 */
export const buildHdPath = (
    template: HdPathTemplate,
    position: HdPathPosition,
): string => {
    if (!hdPathHolds(template, position)) {
        throw new HdPathPositionError(position)
    }
    const segments = template.segments.map(segment => {
        const value =
            'index' in segment ? position[segment.index] : segment.value
        return segment.isHardened ? `${value}'` : `${value}`
    })
    return [
        'm',
        `${template.purpose}'`,
        `${template.coinType}'`,
        ...segments,
    ].join('/')
}
