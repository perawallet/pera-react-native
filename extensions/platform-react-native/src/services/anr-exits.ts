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

import { requireOptionalNativeModule } from 'expo'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import type {
    CrashReportingService,
    KeyValueStorageService,
} from '@perawallet/wallet-extension-platform'

const LAST_REPORTED_KEY = 'anr-exits-last-reported'

type AnrExit = {
    /** Epoch milliseconds. */
    timestamp: number
    description: Nullable<string>
}

interface NativePeraAnrExits {
    anrExitsSinceUpdate(): Promise<AnrExit[]>
}

// Android's text names components and can carry a broadcast's data, so only
// these labels leave the device.
const anrTypeOf = (description: Nullable<string>): string => {
    const text = description ?? ''
    if (/input dispatching timed out/i.test(text)) {
        return /focused window/i.test(text)
            ? 'no-focused-window'
            : 'input-dispatching'
    }
    if (/broadcast of/i.test(text)) return 'broadcast'
    if (/executing service|startForeground/i.test(text)) return 'service'
    if (/failed to complete startup/i.test(text)) return 'startup'
    if (/no response to on(start|stop)job/i.test(text)) return 'job'
    return 'other'
}

/**
 * Reports the type of each ANR that ended an earlier run of this app version,
 * once. Crashlytics' own ANR reports don't say which type they are.
 */
export const reportAnrExits = async (
    crashReporting: Pick<CrashReportingService, 'recordNonFatalError'>,
    keyValueStorage: Pick<KeyValueStorageService, 'getItem' | 'setItem'>,
): Promise<void> => {
    try {
        const native =
            requireOptionalNativeModule<NativePeraAnrExits>('PeraAnrExits')
        if (!native) return

        const lastReported = Number(
            keyValueStorage.getItem(LAST_REPORTED_KEY) ?? 0,
        )
        const exits = (await native.anrExitsSinceUpdate()).filter(
            ({ timestamp }) => timestamp > lastReported,
        )
        if (exits.length === 0) return

        for (const { description } of exits) {
            const label = `ANR exit: ${anrTypeOf(description)}`
            crashReporting.recordNonFatalError(new Error(label), label)
        }
        keyValueStorage.setItem(
            LAST_REPORTED_KEY,
            String(Math.max(...exits.map(({ timestamp }) => timestamp))),
        )
    } catch (error) {
        logger.warn('Reading earlier ANR exits failed', { error })
    }
}
