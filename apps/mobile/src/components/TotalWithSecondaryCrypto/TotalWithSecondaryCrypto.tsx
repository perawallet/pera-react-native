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

import type { Decimal } from 'decimal.js'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import { PWText, PWTouchableOpacity, PWView } from '@components/core'
import { CurrencyAmount } from '@components/CurrencyAmount'
import { PreferredAmount } from '@components/PreferredAmount'
import { useSecondaryCrypto } from '@hooks/useSecondaryCrypto'
import type { TypographyVariant } from '@theme/typography'
import { useStyles } from './styles'

export type TotalWithSecondaryCryptoProps = {
    /** The current total in USD (display units). */
    usdValue: Nullable<Decimal>
    /** The current total in the preferred fiat. */
    preferredValue: Nullable<Decimal>
    /** A scrubbed chart point's preferred value; `undefined` when no point is selected. */
    selectedValue?: Maybe<Decimal>
    variant: TypographyVariant
    isLoading?: boolean
    testID?: string
}

export const TotalWithSecondaryCrypto = ({
    usdValue,
    preferredValue,
    selectedValue,
    variant,
    isLoading,
    testID,
}: TotalWithSecondaryCryptoProps) => {
    const styles = useStyles()
    const { selected, isShownFirst, toggleShownFirst, usdToSelected } =
        useSecondaryCrypto()

    const isScrubbing = selectedValue !== undefined
    const shownPreferred = isScrubbing ? selectedValue : preferredValue
    // ponytail: a chart point only carries its preferred value, so it converts at today's USD/preferred ratio and today's crypto price; historic crypto prices would make it exact.
    const scrubbedUsd =
        selectedValue && usdValue && preferredValue && !preferredValue.isZero()
            ? selectedValue.mul(usdValue).div(preferredValue)
            : null
    const cryptoValue = usdToSelected(isScrubbing ? scrubbedUsd : usdValue)

    const fiat = (fiatVariant: TypographyVariant, isPrimary: boolean) => (
        <PreferredAmount
            testID={isPrimary ? testID : `${testID}_fiat_secondary`}
            variant={fiatVariant}
            style={isPrimary ? styles.primary : styles.secondary}
            value={shownPreferred}
            density='compact'
            isLoading={isLoading}
        />
    )

    if (!selected || cryptoValue === null) return fiat(variant, true)

    // CurrencyAmount draws its `prefix` after the glyph ("¦ ≈ 2.09"), so the marker leads in an outer Text.
    const crypto = (cryptoVariant: TypographyVariant, isPrimary: boolean) => (
        <PWText
            testID={isPrimary ? testID : `${testID}_crypto_secondary`}
            variant={cryptoVariant}
            style={isPrimary ? styles.primary : styles.secondary}
        >
            {'≈ '}
            <CurrencyAmount
                currency={selected.symbol}
                assetId={selected.assetId}
                chainId={selected.chainId}
                value={cryptoValue}
                variant={cryptoVariant}
                style={isPrimary ? styles.primary : styles.secondary}
                precision='compact'
                isInline
            />
        </PWText>
    )

    return (
        <PWView style={styles.container}>
            {isShownFirst ? crypto(variant, true) : fiat(variant, true)}
            <PWTouchableOpacity
                onPress={toggleShownFirst}
                style={styles.secondaryLine}
                testID={`${testID}_swap`}
            >
                {isShownFirst ? fiat('body', false) : crypto('body', false)}
            </PWTouchableOpacity>
        </PWView>
    )
}
