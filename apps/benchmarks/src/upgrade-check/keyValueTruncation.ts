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

import { File, FileMode, Paths } from 'expo-file-system'
import type { UpgradeCheckPhase } from './protocol'

/** The MMKV instance each truncation phase damages. */
export const TRUNCATED_INSTANCES = {
    'truncate-keystore': 'keystore',
    'truncate-default': 'mmkv.default',
} as const satisfies Partial<Record<UpgradeCheckPhase, string>>

/** A write torn part-way: the file ends short of the bytes its header counts. */
export const TORN_TAIL_BYTES = 16

const HEADER_BYTES = 4

/** MMKV's data file starts with the used size, a little-endian u32. */
export const usedBytesOf = (dataHeader: Uint8Array): number => {
    if (dataHeader.length < HEADER_BYTES) return HEADER_BYTES
    const actualSize =
        (dataHeader[0] |
            (dataHeader[1] << 8) |
            (dataHeader[2] << 16) |
            (dataHeader[3] << 24)) >>>
        0
    return HEADER_BYTES + actualSize
}

/** `4 + actualSize - TORN_TAIL_BYTES`, never below the header. */
export const truncatedLength = (dataHeader: Uint8Array): number =>
    Math.max(HEADER_BYTES, usedBytesOf(dataHeader) - TORN_TAIL_BYTES)

export type TruncationRecord = {
    instanceId: string
    bytesBefore: number
    usedBytes: number
    bytesAfter: number
}

/**
 * Cuts the instance's data file short. Synchronous because it runs while the
 * entry's imports evaluate, before anything has opened the file: MMKV maps a
 * file once, so only a relaunch makes it read this one.
 */
export const truncateKeyValueFile = (instanceId: string): TruncationRecord => {
    const file = new File(Paths.document, 'mmkv', instanceId)
    if (!file.exists) throw new Error(`No MMKV data file for ${instanceId}`)

    const reader = file.open(FileMode.ReadOnly)
    let kept: Uint8Array
    let bytesBefore: number
    let usedBytes: number
    try {
        bytesBefore = reader.size ?? 0
        usedBytes = usedBytesOf(reader.readBytesSync(HEADER_BYTES))
        reader.offset = 0
        kept = reader.readBytesSync(
            Math.min(
                bytesBefore,
                Math.max(HEADER_BYTES, usedBytes - TORN_TAIL_BYTES),
            ),
        )
    } finally {
        reader.close()
    }

    const writer = file.open(FileMode.Truncate)
    try {
        writer.writeBytesSync(kept)
    } finally {
        writer.close()
    }

    const check = file.open(FileMode.ReadOnly)
    try {
        return {
            instanceId,
            bytesBefore,
            usedBytes,
            bytesAfter: check.size ?? 0,
        }
    } finally {
        check.close()
    }
}
