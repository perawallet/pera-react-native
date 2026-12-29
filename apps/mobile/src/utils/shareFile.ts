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

import Share from 'react-native-share'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { keepStagedFile, stageFile, unstageFile } from './stagedFiles'

export type ShareFileResult = 'shared' | 'cancelled'

export type ShareFileOptions = {
    mimeType: string
    /** iOS only: opens Save to Files instead of the share sheet. */
    saveToFiles?: boolean
}

const SHARE_CANCELLED_CODE = 'CANCELLED'

export const shareFile = async (
    fileName: string,
    contents: string | Uint8Array<ArrayBuffer>,
    { mimeType, saveToFiles = false }: ShareFileOptions,
): Promise<ShareFileResult> => {
    const staged = stageFile(fileName)
    let isBeingRead = false
    try {
        staged.create()
        await staged.write(contents)
        const { success } = await Share.open({
            url: staged.uri,
            filename: fileName,
            type: mimeType,
            saveToFiles,
            failOnCancel: false,
        })
        // Android resolves once a target app is picked, before it reads the
        // file; only Save to Files has copied it by now.
        isBeingRead = !saveToFiles
        return success ? 'shared' : 'cancelled'
    } catch (error) {
        // Save to Files rejects on cancel even with failOnCancel off.
        if (
            (error as Nullable<{ code?: unknown }>)?.code ===
            SHARE_CANCELLED_CODE
        ) {
            return 'cancelled'
        }
        throw error
    } finally {
        if (isBeingRead) keepStagedFile(staged)
        else unstageFile(staged)
    }
}
