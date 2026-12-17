package com.nexora.mobile.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.nexora.mobile.AppContainer
import com.nexora.mobile.data.ApiException
import com.nexora.mobile.ui.components.ErrorLine
import kotlinx.coroutines.launch
import java.io.IOException

@Composable
fun AuthScreen(container: AppContainer, onSignedIn: () -> Unit) {
    val scope = rememberCoroutineScope()
    var registerMode by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf(container.store.userEmail.orEmpty()) }
    var password by remember { mutableStateOf("") }
    var displayName by remember { mutableStateOf("") }
    var server by remember { mutableStateOf(container.store.baseUrl) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text("NEXORA", style = MaterialTheme.typography.displaySmall, color = MaterialTheme.colorScheme.onBackground)
        Text(
            if (registerMode) "Create your account" else "Sign in to continue",
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer16()

        OutlinedTextField(
            value = email,
            onValueChange = { email = it },
            label = { Text("Email") },
            singleLine = true,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Email),
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer16()
        if (registerMode) {
            OutlinedTextField(
                value = displayName,
                onValueChange = { displayName = it },
                label = { Text("Display name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer16()
        }
        OutlinedTextField(
            value = password,
            onValueChange = { password = it },
            label = { Text("Password") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            supportingText = {
                if (registerMode) Text("At least 10 characters, with a letter and a digit")
            },
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer16()
        ErrorLine(error)

        Button(
            enabled = !busy && email.isNotBlank() && password.isNotBlank() && (!registerMode || displayName.isNotBlank()),
            onClick = {
                busy = true
                error = null
                scope.launch {
                    try {
                        if (registerMode) {
                            container.auth.register(email.trim(), password, displayName.trim())
                        } else {
                            container.auth.login(email.trim(), password)
                        }
                        onSignedIn()
                    } catch (e: ApiException) {
                        error = e.message
                    } catch (e: IOException) {
                        error = "Cannot reach the NEXORA server at ${container.store.baseUrl}. Check the address below."
                    } finally {
                        busy = false
                    }
                }
            },
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (busy) {
                CircularProgressIndicator(modifier = Modifier.height(18.dp), strokeWidth = 2.dp)
            } else {
                Text(if (registerMode) "Create account" else "Sign in")
            }
        }
        TextButton(onClick = { registerMode = !registerMode; error = null }, modifier = Modifier.fillMaxWidth()) {
            Text(if (registerMode) "Already have an account? Sign in" else "New here? Create an account")
        }

        Spacer16()
        Text("Server address", style = MaterialTheme.typography.labelLarge)
        OutlinedTextField(
            value = server,
            onValueChange = { server = it },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            supportingText = { Text("Emulator default: http://10.0.2.2:4000/api/v1") },
        )
        TextButton(
            onClick = {
                container.store.baseUrl = server
                error = null
            },
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Save server address") }
    }
}

@Composable
private fun Spacer16() {
    androidx.compose.foundation.layout.Spacer(Modifier.height(16.dp))
}
