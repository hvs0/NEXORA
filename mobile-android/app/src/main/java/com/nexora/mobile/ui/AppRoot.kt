package com.nexora.mobile.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import com.nexora.mobile.AppContainer
import com.nexora.mobile.ui.screens.AuthScreen
import com.nexora.mobile.ui.screens.HistoryScreen
import com.nexora.mobile.ui.screens.NearbyScreen
import com.nexora.mobile.ui.screens.PairScreen
import com.nexora.mobile.ui.screens.ReceiveScreen
import com.nexora.mobile.ui.screens.SettingsScreen
import com.nexora.mobile.ui.screens.ShareScreen

/** Signed-out users see sign-in; signed-in users get the main tabs. */
@Composable
fun AppRoot(container: AppContainer) {
    var signedIn by rememberSaveable { mutableStateOf(container.store.isLoggedIn) }
    if (signedIn) {
        MainShell(container, onSignedOut = { signedIn = false })
    } else {
        AuthScreen(container, onSignedIn = { signedIn = true })
    }
}

private enum class Tab(val label: String, val icon: ImageVector) {
    SHARE("Share", Icons.Filled.Share),
    RECEIVE("Receive", Icons.Filled.Home),
    HISTORY("History", Icons.AutoMirrored.Filled.List),
    PAIR("Pair", Icons.Filled.Lock),
    NEARBY("Nearby", Icons.Filled.Search),
    SETTINGS("Settings", Icons.Filled.Settings),
}

@Composable
private fun MainShell(container: AppContainer, onSignedOut: () -> Unit) {
    var tab by rememberSaveable { mutableStateOf(Tab.SHARE) }
    Scaffold(
        bottomBar = {
            NavigationBar {
                Tab.entries.forEach { item ->
                    NavigationBarItem(
                        selected = tab == item,
                        onClick = { tab = item },
                        icon = { Icon(item.icon, contentDescription = item.label) },
                        label = { Text(item.label) },
                    )
                }
            }
        },
    ) { padding ->
        Box(modifier = Modifier.padding(padding)) {
            when (tab) {
                Tab.SHARE -> ShareScreen(container)
                Tab.RECEIVE -> ReceiveScreen(container)
                Tab.HISTORY -> HistoryScreen(container)
                Tab.PAIR -> PairScreen(container)
                Tab.NEARBY -> NearbyScreen(container)
                Tab.SETTINGS -> SettingsScreen(container, onSignedOut = onSignedOut)
            }
        }
    }
}
