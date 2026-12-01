package ca.qmaps.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import org.json.JSONTokener
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class SessionVault(context: Context) {
    private companion object {
        val lock = Any()
        var generation = 0L
    }
    private val values = context.getSharedPreferences("qmaps", Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val keystore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keystore.getKey("qmaps-session", null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder("qmaps-session", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun readLocked(): String? = runCatching {
        val packed = values.getString("session", null)?.split(".") ?: return@runCatching null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(packed[0], Base64.NO_WRAP)))
        String(cipher.doFinal(Base64.decode(packed[1], Base64.NO_WRAP)), Charsets.UTF_8)
    }.getOrNull()
    fun read(): String? = synchronized(lock) { readLocked() }
    fun viewer(): PublicPlaceViewer = synchronized(lock) { PublicPlaceViewer(readLocked(), generation) }

    fun observeSessionChanges(changed: () -> Unit): () -> Unit {
        val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == "session" || key == null) changed()
        }
        values.registerOnSharedPreferenceChangeListener(listener)
        return { values.unregisterOnSharedPreferenceChangeListener(listener) }
    }

    fun save(token: String?) = synchronized(lock) {
        if (token == null) { clearLocked(); return@synchronized }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val packed = listOf(c.iv, c.doFinal(token.toByteArray())).joinToString(".") { Base64.encodeToString(it, Base64.NO_WRAP) }
        values.edit().putString("session", packed).apply()
        generation++
        Unit
    }

    fun clearIfCurrent(expected: String): Boolean = synchronized(lock) {
        if (readLocked() != expected) return@synchronized false
        clearLocked()
        true
    }

    fun clearIfCurrent(expected: PublicPlaceViewer): PublicPlaceViewer? = synchronized(lock) {
        if (expected.token == null || generation != expected.generation || readLocked() != expected.token) {
            return@synchronized null
        }
        clearLocked()
        PublicPlaceViewer(null, generation)
    }

    private fun clearLocked() {
        values.edit().remove("session").apply()
        generation++
    }
}
class ApiFailure(val status: Int, message: String, val json: Boolean = false) : Exception(message)

fun decodeApiFailure(status: Int, contentType: String?, body: String): ApiFailure {
    val jsonMime = contentType?.substringBefore(';')?.trim()?.equals("application/json", ignoreCase = true) == true
    val message = runCatching {
        val document = JSONTokener(body)
        val error = (document.nextValue() as? JSONObject)?.opt("error") as? String
        error?.takeIf { document.nextClean() == '\u0000' }
    }.getOrNull()
    return ApiFailure(status, message ?: "Service indisponible", jsonMime && message != null)
}

class QmapsApi(private val vault: SessionVault) {
    fun request(path: String, method: String = "GET", payload: JSONObject? = null): Any =
        requestForViewer(path, vault.read(), method, payload)

    fun publicPlace(id: String, viewer: PublicPlaceViewer): PublicPlaceRead<JSONObject> =
        loadPublicPlace(id, viewer, vault::clearIfCurrent) { path, authorization ->
            requestForViewer(path, authorization) as JSONObject
        }

    fun blockedPublishers(request: BlockedPublisherScreen.Request): BlockedPublisherResult =
        runBlockedPublisherRequest(request, vault::viewer, vault::clearIfCurrent) { path, method, bearer ->
            withResponse(path, bearer, method, null) { conn ->
                val code = conn.responseCode
                when {
                    code == 200 && method == "GET" && isMerchantJson(conn.contentType) ->
                        BlockedPublisherResult.Records(readBlockedPublishers(InputStreamReader(conn.inputStream, Charsets.UTF_8.newDecoder())))
                    code == 204 && method == "DELETE" -> BlockedPublisherResult.Deleted
                    code == 401 && isMerchantJson(conn.contentType) -> {
                        val body = conn.errorStream?.let { input ->
                            InputStreamReader(input, Charsets.UTF_8.newDecoder()).use { reader ->
                                val buffer = CharArray(4096)
                                var length = 0
                                while (length < buffer.size) {
                                    val n = reader.read(buffer, length, buffer.size - length)
                                    if (n < 0) break
                                    length += n
                                }
                                if (length < buffer.size) String(buffer, 0, length) else ""
                            }
                        }.orEmpty()
                        val message = readMerchantPlaceStrings(body, setOf("error"))?.get("error")
                        throw ApiFailure(code, message.orEmpty(), json = message != null)
                    }
                    else -> BlockedPublisherResult.Unavailable
                }
            }
        }

    fun createMerchantPlace(draft: MerchantPlaceDraft, viewer: PublicPlaceViewer): MerchantPlaceOutcome =
        submitMerchantPlace(viewer, vault::viewer) { bearer ->
            classifyMerchantPlaceReply(draft, strictPostReply("places", bearer, draft.payload()))
        }

    fun publishMerchantNews(placeId: String, draft: MerchantNewsDraft, viewer: PublicPlaceViewer): MerchantNewsOutcome =
        submitMerchantNews(viewer, vault::viewer) { bearer ->
            check(isCanonicalMerchantId(placeId))
            classifyMerchantNewsReply(draft, strictPostReply("places/$placeId/posts", bearer, draft.payload()))
        }

    fun merchantNewsFeed(placeId: String, viewer: PublicPlaceViewer): List<MerchantNewsPost> {
        check(isCanonicalMerchantId(placeId) && viewer.token != null && vault.viewer() == viewer)
        return withResponse("places/$placeId/posts", viewer.token, "GET", null) { conn ->
            check(conn.responseCode == 200 && isMerchantJson(conn.contentType))
            readMerchantNewsFeed(InputStreamReader(conn.inputStream, Charsets.UTF_8.newDecoder()))
        }
    }

    fun joinGuestWaitlist(placeId: String, draft: GuestWaitlistDraft, viewer: PublicPlaceViewer): GuestWaitlistOutcome =
        submitGuestWaitlist(placeId, draft, viewer, vault::viewer) { path, bearer, placedDraft ->
            classifyGuestWaitlistReply(strictPostReply(path, bearer, placedDraft.payload()))
        }

    fun submitReport(key: ListingReportKey, details: String, viewer: PublicPlaceViewer): ListingReportOutcome =
        submitListingReport(key, details, viewer, vault::viewer) { path, bearer, subject, reason ->
            val payload = JSONObject().put("subject", subject).put("details", reason)
            classifyListingReportReply(strictPostReply(path, bearer, payload, verifyNoContent = true))
        }

    private fun strictPostReply(
        path: String, bearer: String, payload: JSONObject, verifyNoContent: Boolean = false
    ): MerchantWriteReply =
        withResponse(path, bearer, "POST", payload, streamBody = true) { conn ->
            val status = conn.responseCode
            if (status == 204 && verifyNoContent) {
                check(conn.getHeaderField("Transfer-Encoding") == null)
                check(conn.getHeaderField("Content-Length")?.trim()?.let { it == "0" } != false)
                check(conn.inputStream.use { it.read() == -1 })
            }
            val response = when (status) {
                201 -> conn.inputStream
                in 400..499 -> conn.errorStream
                else -> null
            }
            val body = response?.let { input ->
                InputStreamReader(input, Charsets.UTF_8.newDecoder()).use { reader ->
                    val chars = CharArray(8193)
                    var length = 0
                    while (length < chars.size) {
                        val next = reader.read(chars, length, chars.size - length)
                        if (next < 0) break
                        length += next
                    }
                    check(length < chars.size)
                    String(chars, 0, length)
                }
            }.orEmpty()
            MerchantWriteReply(status, conn.contentType, body)
        }

    fun requestForViewer(path: String, viewer: String?, method: String = "GET", payload: JSONObject? = null): Any =
        withResponse(path, viewer, method, payload) { conn ->
            val status = conn.responseCode
            if (status !in 200..299) {
                val error = conn.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                throw decodeApiFailure(status, conn.contentType, error)
            }
            if (status == 204) Unit
            else JSONTokener(conn.inputStream.bufferedReader().use { it.readText() }).nextValue()
        }

    private fun <T> withResponse(
        path: String, viewer: String?, method: String, payload: JSONObject?, streamBody: Boolean = false,
        read: (HttpURLConnection) -> T
    ): T {
        val conn = URL("https://qmaps.ca/api/v1/$path").openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 12000
            conn.readTimeout = 16000
            viewer?.let { conn.setRequestProperty("Authorization","Bearer $it") }
            if (payload != null) {
                val bytes = payload.toString().toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setRequestProperty("Content-Type","application/json")
                // Do not give the connection a buffered body it can automatically replay.
                if (streamBody) conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            return read(conn)
        } finally { conn.disconnect() }
    }
}
