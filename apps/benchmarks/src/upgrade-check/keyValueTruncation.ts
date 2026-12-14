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
import type { Optional } from '@perawallet/wallet-core-shared'
import type { UpgradeCheckPhase } from './protocol'

/** The MMKV instance each truncation phase damages. */
export const TRUNCATED_INSTANCES = {
    'truncate-keystore': 'keystore',
    'truncate-default': 'mmkv.default',
} as const satisfies Partial<Record<UpgradeCheckPhase, string>>

/** A write torn part-way: the file ends short of the bytes its header counts. */
export const TORN_TAIL_BYTES = 16

const HEADER_BYTES = 4
const META_BYTES = 32
// MMKVMetaInfo: sequence (full write-backs) at 8, actual size at 28, and the
// last confirmed actual size at 32, which MMKV falls back to before it tries
// recover-on-error.
const META_CONFIRMED_BYTES = 40
const META_VERSION_OFFSET = 4
const META_SEQUENCE_OFFSET = 8
const META_ACTUAL_SIZE_OFFSET = 28
const META_LAST_CONFIRMED_SIZE_OFFSET = 32
// From this meta version on the used size lives in the meta file; the data
// file's own size field is no longer kept (a device read it as zero).
const META_SIZE_VERSION = 3

const readU32 = (bytes: Uint8Array, offset: number): number =>
    (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
    0

/**
 * The used bytes of an MMKV data file, header included. MMKV keeps the used
 * size in the meta file (`<id>.crc`) from version 3 and in the data file's
 * first four bytes before that, both little-endian.
 */
export const usedBytesOf = (
    dataHeader: Uint8Array,
    metaHeader?: Uint8Array,
): number => {
    if (
        metaHeader !== undefined &&
        metaHeader.length >= META_BYTES &&
        readU32(metaHeader, META_VERSION_OFFSET) >= META_SIZE_VERSION
    ) {
        return HEADER_BYTES + readU32(metaHeader, META_ACTUAL_SIZE_OFFSET)
    }
    if (dataHeader.length < HEADER_BYTES) return HEADER_BYTES
    return HEADER_BYTES + readU32(dataHeader, 0)
}

/** `4 + actualSize - TORN_TAIL_BYTES`, never below the header. */
export type MetaConfirmation = {
    fullWritebacks: number
    lastConfirmedBytes: number
}

export const metaConfirmationOf = (
    metaHeader?: Uint8Array,
): Optional<MetaConfirmation> => {
    if (
        metaHeader === undefined ||
        metaHeader.length < META_CONFIRMED_BYTES ||
        readU32(metaHeader, META_VERSION_OFFSET) < META_SIZE_VERSION
    ) {
        return undefined
    }
    return {
        fullWritebacks: readU32(metaHeader, META_SEQUENCE_OFFSET),
        lastConfirmedBytes:
            HEADER_BYTES + readU32(metaHeader, META_LAST_CONFIRMED_SIZE_OFFSET),
    }
}

export const truncatedLength = (
    dataHeader: Uint8Array,
    metaHeader?: Uint8Array,
): number =>
    Math.max(
        HEADER_BYTES,
        usedBytesOf(dataHeader, metaHeader) - TORN_TAIL_BYTES,
    )

export type TruncationRecord = {
    instanceId: string
    bytesBefore: number
    usedBytes: number
    bytesAfter: number
    meta?: MetaConfirmation
}

const readHead = (file: File, length: number): Uint8Array => {
    const handle = file.open(FileMode.ReadOnly)
    try {
        return handle.readBytesSync(length)
    } finally {
        handle.close()
    }
}

/**
 * Cuts the instance's data file short. Synchronous because it runs while the
 * entry's imports evaluate, before anything has opened the file: MMKV maps a
 * file once, so only a relaunch makes it read this one.
 */
export const truncateKeyValueFile = (instanceId: string): TruncationRecord => {
    const file = new File(Paths.document, 'mmkv', instanceId)
    if (!file.exists) throw new Error(`No MMKV data file for ${instanceId}`)

    const meta = new File(Paths.document, 'mmkv', `${instanceId}.crc`)
    const metaHeader: Optional<Uint8Array> = meta.exists
        ? readHead(meta, META_CONFIRMED_BYTES)
        : undefined

    const reader = file.open(FileMode.ReadOnly)
    let kept: Uint8Array
    let bytesBefore: number
    let usedBytes: number
    try {
        bytesBefore = reader.size ?? 0
        const header = reader.readBytesSync(HEADER_BYTES)
        usedBytes = usedBytesOf(header, metaHeader)
        reader.offset = 0
        kept = reader.readBytesSync(
            Math.min(bytesBefore, truncatedLength(header, metaHeader)),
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
            meta: metaConfirmationOf(metaHeader),
        }
    } finally {
        check.close()
    }
}
