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

import { useTheme } from '@rneui/themed'
import { UISkeleton, UIView } from '@components/core'
import { useStyles } from './styles'

export const HoldingRowSkeleton = () => {
    const styles = useStyles()
    const { theme } = useTheme()

    return (
        <UIView
            style={styles.row}
            testID='holding-row-skeleton'
        >
            <UISkeleton
                width={theme.controlHeight.md}
                height={theme.controlHeight.md}
            />
            <UIView style={styles.text}>
                <UISkeleton
                    width='50%'
                    height={theme.spacing.lg}
                />
                <UISkeleton
                    width='30%'
                    height={theme.spacing.md}
                />
            </UIView>
        </UIView>
    )
}
