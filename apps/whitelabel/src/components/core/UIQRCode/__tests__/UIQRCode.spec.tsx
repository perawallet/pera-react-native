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

import { ThemeProvider } from '@rneui/themed'
import { render, screen } from '@test-utils/render'
import { brand } from '../../../../brand'
import { buildTheme } from '../../../../theme/buildTheme'
import { QR_COLORS } from '../../../../theme/qr'
import { UIQRCode } from '../UIQRCode'

describe('UIQRCode', () => {
    it('encodes the given value', () => {
        render(
            <UIQRCode
                value='algorand://ADDRESS'
                size={200}
            />,
        )

        expect(screen.getByTestId('QRCode').getAttribute('data-value')).toBe(
            'algorand://ADDRESS',
        )
    })

    it('draws the fixed dark-on-light pair under a dark theme', () => {
        render(
            <ThemeProvider theme={buildTheme(brand, 'dark')}>
                <UIQRCode
                    value='x'
                    size={200}
                    accessibilityLabel='Address QR'
                />
            </ThemeProvider>,
        )

        const qr = screen.getByTestId('QRCode')
        expect(qr.getAttribute('data-color')).toBe(QR_COLORS.foreground)
        expect(qr.getAttribute('data-background')).toBe(QR_COLORS.background)
        expect(screen.getByLabelText('Address QR')).toBeTruthy()
    })
})
