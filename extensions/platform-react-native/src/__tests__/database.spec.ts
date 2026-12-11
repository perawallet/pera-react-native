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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { RNDatabaseService } from '../services/database'

const mockCloseAsync = vi.fn()
const mockRunAsync = vi.fn().mockResolvedValue(undefined)
const mockGetAllAsync = vi.fn().mockResolvedValue([])
const mockExecAsync = vi.fn().mockResolvedValue(undefined)
const mockDb = {
    closeAsync: mockCloseAsync,
    runAsync: mockRunAsync,
    getAllAsync: mockGetAllAsync,
    execAsync: mockExecAsync,
}

const createClientMock = () => ({
    closeAsync: vi.fn().mockResolvedValue(undefined),
    runAsync: vi.fn().mockResolvedValue(undefined),
    getAllAsync: vi.fn().mockResolvedValue([]),
    execAsync: vi.fn().mockResolvedValue(undefined),
})
const mockOpenDatabaseAsync = vi.fn().mockResolvedValue(mockDb)
const mockDeleteDatabaseAsync = vi.fn().mockResolvedValue(undefined)

const { files, moves, deletions, failMoveTo } = vi.hoisted(() => ({
    files: new Set<string>(),
    failMoveTo: new Set<string>(),
    moves: [] as Array<[string, string]>,
    deletions: [] as string[],
}))

vi.mock('expo-sqlite', () => ({
    openDatabaseAsync: (...args: unknown[]) => mockOpenDatabaseAsync(...args),
    deleteDatabaseAsync: (...args: unknown[]) =>
        mockDeleteDatabaseAsync(...args),
    defaultDatabaseDirectory: '/databases',
}))

// A fake File over a set of existing paths: a move renames the path.
vi.mock('expo-file-system', () => ({
    File: class {
        readonly path: string
        constructor(directory: string, fileName: string) {
            this.path = `${directory}/${fileName}`
        }
        get exists() {
            return files.has(this.path)
        }
        delete() {
            files.delete(this.path)
            deletions.push(this.path)
        }
        async move(destination: { path: string }) {
            if (failMoveTo.has(destination.path)) throw new Error('move failed')
            files.delete(this.path)
            files.add(destination.path)
            moves.push([this.path, destination.path])
        }
    },
}))

const DIR = 'file:///databases'

describe('RNDatabaseService', () => {
    let service: RNDatabaseService

    beforeEach(() => {
        service = new RNDatabaseService()
        vi.clearAllMocks()
        files.clear()
        failMoveTo.clear()
        moves.length = 0
        deletions.length = 0
    })

    describe('open', () => {
        it('opens a new database on first call', async () => {
            const result = await service.open('test.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledWith('test.db')
            expect(result.driver).toBe(mockDb)
        })

        it('returns cached database on subsequent calls', async () => {
            await service.open('test.db')
            await service.open('test.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1)
        })

        it('opens separate databases for different names', async () => {
            const secondMockDb = {
                closeAsync: vi.fn(),
                execAsync: vi.fn().mockResolvedValue(undefined),
            }
            mockOpenDatabaseAsync
                .mockResolvedValueOnce(mockDb)
                .mockResolvedValueOnce(secondMockDb)

            const first = await service.open('first.db')
            const second = await service.open('second.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2)
            expect(first.driver).toBe(mockDb)
            expect(second.driver).toBe(secondMockDb)
        })

        it('configures WAL, relaxed sync, and a busy timeout on open', async () => {
            await service.open('test.db')

            const pragmas = mockExecAsync.mock.calls
                .map(call => String(call[0]))
                .join('\n')
            expect(pragmas).toContain('journal_mode = WAL')
            expect(pragmas).toContain('synchronous = NORMAL')
            expect(pragmas).toContain('busy_timeout')
        })

        it('applies the open pragmas once per connection, not per handle', async () => {
            await service.open('test.db')
            await service.open('test.db')

            expect(mockExecAsync).toHaveBeenCalledTimes(1)
        })
    })

    describe('getDatabase', () => {
        it('returns a Drizzle database instance', async () => {
            const result = await service.getDatabase('test.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledWith('test.db')
            expect(result).toHaveProperty('select')
            expect(result).toHaveProperty('insert')
            expect(result).toHaveProperty('delete')
            expect(result).toHaveProperty('run')
            expect(result).toHaveProperty('all')
        })

        it('opens one write and one read connection, reused across calls', async () => {
            await service.getDatabase('test.db')
            await service.getDatabase('test.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2)
            expect(mockOpenDatabaseAsync).toHaveBeenCalledWith('test.db')
            expect(mockOpenDatabaseAsync).toHaveBeenCalledWith('test.db', {
                useNewConnection: true,
            })
        })

        it('routes writes to the write connection and reads to the read connection', async () => {
            const writeClient = createClientMock()
            const readClient = createClientMock()
            mockOpenDatabaseAsync
                .mockResolvedValueOnce(writeClient)
                .mockResolvedValueOnce(readClient)

            const db = await service.getDatabase('test.db')
            await db.run('insert into t values (1)')
            await db.all('select * from t')

            expect(writeClient.runAsync).toHaveBeenCalled()
            expect(readClient.getAllAsync).toHaveBeenCalled()
            expect(writeClient.getAllAsync).not.toHaveBeenCalled()
            expect(readClient.runAsync).not.toHaveBeenCalled()
        })

        it('close tears down both connections', async () => {
            const writeClient = createClientMock()
            const readClient = createClientMock()
            mockOpenDatabaseAsync
                .mockResolvedValueOnce(writeClient)
                .mockResolvedValueOnce(readClient)

            await service.getDatabase('test.db')
            await service.close('test.db')

            expect(writeClient.closeAsync).toHaveBeenCalled()
            expect(readClient.closeAsync).toHaveBeenCalled()
        })
    })

    describe('close', () => {
        it('closes an open database', async () => {
            await service.open('test.db')
            await service.close('test.db')

            expect(mockCloseAsync).toHaveBeenCalledOnce()
        })

        it('does nothing for an unknown database name', async () => {
            await service.close('unknown.db')

            expect(mockCloseAsync).not.toHaveBeenCalled()
        })

        it('removes database from cache so next open creates a new one', async () => {
            await service.open('test.db')
            await service.close('test.db')

            await service.open('test.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2)
        })
    })

    describe('delete', () => {
        it('closes the database and deletes the file', async () => {
            await service.open('test.db')
            await service.delete('test.db')

            expect(mockCloseAsync).toHaveBeenCalledOnce()
            expect(mockDeleteDatabaseAsync).toHaveBeenCalledWith('test.db')
        })

        it('deletes even if database was not previously opened', async () => {
            await service.delete('unknown.db')

            expect(mockCloseAsync).not.toHaveBeenCalled()
            expect(mockDeleteDatabaseAsync).toHaveBeenCalledWith('unknown.db')
        })

        it('removes database from cache so next open creates a new one', async () => {
            await service.open('test.db')
            await service.delete('test.db')
            await service.open('test.db')

            expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(2)
        })
    })

    describe('drizzle proxy SQL execution', () => {
        it('routes run() to runAsync and rewrites null params to NULL literals', async () => {
            const { sql } = await import('drizzle-orm')
            const db = await service.getDatabase('test.db')

            await db.run(sql`INSERT INTO t VALUES (${'x'}, ${null}, ${42})`)

            const [rewritten, params] = mockRunAsync.mock.calls.at(-1)!
            expect(rewritten).toMatch(/NULL/)
            expect(params).toEqual(['x', 42])
        })

        it('routes select() through getAllAsync and maps rows to value arrays', async () => {
            mockGetAllAsync.mockResolvedValueOnce([
                { id: 1, name: 'a' },
                { id: 2, name: 'b' },
            ])

            const { sql } = await import('drizzle-orm')
            const db = await service.getDatabase('test.db')

            const rows = await db.all(sql`SELECT id, name FROM t`)

            expect(mockGetAllAsync).toHaveBeenCalled()
            expect(rows).toEqual([
                [1, 'a'],
                [2, 'b'],
            ])
        })

        it('stringifies non-primitive, non-Uint8Array params before binding', async () => {
            const { sql } = await import('drizzle-orm')
            const db = await service.getDatabase('test.db')

            await db.run(sql`INSERT INTO t VALUES (${{ nested: true }})`)

            const [, params] = mockRunAsync.mock.calls.at(-1)!
            expect(params[0]).toBe('[object Object]')
        })
    })

    describe('open failure', () => {
        it('closes a connection whose pragmas threw and rethrows', async () => {
            const broken = createClientMock()
            broken.execAsync.mockRejectedValueOnce(
                new Error('file is not a database'),
            )
            mockOpenDatabaseAsync.mockResolvedValueOnce(broken)

            await expect(service.open('test.db')).rejects.toThrow(
                'file is not a database',
            )

            expect(broken.closeAsync).toHaveBeenCalledOnce()
        })

        it('closes a read connection whose pragmas threw', async () => {
            const writeClient = createClientMock()
            const readClient = createClientMock()
            readClient.execAsync.mockRejectedValueOnce(new Error('malformed'))
            mockOpenDatabaseAsync
                .mockResolvedValueOnce(writeClient)
                .mockResolvedValueOnce(readClient)

            await expect(service.getDatabase('test.db')).rejects.toThrow(
                'malformed',
            )

            expect(readClient.closeAsync).toHaveBeenCalledOnce()
        })
    })

    describe('moveAside', () => {
        it('closes both connections, then moves the file with its journal files to the kept slot', async () => {
            const writeClient = createClientMock()
            const readClient = createClientMock()
            mockOpenDatabaseAsync
                .mockResolvedValueOnce(writeClient)
                .mockResolvedValueOnce(readClient)
            await service.getDatabase('test.db')
            for (const suffix of ['', '-wal', '-shm']) {
                files.add(`${DIR}/test.db${suffix}`)
            }

            await service.moveAside('test.db')

            expect(writeClient.closeAsync).toHaveBeenCalledOnce()
            expect(readClient.closeAsync).toHaveBeenCalledOnce()
            expect(moves).toEqual([
                [`${DIR}/test.db`, `${DIR}/test.db.aside`],
                [`${DIR}/test.db-wal`, `${DIR}/test.db.aside-wal`],
                [`${DIR}/test.db-shm`, `${DIR}/test.db.aside-shm`],
            ])
            expect(files.has(`${DIR}/test.db`)).toBe(false)
        })

        it('rotates an earlier kept copy to the older slot and deletes the one before it', async () => {
            for (const path of [
                'test.db',
                'test.db.aside',
                'test.db.aside-wal',
                'test.db.aside.prev',
            ]) {
                files.add(`${DIR}/${path}`)
            }

            await service.moveAside('test.db')

            expect(deletions).toEqual([`${DIR}/test.db.aside.prev`])
            expect(moves).toEqual([
                [`${DIR}/test.db.aside`, `${DIR}/test.db.aside.prev`],
                [`${DIR}/test.db.aside-wal`, `${DIR}/test.db.aside.prev-wal`],
                [`${DIR}/test.db`, `${DIR}/test.db.aside`],
            ])
        })

        it('puts every file back when a move fails part-way', async () => {
            for (const path of ['test.db', 'test.db-wal', 'test.db.aside']) {
                files.add(`${DIR}/${path}`)
            }
            failMoveTo.add(`${DIR}/test.db.aside-wal`)

            await expect(service.moveAside('test.db')).rejects.toThrow(
                'move failed',
            )

            expect([...files].sort()).toEqual(
                [
                    `${DIR}/test.db`,
                    `${DIR}/test.db-wal`,
                    `${DIR}/test.db.aside`,
                ].sort(),
            )
        })
    })

    describe('discardAside', () => {
        it('deletes every kept copy and leaves the live files and connections alone', async () => {
            await service.open('test.db')
            for (const path of [
                'test.db',
                'test.db.aside',
                'test.db.aside-shm',
                'test.db.aside.prev',
            ]) {
                files.add(`${DIR}/${path}`)
            }

            await service.discardAside('test.db')

            expect(deletions.sort()).toEqual([
                `${DIR}/test.db.aside`,
                `${DIR}/test.db.aside-shm`,
                `${DIR}/test.db.aside.prev`,
            ])
            expect(files.has(`${DIR}/test.db`)).toBe(true)
            expect(mockCloseAsync).not.toHaveBeenCalled()
        })
    })

    describe('restoreAside', () => {
        it('deletes the live files and moves the kept copy back', async () => {
            files.add(`${DIR}/test.db`)
            files.add(`${DIR}/test.db-wal`)
            files.add(`${DIR}/test.db.aside`)
            files.add(`${DIR}/test.db.aside-wal`)

            await service.restoreAside('test.db')

            expect(deletions).toEqual([`${DIR}/test.db`, `${DIR}/test.db-wal`])
            expect(moves).toEqual([
                [`${DIR}/test.db.aside`, `${DIR}/test.db`],
                [`${DIR}/test.db.aside-wal`, `${DIR}/test.db-wal`],
            ])
        })

        it('rejects and leaves the live files alone when there is no kept copy', async () => {
            files.add(`${DIR}/test.db`)

            await expect(service.restoreAside('test.db')).rejects.toThrow(
                'No kept copy',
            )

            expect(deletions).toEqual([])
            expect(files.has(`${DIR}/test.db`)).toBe(true)
        })
    })
})
