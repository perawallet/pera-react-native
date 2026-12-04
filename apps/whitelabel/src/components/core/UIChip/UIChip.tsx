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

import { TouchableOpacity } from 'react-native'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UIChipProps = {
    label: string
    isSelected: boolean
    onPress: () => void
    testID?: string
}

export const UIChip = ({ label, isSelected, onPress, testID }: UIChipProps) => {
    const styles = useStyles({ isSelected })

    return (
        <TouchableOpacity
            style={styles.chip}
            onPress={onPress}
            accessibilityRole='button'
            accessibilityLabel={label}
            accessibilityState={{ selected: isSelected }}
            testID={testID}
        >
            <UIText
                variant='bodyStrong'
                color={isSelected ? 'onPrimary' : 'textPrimary'}
            >
                {label}
            </UIText>
        </TouchableOpacity>
    )
}
