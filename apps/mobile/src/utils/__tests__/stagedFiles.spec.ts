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

// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    clearStagedFiles,
    keepStagedFile,
    stageFile,
    unstageFile,
} from '../stagedFiles'
import { Directory, files, Paths, resetFiles } from './fakeFileSystem'

vi.mock('expo-file-system', () => import('./fakeFileSystem'))

const stage = (name: string) => {
    const file = stageFile(name)
    file.create()
    return file
}
const names = () => [...files.keys()].map(uri => uri.split('/').at(-1))

describe('stagedFiles', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        resetFiles()
    })
    afterEach(() => vi.useRealTimers())

    it('keeps two files of the same name apart', () => {
        const first = stage('ADDRESS.csv')
        const second = stage('ADDRESS.csv')

        unstageFile(first)

        expect([...files.keys()]).toEqual([second.uri])
        unstageFile(second)
    })

    it('deletes a shared file an hour later, not while another app may read it', () => {
        keepStagedFile(stage('first.csv'))

        vi.advanceTimersByTime(59 * 60 * 1000)
        keepStagedFile(stage('second.csv'))
        expect(names()).toEqual(['first.csv', 'second.csv'])

        vi.advanceTimersByTime(2 * 60 * 1000)
        keepStagedFile(stage('third.csv'))
        expect(names()).toEqual(['second.csv', 'third.csv'])
    })

    it('clears every shared file but the one still under the share sheet', () => {
        keepStagedFile(stage('shared.csv'))
        const open = stage('open.pdf')

        clearStagedFiles()
        expect(names()).toEqual(['open.pdf'])

        keepStagedFile(open)
        clearStagedFiles()
        expect(names()).toEqual([])
    })

    it('clears the files earlier versions left in the cache folder, and no other', () => {
        for (const name of [
            'ADDRESS.csv',
            'pera-card-statement-2026-01-02.pdf',
            'pera-backup-ABCDE.json',
            'pera-backup-encryption-key.json',
            'collectible_123',
            'collectible_123.mp4',
            'image-cache.db',
        ]) {
            files.set(`file:///cache/${name}`, 'x')
        }

        clearStagedFiles()

        expect(names()).toEqual(['image-cache.db'])
    })

    it.each([
        ['the cache folder', Paths.cache, ['ADDRESS.csv']],
        ['the staging folder', `${Paths.cache}/staged`, ['shared.csv']],
    ])('clears the rest when %s cannot be listed', (_folder, uri, left) => {
        keepStagedFile(stage('shared.csv'))
        files.set('file:///cache/ADDRESS.csv', 'x')
        const list = Directory.prototype.list
        vi.spyOn(Directory.prototype, 'list').mockImplementation(function (
            this: Directory,
        ) {
            if (this.uri === uri) throw new Error('unreadable')
            return list.call(this)
        })

        expect(clearStagedFiles).toThrow('unreadable')

        vi.restoreAllMocks()
        expect(names()).toEqual(left)
    })
})
