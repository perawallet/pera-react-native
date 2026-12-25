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

import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.PagerState
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.HorizontalPagerScaffold
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.SwipeToDismissBox
import androidx.wear.compose.material3.SwitchButton
import androidx.wear.compose.material3.Text
import com.algorand.perarn.perawidgets.format.UpdatedTime
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

private enum class Page { PORTFOLIO, REQUESTS, RECEIVE, FAVORITES }

@Composable
fun WatchApp(model: WatchViewModel, canAnswer: Boolean) {
    val state by model.state.collectAsState()
    // Ids, not the items: each screen follows the phone's latest copy.
    var requestId by rememberSaveable { mutableStateOf<String?>(null) }
    // Up here, so closing a request returns to the page it was opened from.
    val pager = rememberPagerState { Page.entries.size }
    var qrKey by rememberSaveable { mutableStateOf<String?>(null) }

    AppScaffold {
        val shown = state
        if (shown == null) {
            Message(stringResource(R.string.open_pera_on_phone))
            return@AppScaffold
        }
        val receive = shown.receive.firstOrNull { it.qrKey == qrKey }
        val openRequest = requestId
        SwipeToDismissBox(
            onDismissed = {
                openRequest?.let(model.sender::dismissFailure)
                requestId = null
                qrKey = null
            },
            userSwipeEnabled = openRequest != null || receive != null,
        ) { isBackground ->
            when {
                isBackground || (openRequest == null && receive == null) -> Pages(
                    state = shown,
                    model = model,
                    pager = pager,
                    onRequest = { requestId = it },
                    onReceive = { qrKey = it },
                )
                openRequest != null -> RequestScreen(
                    requestId = openRequest,
                    state = shown,
                    sender = model.sender,
                    canAnswer = canAnswer,
                    canAnswerNow = model::canAnswer,
                    onClose = { requestId = null },
                )
                receive != null -> QrScreen(receive)
            }
        }
    }
}

@Composable
private fun Pages(
    state: WatchState,
    model: WatchViewModel,
    pager: PagerState,
    onRequest: (String) -> Unit,
    onReceive: (String) -> Unit,
) {
    HorizontalPagerScaffold(pagerState = pager) {
        HorizontalPager(state = pager) { index ->
            when (Page.entries[index]) {
                Page.PORTFOLIO -> PortfolioPage(state)
                Page.REQUESTS -> RequestsPage(state, onRequest)
                Page.RECEIVE -> ReceivePage(state, onReceive)
                Page.FAVORITES -> FavoritesPage(state, model)
            }
        }
    }
}

@Composable
private fun PortfolioPage(state: WatchState) {
    val portfolio = state.portfolio
    ListPage(state, "portfolio", emptyKey = "openPhone".takeIf { portfolio == null }) {
        if (portfolio == null) return@ListPage
        item { Figures(portfolio.total, portfolio.change, portfolio.totalAlgo) }
        items(portfolio.accounts) { account ->
            val (icon, tone) = accountIcon(account.glyph)
            ListRow(title = account.name, detail = account.value ?: "—") {
                Image(
                    painterResource(icon),
                    contentDescription = null,
                    modifier = Modifier.size(28.dp).background(tone, CircleShape).padding(6.dp),
                )
            }
        }
        if (state.updatedAt > 0) item { UpdatedLabel(state) }
    }
}

@Composable
private fun Figures(value: String?, change: WatchState.Change?, totalAlgo: String?) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value ?: "—", style = MaterialTheme.typography.titleLarge, maxLines = 1)
        if (change != null) {
            Text(
                "${if (change.isPositive) "▲" else "▼"} ${change.percent}",
                color = if (change.isPositive) PeraColor.positive else PeraColor.negative,
                style = MaterialTheme.typography.labelMedium,
                // Read out as the signed amount: the arrow alone says nothing to a screen reader.
                modifier = Modifier.semantics { contentDescription = "${change.formatted} ${change.percent}" },
            )
        }
        if (totalAlgo != null) Caption(totalAlgo)
    }
}

@Composable
private fun UpdatedLabel(state: WatchState) {
    val context = LocalContext.current
    val time = UpdatedTime.text(
        date = Instant.ofEpochMilli(state.updatedAt.toLong()),
        now = Instant.now(),
        locale = localeOf(state),
        zone = ZoneId.systemDefault(),
        is24Hour = DateFormat.is24HourFormat(context),
        patterns = UpdatedTime.androidPatterns,
    )
    Caption("${state.text("updated")} $time".trim())
}

@Composable
private fun RequestsPage(state: WatchState, onRequest: (String) -> Unit) {
    // Not hidden in privacy mode: the phone then sends titles and times only.
    val emptyKey = if (state.isRequestsIncomplete) "openPhone" else "allCaughtUp"
    ListPage(state, "requests", emptyKey = emptyKey.takeIf { state.requests.isEmpty() }, isPrivate = false) {
        items(state.requests, key = { it.id }) { request ->
            val age = DateUtils.getRelativeTimeSpanString(
                request.createdAt.toLong().coerceAtMost(System.currentTimeMillis()),
                System.currentTimeMillis(),
                DateUtils.MINUTE_IN_MILLIS,
            )
            ListRow(
                title = request.title,
                detail = listOfNotNull(request.dappName ?: request.accountName, request.amount, age).joinToString(" · "),
                onClick = { onRequest(request.id) },
            )
        }
    }
}

@Composable
private fun ReceivePage(state: WatchState, onReceive: (String) -> Unit) {
    ListPage(state, "receive", emptyKey = "openPhone".takeIf { state.receive.isEmpty() }) {
        items(state.receive) { item ->
            ListRow(title = item.name, detail = item.shortAddress, onClick = { onReceive(item.qrKey) })
        }
    }
}

@Composable
private fun FavoritesPage(state: WatchState, model: WatchViewModel) {
    val sending by model.sendingAlerts.collectAsState()
    val haptics = LocalHapticFeedback.current
    val favorites = state.favorites.orEmpty()
    val emptyKey = if (state.favorites == null) "openPhone" else "favoritesEmpty"
    ListPage(state, "favorites", emptyKey = emptyKey.takeIf { favorites.isEmpty() }) {
        items(favorites, key = { it.assetId }) { favorite ->
            if (!favorite.canToggleAlert) {
                ListRow(title = favorite.unitName, detail = favorite.price ?: "—")
                return@items
            }
            val alertLabel = state.text("priceAlert")
            // While it is sent the switch shows the value asked for; the next state settles it.
            val isSending = favorite.assetId in sending
            SwitchButton(
                checked = favorite.isPriceAlertEnabled != isSending,
                onCheckedChange = { isEnabled ->
                    model.setPriceAlert(favorite.assetId, isEnabled) {
                        haptics.performHapticFeedback(HapticFeedbackType.Reject)
                    }
                },
                enabled = !isSending,
                label = { Text(favorite.unitName, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                secondaryLabel = { Text(favorite.price ?: "—", maxLines = 1) },
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = "${favorite.unitName} $alertLabel" },
            )
        }
    }
}

/** A titled list, or one line of text when it is empty or privacy mode hides it. */
@Composable
private fun ListPage(
    state: WatchState,
    titleKey: String,
    emptyKey: String?,
    isPrivate: Boolean = true,
    content: ScalingLazyListScope.() -> Unit,
) {
    val messageKey = if (isPrivate && state.isPrivacyMode) "privacy" else emptyKey
    if (messageKey != null) {
        Message(state.text(messageKey), title = state.text(titleKey))
        return
    }
    val listState = rememberScalingLazyListState()
    ScreenScaffold(scrollState = listState) { padding ->
        ScalingLazyColumn(
            state = listState,
            contentPadding = padding,
            modifier = Modifier.fillMaxSize(),
        ) {
            item {
                ListHeader {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(state.text(titleKey))
                        NetworkBadge(state.network)
                    }
                }
            }
            content()
        }
    }
}

/** Any network that isn't live, as in the app's yellow bar. */
@Composable
fun NetworkBadge(network: WatchState.Network?) {
    if (network == null || network.isMainnet) return
    Text(
        network.label,
        color = PeraColor.onAccent,
        style = MaterialTheme.typography.labelSmall,
        modifier = Modifier.background(PeraColor.testnetBg, CircleShape).padding(horizontal = 8.dp),
    )
}

@Composable
private fun ListRow(
    title: String,
    detail: String,
    onClick: (() -> Unit)? = null,
    icon: (@Composable () -> Unit)? = null,
) {
    val content: @Composable () -> Unit = {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            icon?.invoke()
            Column {
                Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                Text(
                    detail,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    color = PeraColor.textGray,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
    if (onClick == null) {
        Box(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(PeraColor.layer)
                .padding(horizontal = 14.dp, vertical = 8.dp),
        ) { content() }
    } else {
        Button(onClick = onClick, colors = ButtonDefaults.filledTonalButtonColors(), modifier = Modifier.fillMaxWidth()) {
            content()
        }
    }
}

@Composable
fun Caption(text: String, maxLines: Int = Int.MAX_VALUE) = Text(
    text,
    maxLines = maxLines,
    overflow = TextOverflow.Ellipsis,
    color = PeraColor.textGray,
    style = MaterialTheme.typography.bodySmall,
    textAlign = TextAlign.Center,
)

@Composable
fun DimmedCover() = Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
    Logo()
}

@Composable
private fun Logo() = Image(
    painterResource(R.drawable.pera_logo),
    contentDescription = null,
    modifier = Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)),
)

@Composable
private fun Message(text: String, title: String? = null) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        modifier = Modifier.fillMaxSize().padding(horizontal = 24.dp),
    ) {
        Logo()
        if (title != null) Caption(title)
        Text(text, textAlign = TextAlign.Center)
    }
}

@Composable
private fun QrScreen(item: WatchState.ReceiveItem) {
    val matrix = item.qr
    val modules = remember(matrix) { matrix?.darkModules() }
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
        modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
    ) {
        Text(item.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
        if (matrix != null && modules != null) {
            // On white with its quiet zone, which scanners need: never straight on the black screen.
            Canvas(
                Modifier.fillMaxWidth(0.68f).aspectRatio(1f).clip(RoundedCornerShape(8.dp)).background(Color.White)
                    .semantics { contentDescription = item.name },
            ) {
                val quietZone = 4
                // Whole pixels, so no seams show between neighbouring modules.
                val module = (size.minDimension / (matrix.size + 2 * quietZone)).toInt().coerceAtLeast(1)
                val start = ((size.minDimension - module * matrix.size) / 2).toInt()
                modules.forEachIndexed { index, isDark ->
                    if (isDark) {
                        drawRect(
                            Color.Black,
                            topLeft = Offset(
                                (start + index % matrix.size * module).toFloat(),
                                (start + index / matrix.size * module).toFloat(),
                            ),
                            size = Size(module.toFloat(), module.toFloat()),
                        )
                    }
                }
            }
        }
        Caption(item.shortAddress)
    }
}

private fun localeOf(state: WatchState): Locale = state.locale?.let(Locale::forLanguageTag) ?: Locale.getDefault()
