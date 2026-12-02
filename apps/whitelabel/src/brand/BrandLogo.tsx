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
import Logo from '@brand/assets/logo.svg'

export type BrandLogoProps = { size: 'sm' | 'lg' }

export const BrandLogo = ({ size }: BrandLogoProps) => {
    const { theme } = useTheme()
    const dimension = theme.sizes.logo[size]

    return (
        <Logo
            width={dimension}
            height={dimension}
            testID='brand-logo'
        />
    )
}
