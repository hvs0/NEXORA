package com.nexora.mobile.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.io.InputStream
import java.util.concurrent.TimeUnit

/** An HTTP failure with the server's status code and a readable message. */
class ApiException(val code: Int, message: String) : Exception(message)

/** Which credential a request carries. */
enum class Auth { NONE, USER, CLIENT }

/**
 * Thin OkHttp wrapper. USER requests carry the JWT and are retried once after a refresh on 401.
 * CLIENT requests carry `Authorization: Client <clientId>:<secret>`.
 */
class ApiClient(private val store: SecureStore) {

    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val refreshMutex = Mutex()

    /** Runs a request and maps a successful response with [handle]. Non-2xx responses throw [ApiException]. */
    suspend fun <T> execute(
        method: String,
        path: String,
        auth: Auth,
        body: RequestBody? = null,
        headers: Map<String, String> = emptyMap(),
        handle: (Response) -> T,
    ): T = withContext(Dispatchers.IO) {
        val first = send(method, path, auth, body, headers)
        val response = if (first.code == 401 && auth == Auth.USER) {
            first.close()
            if (!refreshSession()) throw ApiException(401, "Your session expired. Sign in again.")
            send(method, path, auth, body, headers)
        } else {
            first
        }
        response.use { r ->
            if (r.isSuccessful) handle(r) else throw ApiException(r.code, readError(r))
        }
    }

    suspend inline fun <reified Res> getJson(path: String, auth: Auth): Res =
        execute("GET", path, auth) { r -> NexoraJson.decodeFromString(serializer<Res>(), r.body?.string().orEmpty()) }

    suspend inline fun <reified Req, reified Res> postJson(path: String, auth: Auth, body: Req): Res =
        execute("POST", path, auth, jsonBody(serializer<Req>(), body)) { r ->
            NexoraJson.decodeFromString(serializer<Res>(), r.body?.string().orEmpty())
        }

    /** POST with no request body (e.g. /transfers/{id}/connect). */
    suspend inline fun <reified Res> postEmptyJson(path: String, auth: Auth): Res =
        execute("POST", path, auth) { r -> NexoraJson.decodeFromString(serializer<Res>(), r.body?.string().orEmpty()) }

    /** Sends a raw octet-stream body and returns the response text. */
    suspend fun putBinary(path: String, auth: Auth, bytes: ByteArray): String =
        execute("PUT", path, auth, bytes.toRequestBody(OCTET_STREAM)) { r -> r.body?.string().orEmpty() }

    /**
     * Streams a GET response to [consume]. Passes the byte position the stream starts at:
     * [resumeFrom] when the server honoured the Range header (206), otherwise 0.
     */
    suspend fun streamGet(
        path: String,
        auth: Auth,
        resumeFrom: Long,
        consume: (input: InputStream, startAt: Long) -> Unit,
    ) {
        val headers = if (resumeFrom > 0) mapOf("Range" to "bytes=$resumeFrom-") else emptyMap()
        execute("GET", path, auth, headers = headers) { r ->
            val startAt = if (r.code == 206) resumeFrom else 0L
            r.body?.byteStream()?.use { consume(it, startAt) } ?: throw ApiException(r.code, "Empty download body")
        }
    }

    /** Exchanges the stored refresh token for a new session. Clears the session if the refresh is rejected. */
    suspend fun refreshSession(): Boolean = refreshMutex.withLock {
        val current = store.refreshToken ?: return@withLock false
        try {
            val session: AuthSession = execute(
                "POST", "/auth/refresh", Auth.NONE,
                jsonBody(serializer<RefreshTokenBody>(), RefreshTokenBody(current)),
            ) { r -> NexoraJson.decodeFromString(serializer<AuthSession>(), r.body?.string().orEmpty()) }
            store.saveSession(session)
            true
        } catch (e: ApiException) {
            if (e.code in 400..499) store.clearUserSession()
            false
        } catch (e: java.io.IOException) {
            false
        }
    }

    private fun send(
        method: String,
        path: String,
        auth: Auth,
        body: RequestBody?,
        headers: Map<String, String>,
    ): Response {
        val url = (store.baseUrl + path).toHttpUrlOrNull()
            ?: throw ApiException(0, "Server address in settings is invalid")
        val builder = Request.Builder().url(url)
        when (auth) {
            Auth.USER -> {
                val token = store.accessToken ?: throw ApiException(401, "Not signed in")
                builder.header("Authorization", "Bearer $token")
            }
            Auth.CLIENT -> {
                val credential = store.clientCredential
                    ?: throw ApiException(403, "This phone is not paired yet. Scan the QR code on your laptop.")
                builder.header("Authorization", "Client $credential")
            }
            Auth.NONE -> Unit
        }
        headers.forEach { (name, value) -> builder.header(name, value) }
        val effectiveBody = body ?: if (method == "POST" || method == "PUT") EMPTY_BODY else null
        builder.method(method, effectiveBody)
        return http.newCall(builder.build()).execute()
    }

    private fun readError(response: Response): String {
        val text = response.body?.string().orEmpty()
        val message = try {
            val element = NexoraJson.decodeFromString(ApiErrorBody.serializer(), text).message
            when (element) {
                is JsonPrimitive -> element.content
                is JsonArray -> element.joinToString("; ") { (it as? JsonPrimitive)?.content.orEmpty() }
                else -> null
            }
        } catch (e: Exception) {
            null
        }
        return message?.takeIf { it.isNotBlank() } ?: "Request failed (HTTP ${response.code})"
    }

    companion object {
        private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
        private val OCTET_STREAM = "application/octet-stream".toMediaType()
        private val EMPTY_BODY: RequestBody = ByteArray(0).toRequestBody(null)

        fun <T> jsonBody(serializer: KSerializer<T>, value: T): RequestBody =
            NexoraJson.encodeToString(serializer, value).toRequestBody(JSON_TYPE)
    }
}
