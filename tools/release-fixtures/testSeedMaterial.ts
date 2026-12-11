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

import type { KeystoreRecord } from './keystoreRecords.js'

const ED25519_SECRET_KEY_BYTES = 64

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

const parentOf = (record: KeystoreRecord): string | undefined => {
    const parent = record.metadata.parentKeyId
    return typeof parent === 'string' ? parent : undefined
}

/**
 * Record ids that hold secret material not derived from the public test seed,
 * each with the reason. A record passes when its secret is the entropy (or a
 * 64-byte Ed25519 secret key starting with it), when it is an HD root whose
 * entropy child is, or when its `parentKeyId` chain reaches one that passes.
 */
export const testSeedViolations = (
    records: readonly KeystoreRecord[],
    entropyHex: string,
): string[] => {
    const byId = new Map(records.map(record => [record.id, record]))

    const isEntropy = (record: KeystoreRecord): boolean => {
        const secret = record.secret
        if (secret === undefined) return false
        const hex = hexOf(secret)
        return (
            hex === entropyHex ||
            (secret.length === ED25519_SECRET_KEY_BYTES &&
                hex.startsWith(entropyHex))
        )
    }

    const isAnchor = (record: KeystoreRecord): boolean => {
        if (isEntropy(record)) return true
        if (record.type !== 'hd-root-key') return false
        return records.some(
            child =>
                parentOf(child) === record.id &&
                child.metadata.entropyKey === true &&
                isEntropy(child),
        )
    }

    const violations: string[] = []
    for (const record of records) {
        if (record.secret === undefined || isAnchor(record)) continue
        const seen = new Set([record.id])
        let current = record
        let reason: string | undefined
        for (;;) {
            const parentId = parentOf(current)
            if (parentId === undefined) {
                reason = 'secret is not derived from the test seed'
                break
            }
            const parent = byId.get(parentId)
            if (parent === undefined) {
                reason = `parent ${parentId} is missing`
                break
            }
            if (seen.has(parent.id)) {
                reason = 'parent chain is a cycle'
                break
            }
            if (isAnchor(parent)) break
            seen.add(parent.id)
            current = parent
        }
        if (reason !== undefined) violations.push(`${record.id}: ${reason}`)
    }
    return violations
}
