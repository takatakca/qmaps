package ca.qmaps.mobile

import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONObject
import java.io.Reader

data class MerchantNewsDraft(val title: String = "", val body: String = "") {
    fun complete() = title.serverTrim().isNotEmpty() && body.serverTrim().isNotEmpty()
    fun payload() = JSONObject().put("title", title).put("body", body)
}

data class MerchantNewsPost(val id: String, val title: String, val body: String)

sealed interface MerchantNewsOutcome {
    data class Confirmed(val id: String, val title: String) : MerchantNewsOutcome
    data class Rejected(val message: String) : MerchantNewsOutcome
    data class SessionRejected(val message: String) : MerchantNewsOutcome
    data object Unconfirmed : MerchantNewsOutcome
    data object ViewerChanged : MerchantNewsOutcome
}

fun classifyMerchantNewsReply(
    draft: MerchantNewsDraft,
    reply: MerchantWriteReply,
    readStrings: (String, Set<String>) -> Map<String, String>? = ::readMerchantPlaceStrings
): MerchantNewsOutcome {
    if (!isMerchantJson(reply.contentType)) return MerchantNewsOutcome.Unconfirmed
    if (reply.status in 400..499) {
        val message = readStrings(reply.body, setOf("error"))?.get("error")
        if (message != null && isMerchantSessionRejection(reply.status, message)) {
            return MerchantNewsOutcome.SessionRejected(message)
        }
        return message?.takeIf { it.isNotBlank() && it.length <= 400 }
            ?.let(MerchantNewsOutcome::Rejected) ?: MerchantNewsOutcome.Unconfirmed
    }
    if (reply.status != 201) return MerchantNewsOutcome.Unconfirmed
    val fields = readStrings(reply.body, setOf("id", "title")) ?: return MerchantNewsOutcome.Unconfirmed
    val id = fields["id"]?.takeIf(::isCanonicalMerchantId) ?: return MerchantNewsOutcome.Unconfirmed
    val title = fields["title"] ?: return MerchantNewsOutcome.Unconfirmed
    return if (title == draft.title.serverTrim()) MerchantNewsOutcome.Confirmed(id, title)
    else MerchantNewsOutcome.Unconfirmed
}

fun readMerchantNewsFeed(input: Reader): List<MerchantNewsPost> = JsonReader(input).use { reader ->
    reader.isLenient = false
    reader.beginArray()
    val seen = mutableSetOf<String>()
    val posts = mutableListOf<MerchantNewsPost>()
    while (reader.hasNext()) {
        val fields = readMerchantStrings(reader, setOf("id", "title", "body"))
        val id = requireNotNull(fields["id"])
        require(isCanonicalMerchantId(id) && seen.add(id))
        posts.add(MerchantNewsPost(id, requireNotNull(fields["title"]), requireNotNull(fields["body"])))
    }
    reader.endArray()
    require(reader.peek() == JsonToken.END_DOCUMENT)
    posts
}

fun submitMerchantNews(
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    send: (String) -> MerchantNewsOutcome
): MerchantNewsOutcome = submitMerchantWrite(
    viewer, currentViewer, MerchantNewsOutcome.Unconfirmed, MerchantNewsOutcome.ViewerChanged, send
)

fun clearExpiredMerchantNewsSession(
    viewer: PublicPlaceViewer,
    outcome: MerchantNewsOutcome,
    currentViewer: () -> PublicPlaceViewer,
    clearIfCurrent: (PublicPlaceViewer) -> PublicPlaceViewer?
): PublicPlaceViewer? {
    if (outcome !is MerchantNewsOutcome.SessionRejected) return null
    return clearExpiredMerchantSession(viewer, currentViewer, clearIfCurrent)
}

/** Drafts belong to one viewer and one fiche, even across tab/list redraws. */
class MerchantNewsPublication {
    class Attempt(val viewer: PublicPlaceViewer, val placeId: String, val draft: MerchantNewsDraft)
    class Read(val viewer: PublicPlaceViewer, val placeId: String, val outcome: MerchantNewsOutcome)
    data class State(
        val draft: MerchantNewsDraft = MerchantNewsDraft(),
        val outcome: MerchantNewsOutcome? = null,
        val posts: List<MerchantNewsPost>? = null,
        val readFailed: Boolean = false
    )

    private var viewer: PublicPlaceViewer? = null
    private var attempt: Attempt? = null
    private val states = mutableMapOf<String, State>()
    private val reads = mutableMapOf<String, Read>()

    fun attach(currentViewer: PublicPlaceViewer) {
        if (viewer == currentViewer) return
        viewer = currentViewer
        attempt = null
        states.clear()
        reads.clear()
    }

    fun state(placeId: String) = states[placeId] ?: State()
    fun sending(placeId: String) = attempt?.placeId == placeId
    fun reading(placeId: String) = placeId in reads

    fun canPublish(currentViewer: PublicPlaceViewer, placeId: String): Boolean {
        val state = state(placeId)
        return viewer == currentViewer && currentViewer.token != null && attempt == null &&
            isCanonicalMerchantId(placeId) && state.outcome != MerchantNewsOutcome.Unconfirmed && state.draft.complete()
    }

    fun edit(currentViewer: PublicPlaceViewer, placeId: String, draft: MerchantNewsDraft) {
        if (viewer == currentViewer && !sending(placeId)) states[placeId] = state(placeId).copy(draft = draft)
    }

    fun begin(currentViewer: PublicPlaceViewer, placeId: String): Attempt? {
        if (!canPublish(currentViewer, placeId)) return null
        val draft = state(placeId).draft
        states[placeId] = State(draft = draft)
        reads.remove(placeId)
        return Attempt(currentViewer, placeId, draft).also { attempt = it }
    }

    fun finish(currentViewer: PublicPlaceViewer, finished: Attempt, outcome: MerchantNewsOutcome): Boolean {
        if (attempt !== finished) return false
        if (viewer != currentViewer || outcome == MerchantNewsOutcome.ViewerChanged) {
            attach(currentViewer)
            attempt = null
            return false
        }
        attempt = null
        val draft = if (outcome is MerchantNewsOutcome.Confirmed) MerchantNewsDraft() else finished.draft
        states[finished.placeId] = State(draft, outcome)
        return true
    }

    fun beginRead(currentViewer: PublicPlaceViewer, placeId: String): Read? {
        val outcome = state(placeId).outcome
        if (viewer != currentViewer || currentViewer.token == null || reading(placeId) ||
            (outcome != MerchantNewsOutcome.Unconfirmed && outcome !is MerchantNewsOutcome.Confirmed)) return null
        return Read(currentViewer, placeId, outcome).also {
            reads[placeId] = it
            states[placeId] = state(placeId).copy(readFailed = false)
        }
    }

    fun finishRead(currentViewer: PublicPlaceViewer, finished: Read, posts: List<MerchantNewsPost>?): Boolean {
        val key = finished.placeId
        if (reads[key] !== finished) return false
        reads.remove(key)
        if (viewer != currentViewer || state(key).outcome != finished.outcome) return false
        val previous = state(key)
        val outcome = finished.outcome
        val found = outcome !is MerchantNewsOutcome.Confirmed ||
            posts?.any { it.id == outcome.id && it.title == outcome.title } == true
        states[key] = previous.copy(posts = posts ?: previous.posts, readFailed = posts == null || !found)
        return true
    }

    fun acknowledgeReview(currentViewer: PublicPlaceViewer, placeId: String) {
        val state = state(placeId)
        if (viewer == currentViewer && state.outcome == MerchantNewsOutcome.Unconfirmed &&
            state.posts != null && !state.readFailed && !reading(placeId)) {
            states[placeId] = State(draft = state.draft)
        }
    }
}
