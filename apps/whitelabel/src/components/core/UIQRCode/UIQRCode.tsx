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
import { View } from 'react-native'
import QRCode from 'react-native-qrcode-svg'
import { useStyles } from './styles'

export type UIQRCodeProps = {
    value: string
    size: number
    accessibilityLabel?: string
}

export const UIQRCode = ({
    value,
    size,
    accessibilityLabel,
}: UIQRCodeProps) => {
    const { theme } = useTheme()
    const styles = useStyles()

    return (
        <View
            style={styles.frame}
            accessible
            accessibilityRole='image'
            aria-label={accessibilityLabel}
        >
            <QRCode
                value={value}
                size={size}
                color={theme.qr.foreground}
                backgroundColor={theme.qr.background}
            />
        </View>
    )
}
