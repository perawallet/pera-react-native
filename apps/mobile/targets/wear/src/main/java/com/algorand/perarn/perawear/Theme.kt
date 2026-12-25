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
package com.algorand.perarn.perawear

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Typography

// Same values as the Apple Watch app's (targets/watch/expo-target.config.js): the dark values of
// the app's theme tokens, whatever the phone's theme.
object PeraColor {
    val layer = Color(0xFF27272A)
    val textMain = Color(0xFFF1F1F2)
    val textGray = Color(0xFFA1A1AA)
    val positive = Color(0xFF2CB7BC)
    val negative = Color(0xFFFF6D5F)
    val testnetBg = Color(0xFFEDB21C)
    val onAccent = Color(0xFF18181B)
    val accent = Color(0xFFFFEE55)
    val holdTrack = Color(0xFF3A3A3E)
}

private val dmSans = FontFamily(
    Font(R.font.dm_sans_regular, FontWeight.Normal),
    Font(R.font.dm_sans_medium, FontWeight.Medium),
    Font(R.font.dm_sans_bold, FontWeight.Bold),
)

private val colors = ColorScheme(
    primary = PeraColor.accent,
    onPrimary = PeraColor.onAccent,
    primaryContainer = PeraColor.layer,
    onPrimaryContainer = PeraColor.textMain,
    surfaceContainerLow = PeraColor.layer,
    surfaceContainer = PeraColor.layer,
    onSurface = PeraColor.textMain,
    onSurfaceVariant = PeraColor.textGray,
    background = Color.Black,
    onBackground = PeraColor.textMain,
    error = PeraColor.negative,
)

// Every style names a device font, so `defaultFontFamily` alone changes nothing.
private val typography = Typography().run {
    fun TextStyle.pera() = copy(fontFamily = dmSans)
    copy(
        titleLarge = titleLarge.pera(),
        titleMedium = titleMedium.pera(),
        labelMedium = labelMedium.pera(),
        labelSmall = labelSmall.pera(),
        bodyLarge = bodyLarge.pera(),
        bodySmall = bodySmall.pera(),
    )
}

@Composable
fun PeraTheme(content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = colors, typography = typography, content = content)

// Mirrors GLYPH_TONE in the app's useAccountIcon.ts; an unlisted kind shows the neutral icon.
fun accountIcon(glyph: String?): Pair<Int, Color> = when (glyph) {
    "accounts/glyph/algo25-account" -> R.drawable.account_algo25 to Color(0xFF8BF4DB)
    "accounts/glyph/hdwallet-account" -> R.drawable.account_hdwallet to Color(0xFF8BF4DB)
    "accounts/glyph/ledger-account" -> R.drawable.account_ledger to Color(0xFF8755D5)
    "accounts/glyph/multisig-account" -> R.drawable.account_multisig to Color(0xFF9B1F69)
    "accounts/glyph/quantum-account" -> R.drawable.account_quantum to Color(0xFF8BF4DB)
    "accounts/glyph/watch-account" -> R.drawable.account_watch to Color(0xFFF5B2C6)
    else -> R.drawable.account_unknown to Color(0xFFF1F1F2)
}
