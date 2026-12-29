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

import { useWindowDimensions } from 'react-native'
import { useTheme } from '@rneui/themed'
import QRCode from 'react-native-qrcode-svg'
import { WEB_EXPANDED_CARD_MAX_WIDTH } from '@constants/ui'

export type SyncQrCodeProps = {
    value: string
    testID?: string
}

export const SyncQrCode = ({ value, testID }: SyncQrCodeProps) => {
    const { theme } = useTheme()
    const { width } = useWindowDimensions()

    // The expanded tab is far wider than the card the code sits in.
    const size =
        // lanekeep-ignore-next-line pera/no-numeric-sizes reason: card width minus a 5xl margin on each side
        Math.min(width, WEB_EXPANDED_CARD_MAX_WIDTH) - theme.spacing['5xl'] * 2

    return (
        <QRCode
            testID={testID}
            value={value}
            size={size}
            color={theme.colors.qrCodeFg}
            backgroundColor={theme.colors.qrCodeBg}
            quietZone={theme.spacing.sm}
        />
    )
}
