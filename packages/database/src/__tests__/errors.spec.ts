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

import { describe, it, expect } from 'vitest'
import { classifyDatabaseError, DatabaseSchemaMismatchError } from '../errors'

describe('classifyDatabaseError', () => {
    it.each([
        ['Error code 26: file is not a database', 'unreadable'],
        ['database disk image is malformed', 'unreadable'],
        ['malformed database schema (assets)', 'unreadable'],
        ['database or disk is full', 'transient'],
        ['disk I/O error', 'transient'],
        ['out of memory', 'transient'],
        ['database is locked', 'transient'],
        ['database table is locked', 'transient'],
        ['unable to open database file', 'transient'],
        ['Could not open database', 'transient'],
        ['UNIQUE constraint failed: assets_node.id', 'rejected'],
        ['no such column: foo', 'rejected'],
    ])('maps "%s" to %s', (message, kind) => {
        expect(classifyDatabaseError(new Error(message))).toBe(kind)
    })

    it('matches a message carried by a cause two levels down', () => {
        const error = new Error('Failed query', {
            cause: new Error('driver failure', {
                cause: new Error('database disk image is malformed'),
            }),
        })

        expect(classifyDatabaseError(error)).toBe('unreadable')
    })

    it('reads a locked file as transient even when a cause also looks corrupt', () => {
        const error = new Error('database is locked', {
            cause: new Error('file is not a database'),
        })

        expect(classifyDatabaseError(error)).toBe('transient')
    })

    it('treats a value that is not an Error as rejected', () => {
        expect(classifyDatabaseError('file is not a database')).toBe('rejected')
        expect(classifyDatabaseError(undefined)).toBe('rejected')
    })
})

describe('DatabaseSchemaMismatchError', () => {
    it('carries a constant message and a stable name per mismatch', () => {
        const newer = new DatabaseSchemaMismatchError('newer')
        const diverged = new DatabaseSchemaMismatchError('diverged')

        expect(newer.name).toBe('DatabaseSchemaMismatchError')
        expect(newer.mismatch).toBe('newer')
        expect(diverged.mismatch).toBe('diverged')
        expect(newer.message).not.toBe(diverged.message)
    })
})
