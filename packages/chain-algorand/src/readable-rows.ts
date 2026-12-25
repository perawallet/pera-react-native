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

import { logger } from '@perawallet/wallet-core-shared'
import type { z } from 'zod'

/**
 * The rows of a backend list this client can read. Checked one by one, so a row
 * of a shape it predates is dropped and logged instead of losing the whole list.
 */
export const readableRowsOf = <TSchema extends z.ZodType>(
    rows: unknown[],
    schema: TSchema,
    list: string,
): z.output<TSchema>[] => {
    const parsed = rows.map(row => schema.safeParse(row))
    const unreadable = parsed.flatMap(row => (row.success ? [] : [row.error]))
    if (unreadable.length > 0) {
        logger.warn('Unreadable backend rows dropped', {
            list,
            dropped: unreadable.length,
            of: rows.length,
            firstIssues: unreadable[0]?.issues.slice(0, 3),
        })
    }
    return parsed.flatMap(row => (row.success ? [row.data] : []))
}
