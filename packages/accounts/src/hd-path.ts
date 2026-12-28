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

import {
    hdPathHolds,
    type HdPathTemplate,
} from '@perawallet/wallet-core-chain-contract'
import { InvalidHdPathError } from './errors'
import type { HdIndex } from './models'

/**
 * The number in each of `template.segments`, in order. `m/` is optional and
 * `h` may stand for `'`. Throws {@link InvalidHdPathError}
 * (`reason: 'malformed'`) for a path of another shape.
 */
export const parseHdPath = (
    hdPath: string,
    template: HdPathTemplate,
): readonly number[] => {
    const fail = (detail: string): never => {
        throw new InvalidHdPathError(hdPath, 'malformed', detail)
    }

    const parts = hdPath
        .trim()
        .replace(/^m\//, '')
        .split('/')
        .map(s => s.trim())

    const levels = [
        { label: 'purpose', isHardened: true },
        { label: 'coin type', isHardened: true },
        ...template.segments.map((segment, i) => ({
            label: 'index' in segment ? segment.index : `segment ${i + 1}`,
            isHardened: segment.isHardened,
        })),
    ]

    if (parts.length !== levels.length) {
        return fail(`expected ${levels.length} path segments`)
    }

    const parseIndex = (
        segment: string,
        label: string,
        isHardened: boolean,
    ): number => {
        const hardenedMarker = /['h]$/.test(segment)
        if (hardenedMarker !== isHardened) {
            return fail(`${label} must ${isHardened ? '' : 'not '}be hardened`)
        }
        const digits = isHardened ? segment.slice(0, -1) : segment
        if (!/^\d+$/.test(digits)) {
            return fail(`${label} is not a valid integer`)
        }
        return Number(digits)
    }

    const [purpose, coin, ...numbers] = levels.map(({ label, isHardened }, i) =>
        parseIndex(parts[i]!, label, isHardened),
    )

    if (purpose !== template.purpose) {
        return fail(`purpose must be ${template.purpose}, got ${purpose}`)
    }
    if (coin !== template.coinType) {
        return fail(`coin type must be ${template.coinType}, got ${coin}`)
    }

    return numbers
}

/** Throws {@link InvalidHdPathError} (`reason: 'malformed'`) when the path doesn't parse; a mismatch returns false. */
export const hdPathMatchesIndex = (
    hdPath: string,
    index: HdIndex,
    template: HdPathTemplate,
): boolean => {
    const numbers = parseHdPath(hdPath, template)
    return (
        hdPathHolds(template, index) &&
        template.segments.every(
            (segment, i) =>
                numbers[i] ===
                ('index' in segment ? index[segment.index] : segment.value),
        )
    )
}

/** Throws {@link InvalidHdPathError}: `'malformed'` when unparseable, `'mismatch'` when it names other coordinates. */
export const assertHdPathMatches = (
    hdPath: string,
    index: HdIndex,
    template: HdPathTemplate,
): void => {
    if (!hdPathMatchesIndex(hdPath, index, template)) {
        throw new InvalidHdPathError(
            hdPath,
            'mismatch',
            `does not match HD wallet (account=${index.account}, keyIndex=${index.keyIndex})`,
        )
    }
}
