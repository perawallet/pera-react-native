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

import { Directory, File, Paths } from 'expo-file-system'
import { logger } from '@perawallet/wallet-core-shared'

const STAGING_FOLDER = 'staged'

// Long enough for the app a file was shared with to have read it.
const MAX_AGE_MS = 60 * 60 * 1000

// Earlier versions wrote these straight into the cache folder.
const UNSTAGED_FILE =
    /^(collectible_.*|pera-card-statement-.*\.pdf|pera-backup-.*\.json|.*\.csv)$/

let stagedCount = 0
const openFolders = new Set<string>()

const stagedFolders = (): (Directory | File)[] => {
    const root = new Directory(Paths.cache, STAGING_FOLDER)
    return root.exists ? root.list() : []
}

const deleteAll = (entries: (Directory | File)[]): void => {
    for (const entry of entries) {
        try {
            if (entry.exists) entry.delete()
        } catch (error) {
            logger.warn('Could not delete a staged file', { error })
        }
    }
}

const isOld = ({ name }: Directory | File): boolean =>
    Math.abs(Date.now() - Number.parseInt(name, 10)) > MAX_AGE_MS

/**
 * A cache file to write, in a folder of its own, so that two of the same name
 * never touch each other. End it with `unstageFile`, or with `keepStagedFile`
 * while another app may still read it.
 */
export const stageFile = (fileName: string): File => {
    deleteAll(
        stagedFolders().filter(
            folder => isOld(folder) && !openFolders.has(folder.name),
        ),
    )
    stagedCount += 1
    const name = `${Date.now()}-${stagedCount}`
    const folder = new Directory(Paths.cache, STAGING_FOLDER, name)
    folder.create({ intermediates: true })
    openFolders.add(name)
    return new File(folder, fileName)
}

export const unstageFile = (file: File): void => {
    const folder = file.parentDirectory
    openFolders.delete(folder.name)
    deleteAll([folder])
}

/** Leaves the file for a later `stageFile` or `clearStagedFiles` to delete. */
export const keepStagedFile = (file: File): void => {
    openFolders.delete(file.parentDirectory.name)
}

/** Deletes every staged file but those still open, as under a share sheet. */
export const clearStagedFiles = (): void => {
    try {
        deleteAll(stagedFolders().filter(({ name }) => !openFolders.has(name)))
    } finally {
        deleteAll(
            new Directory(Paths.cache)
                .list()
                .filter(entry => UNSTAGED_FILE.test(entry.name)),
        )
    }
}
