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

// The lists refetch often, so each distinct problem is reported once per
// session rather than on every fetch.
const reportedIssues = new Set<string>()

/**
 * Drops only the rows that fail validation, so one bad banner can't hide the
 * rest. Mirrors `parseTransactionHistoryResponse`.
 */
export const parseValidRows = <T extends z.ZodType>(
    rows: unknown[],
    rowSchema: T,
    list: string,
): z.infer<T>[] =>
    rows.flatMap(row => {
        const parsed = rowSchema.safeParse(row)
        if (parsed.success) return [parsed.data]
        const issues = parsed.error.issues.map(
            issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
        )
        const signature = [list, ...issues].join('\n')
        if (!reportedIssues.has(signature)) {
            reportedIssues.add(signature)
            logger.error('Dropping unparseable banner', { list, issues })
        }
        return []
    })
