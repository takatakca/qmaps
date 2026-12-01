package ca.qmaps.mobile

import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONObject
import java.io.StringReader

data class MerchantPlaceDraft(val name: String = "", val city: String = "", val address: String = "") {
    fun complete() = name.serverTrim().isNotEmpty() && city.serverTrim().isNotEmpty() && address.serverTrim().isNotEmpty()
    fun payload() = JSONObject().put("name", name).put("city", city).put("address", address)
}

// The API persists ECMAScript String.trim(), not platform-specific Unicode whitespace.
private fun String.serverTrim() = trim {
    it in '\u0009'..'\u000D' || it == ' ' || it == '\u00A0' || it == '\u1680' ||
        it in '\u2000'..'\u200A' || it == '\u2028' || it == '\u2029' || it == '\u202F' ||
        it == '\u205F' || it == '\u3000' || it == '\uFEFF'
}

data class MerchantPlaceReply(val status: Int, val contentType: String?, val body: String)

sealed interface MerchantPlaceOutcome {
    data class Confirmed(val id: String, val name: String, val city: String) : MerchantPlaceOutcome
    data class Rejected(val message: String) : MerchantPlaceOutcome
    data class SessionRejected(val message: String) : MerchantPlaceOutcome
    data object Unconfirmed : MerchantPlaceOutcome
    data object ViewerChanged : MerchantPlaceOutcome
}

private val canonicalPlaceId = Regex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")

fun readMerchantPlaceStrings(raw: String, expected: Set<String>): Map<String, String>? = runCatching {
    JsonReader(StringReader(raw)).use { reader ->
        reader.isLenient = false
        val fields = mutableMapOf<String, String>()
        val names = mutableSetOf<String>()
        reader.beginObject()
        while (reader.hasNext()) {
            val key = reader.nextName()
            require(names.add(key))
            if (key in expected) {
                require(reader.peek() == JsonToken.STRING)
                fields[key] = reader.nextString()
            } else {
                reader.skipValue()
            }
        }
        reader.endObject()
        require(reader.peek() == JsonToken.END_DOCUMENT)
        fields
    }
}.getOrNull()

fun classifyMerchantPlaceReply(
    draft: MerchantPlaceDraft,
    reply: MerchantPlaceReply,
    readStrings: (String, Set<String>) -> Map<String, String>? = ::readMerchantPlaceStrings
): MerchantPlaceOutcome {
    val json = reply.contentType?.substringBefore(';')?.trim()?.equals("application/json", ignoreCase = true) == true
    if (!json) return MerchantPlaceOutcome.Unconfirmed
    if (reply.status in 400..499) {
        val message = readStrings(reply.body, setOf("error"))?.get("error")
        if (reply.status == 401 && (message == "Session expirée" || message == "Session invalide")) {
            return MerchantPlaceOutcome.SessionRejected(message)
        }
        return message?.takeIf { it.isNotBlank() && it.length <= 400 }
            ?.let(MerchantPlaceOutcome::Rejected) ?: MerchantPlaceOutcome.Unconfirmed
    }
    if (reply.status != 201) return MerchantPlaceOutcome.Unconfirmed
    val value = readStrings(reply.body, setOf("id", "name", "city")) ?: return MerchantPlaceOutcome.Unconfirmed
    val id = value["id"]?.takeIf(canonicalPlaceId::matches) ?: return MerchantPlaceOutcome.Unconfirmed
    val name = value["name"] ?: return MerchantPlaceOutcome.Unconfirmed
    val city = value["city"] ?: return MerchantPlaceOutcome.Unconfirmed
    return if (name == draft.name.serverTrim() && city == draft.city.serverTrim()) {
        MerchantPlaceOutcome.Confirmed(id, name, city)
    } else MerchantPlaceOutcome.Unconfirmed
}

fun submitMerchantPlace(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    send: (String) -> MerchantPlaceOutcome
): MerchantPlaceOutcome {
    val bearer = viewer.token ?: return MerchantPlaceOutcome.ViewerChanged
    if (currentViewer() != viewer) return MerchantPlaceOutcome.ViewerChanged
    val outcome = runCatching { send(bearer) }.getOrElse { MerchantPlaceOutcome.Unconfirmed }
    return outcome.takeIf { currentViewer() == viewer } ?: MerchantPlaceOutcome.ViewerChanged
}

fun clearExpiredMerchantPlaceSession(
    viewer: PublicPlaceViewer,
    outcome: MerchantPlaceOutcome,
    currentViewer: () -> PublicPlaceViewer,
    clearIfCurrent: (PublicPlaceViewer) -> PublicPlaceViewer?
): PublicPlaceViewer? {
    if (viewer.token == null || outcome !is MerchantPlaceOutcome.SessionRejected) return null
    // The vault compares the captured token and generation together under its lock.
    return clearIfCurrent(viewer)?.takeIf { it.token == null && currentViewer() == it }
}

/** Holds one draft and write per session, independently of the currently mounted tab. */
class MerchantPlaceCreation {
    class Attempt(val viewer: PublicPlaceViewer, val draft: MerchantPlaceDraft)

    var viewer: PublicPlaceViewer? = null
        private set
    var draft = MerchantPlaceDraft()
        private set
    var outcome: MerchantPlaceOutcome? = null
        private set
    private var attempt: Attempt? = null
    private var listedReceipt: String? = null
    var checkedAfterUnconfirmed = false
        private set
    val sending get() = attempt != null
    val requiresRefresh get() = (outcome as? MerchantPlaceOutcome.Confirmed)?.let { it.id != listedReceipt } == true
    val canSubmit get() = viewer?.token != null && !sending &&
        outcome != MerchantPlaceOutcome.Unconfirmed && draft.complete()

    fun attach(currentViewer: PublicPlaceViewer) {
        if (viewer == currentViewer) return
        viewer = currentViewer
        draft = MerchantPlaceDraft()
        outcome = null
        attempt = null
        listedReceipt = null
        checkedAfterUnconfirmed = false
    }

    fun edit(currentViewer: PublicPlaceViewer, value: MerchantPlaceDraft) {
        if (viewer == currentViewer && !sending) draft = value
    }

    fun begin(currentViewer: PublicPlaceViewer): Attempt? {
        if (viewer != currentViewer || !canSubmit) return null
        outcome = null
        listedReceipt = null
        checkedAfterUnconfirmed = false
        return Attempt(currentViewer, draft).also { attempt = it }
    }

    fun finish(currentViewer: PublicPlaceViewer, finished: Attempt, result: MerchantPlaceOutcome): Boolean {
        if (attempt !== finished) return false
        if (viewer != currentViewer || result == MerchantPlaceOutcome.ViewerChanged) {
            attach(currentViewer)
            attempt = null
            return false
        }
        attempt = null
        outcome = result
        if (result is MerchantPlaceOutcome.Confirmed) draft = MerchantPlaceDraft()
        return true
    }

    fun acceptOwnedList(currentViewer: PublicPlaceViewer, requested: MerchantPlaceOutcome?, ids: List<String>): Boolean {
        if (viewer != currentViewer || outcome != requested) return false
        if (requested is MerchantPlaceOutcome.Confirmed) {
            if (requested.id !in ids) return false
            listedReceipt = requested.id
        }
        if (requested == MerchantPlaceOutcome.Unconfirmed) checkedAfterUnconfirmed = true
        return true
    }

    fun acknowledgeReview(currentViewer: PublicPlaceViewer) {
        if (viewer == currentViewer && outcome == MerchantPlaceOutcome.Unconfirmed && checkedAfterUnconfirmed) {
            outcome = null
            checkedAfterUnconfirmed = false
        }
    }
}
