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

import {
    formatDisplayDate,
    formatISODate,
} from '@perawallet/wallet-core-shared'
import { UIIcon, UIListRow } from '@components/core'
import { useT } from '../../../../i18n'
import type { ActivityRowModel } from '../../hooks/useActivity'
import { signedActivityAmountOf } from '../../utils/formatActivityAmount'
import { relativeDayKeyOf } from '../../utils/relativeDay'

export type ActivityRowProps = {
    row: ActivityRowModel
    onPress: (row: ActivityRowModel) => void
}

export const ActivityRow = ({ row, onPress }: ActivityRowProps) => {
    const t = useT()
    const day = formatISODate(row.timestamp)
    const dayKey = relativeDayKeyOf(day)
    const date = dayKey ? t(dayKey) : formatDisplayDate(day)
    const status =
        row.status === 'confirmed' ? null : t(`activity.status.${row.status}`)

    return (
        <UIListRow
            leading={
                <UIIcon
                    name={
                        row.direction === 'in'
                            ? 'arrow-down-left'
                            : 'arrow-up-right'
                    }
                    color='textSecondary'
                />
            }
            title={t(row.title.key, row.title.params ?? {})}
            subtitle={status ? `${date} · ${status}` : date}
            value={signedActivityAmountOf(row)}
            onPress={() => onPress(row)}
            testID={`activity-${row.key}`}
        />
    )
}
