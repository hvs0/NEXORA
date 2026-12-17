package com.nexora.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.nexora.mobile.ui.AppRoot
import com.nexora.mobile.ui.theme.NexoraTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val container = (application as NexoraApplication).container
        setContent {
            NexoraTheme {
                AppRoot(container)
            }
        }
    }
}
