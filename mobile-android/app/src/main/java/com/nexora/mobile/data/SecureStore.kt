package com.nexora.mobile.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.nexora.mobile.BuildConfig

/**
 * Secure storage for user tokens and the paired-client credential. Backed by
 * EncryptedSharedPreferences, whose master key lives in the Android Keystore.
 * Nothing here is written to plain SharedPreferences or logs.
 */
class SecureStore(context: Context) {

    private val prefs: SharedPreferences = run {
        val masterKey = MasterKey.Builder(context.applicationContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context.applicationContext,
            FILE_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    // ---- API base URL (user-configurable; not secret) ----------------------

    var baseUrl: String
        get() = prefs.getString(KEY_BASE_URL, null)?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_BASE_URL
        set(value) = prefs.edit().putString(KEY_BASE_URL, value.trim().trimEnd('/')).apply()

    // ---- User session ------------------------------------------------------

    var accessToken: String?
        get() = prefs.getString(KEY_ACCESS, null)
        set(value) = prefs.edit().putString(KEY_ACCESS, value).apply()

    var refreshToken: String?
        get() = prefs.getString(KEY_REFRESH, null)
        set(value) = prefs.edit().putString(KEY_REFRESH, value).apply()

    var userEmail: String?
        get() = prefs.getString(KEY_USER_EMAIL, null)
        set(value) = prefs.edit().putString(KEY_USER_EMAIL, value).apply()

    val isLoggedIn: Boolean get() = refreshToken != null

    fun saveSession(session: AuthSession) {
        prefs.edit()
            .putString(KEY_ACCESS, session.accessToken)
            .putString(KEY_REFRESH, session.refreshToken)
            .putString(KEY_USER_EMAIL, session.user.email)
            .putString(KEY_USER_NAME, session.user.displayName)
            .apply()
    }

    var userDisplayName: String?
        get() = prefs.getString(KEY_USER_NAME, null)
        set(value) = prefs.edit().putString(KEY_USER_NAME, value).apply()

    fun clearUserSession() {
        prefs.edit()
            .remove(KEY_ACCESS)
            .remove(KEY_REFRESH)
            .remove(KEY_USER_EMAIL)
            .remove(KEY_USER_NAME)
            .apply()
    }

    // ---- Paired client (device credential) ---------------------------------

    /** This phone's client id, or null if not paired. */
    var clientId: String?
        get() = prefs.getString(KEY_CLIENT_ID, null)
        private set(value) = prefs.edit().putString(KEY_CLIENT_ID, value).apply()

    /** Full "<clientId>:<secret>" credential for `Authorization: Client ...`. */
    var clientCredential: String?
        get() = prefs.getString(KEY_CLIENT_CRED, null)
        private set(value) = prefs.edit().putString(KEY_CLIENT_CRED, value).apply()

    val isPaired: Boolean get() = clientId != null && clientCredential != null

    /** Name this phone was registered under during pairing. */
    val clientName: String? get() = prefs.getString(KEY_CLIENT_NAME, null)

    fun savePairing(response: CompletePairingResponse) {
        prefs.edit()
            .putString(KEY_CLIENT_ID, response.clientId)
            .putString(KEY_CLIENT_CRED, response.credential)
            .putString(KEY_CLIENT_NAME, response.name)
            .apply()
    }

    fun clearPairing() {
        prefs.edit().remove(KEY_CLIENT_ID).remove(KEY_CLIENT_CRED).remove(KEY_CLIENT_NAME).apply()
    }

    // ---- Notification mirroring selections (local only; no backend endpoint yet) --

    var mirroredPackages: Set<String>
        get() = prefs.getStringSet(KEY_MIRROR_PACKAGES, emptySet()) ?: emptySet()
        set(value) = prefs.edit().putStringSet(KEY_MIRROR_PACKAGES, value.toSet()).apply()

    private companion object {
        const val FILE_NAME = "nexora_secure_prefs"
        const val KEY_BASE_URL = "base_url"
        const val KEY_ACCESS = "access_token"
        const val KEY_REFRESH = "refresh_token"
        const val KEY_USER_EMAIL = "user_email"
        const val KEY_USER_NAME = "user_name"
        const val KEY_CLIENT_ID = "client_id"
        const val KEY_CLIENT_CRED = "client_credential"
        const val KEY_CLIENT_NAME = "client_name"
        const val KEY_MIRROR_PACKAGES = "mirror_packages"
    }
}
