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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import Share from 'react-native-share'
import { shareFile } from '../shareFile'
import { File, files, resetFiles } from './fakeFileSystem'

vi.mock('expo-file-system', () => import('./fakeFileSystem'))

vi.mock('react-native-share', () => ({
    default: { open: vi.fn() },
}))

const FILE_NAME = 'report.csv'
const CONTENTS = 'a,b,c'
const MIME_TYPE = 'text/csv'

const shareCancelled = () =>
    Object.assign(new Error('CANCELLED'), { code: 'CANCELLED' })

describe('shareFile', () => {
    beforeEach(() => {
        resetFiles()
        vi.mocked(Share.open).mockResolvedValue({ success: true, message: '' })
    })

    it('stages the contents in a cache file and shares it with its name and type', async () => {
        await expect(
            shareFile(FILE_NAME, CONTENTS, { mimeType: MIME_TYPE }),
        ).resolves.toBe('shared')

        const [[uri, contents]] = [...files]
        expect(contents).toBe(CONTENTS)
        expect(Share.open).toHaveBeenCalledWith({
            url: uri,
            filename: FILE_NAME,
            type: MIME_TYPE,
            saveToFiles: false,
            failOnCancel: false,
        })
    })

    it('stages binary contents unchanged', async () => {
        const bytes = new Uint8Array([37, 80, 68, 70])

        await expect(
            shareFile('statement.pdf', bytes, { mimeType: 'application/pdf' }),
        ).resolves.toBe('shared')

        expect([...files.values()]).toEqual([bytes])
    })

    it('resolves cancelled when the share sheet is dismissed', async () => {
        vi.mocked(Share.open).mockResolvedValueOnce({
            success: false,
            message: '',
            dismissedAction: true,
        })

        await expect(
            shareFile(FILE_NAME, CONTENTS, { mimeType: MIME_TYPE }),
        ).resolves.toBe('cancelled')
    })

    it('keeps the staged file after a share-sheet share, which the target app may still be reading', async () => {
        await shareFile(FILE_NAME, CONTENTS, { mimeType: MIME_TYPE })

        expect(files.size).toBe(1)
    })

    it('leaves no file behind when writing it or opening the share sheet fails', async () => {
        vi.spyOn(File.prototype, 'write').mockImplementationOnce(() => {
            throw new Error('disk full')
        })
        await expect(
            shareFile(FILE_NAME, CONTENTS, { mimeType: MIME_TYPE }),
        ).rejects.toThrow('disk full')

        vi.mocked(Share.open).mockRejectedValueOnce(new Error('no activity'))
        await expect(
            shareFile(FILE_NAME, CONTENTS, { mimeType: MIME_TYPE }),
        ).rejects.toThrow('no activity')

        expect(files.size).toBe(0)
    })

    describe('with saveToFiles', () => {
        const options = { mimeType: MIME_TYPE, saveToFiles: true }

        it('removes the staged copy once Save to Files completes', async () => {
            await expect(shareFile(FILE_NAME, CONTENTS, options)).resolves.toBe(
                'shared',
            )

            expect(Share.open).toHaveBeenCalledWith(
                expect.objectContaining({ saveToFiles: true }),
            )
            expect(files.size).toBe(0)
        })

        it('resolves cancelled and removes the staged copy when Save to Files is dismissed', async () => {
            vi.mocked(Share.open).mockRejectedValueOnce(shareCancelled())

            await expect(shareFile(FILE_NAME, CONTENTS, options)).resolves.toBe(
                'cancelled',
            )
            expect(files.size).toBe(0)
        })

        it('rethrows any other failure and still removes the staged copy', async () => {
            vi.mocked(Share.open).mockRejectedValueOnce(
                new Error('Presentation failed'),
            )

            await expect(
                shareFile(FILE_NAME, CONTENTS, options),
            ).rejects.toThrow('Presentation failed')
            expect(files.size).toBe(0)
        })
    })
})
