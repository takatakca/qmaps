package ca.qmaps.mobile

import android.util.JsonReader
import android.util.JsonToken
import java.io.Reader

data class BlockedPublisher(val id: String, val label: String)

sealed interface BlockedPublisherResult {
    data class Records(val rows: List<BlockedPublisher>) : BlockedPublisherResult
    data object Deleted : BlockedPublisherResult
    data object Unavailable : BlockedPublisherResult
    data object ViewerChanged : BlockedPublisherResult
}

/** The mounted private list belongs to one token *and* generation, including its action buttons. */
class BlockedPublisherScreen(private val viewer: PublicPlaceViewer) {
    class Request(val viewer: PublicPlaceViewer, val deleteId: String? = null)
    private var active: Request? = null
    private var rows: List<BlockedPublisher>? = null

    fun belongsTo(current: PublicPlaceViewer) = viewer.token != null && viewer == current
    fun rowsFor(current: PublicPlaceViewer) = rows.takeIf { belongsTo(current) }

    fun beginRead(current: PublicPlaceViewer): Request? = begin(current, null)

    fun beginDelete(current: PublicPlaceViewer, id: String): Request? {
        if (!isCanonicalMerchantId(id) || rowsFor(current)?.any { it.id == id } != true) return null
        return begin(current, id)
    }

    private fun begin(current: PublicPlaceViewer, id: String?): Request? {
        if (!belongsTo(current) || active != null) return null
        rows = null
        return Request(viewer, id).also { active = it }
    }

    fun finish(current: PublicPlaceViewer, request: Request, result: BlockedPublisherResult): Boolean {
        if (!belongsTo(current) || request !== active) return false
        active = null
        if (request.deleteId == null && result is BlockedPublisherResult.Records) rows = result.rows
        return true
    }

    fun forget() {
        active = null
        rows = null
    }
}

fun runBlockedPublisherRequest(
    request: BlockedPublisherScreen.Request,
    currentViewer: () -> PublicPlaceViewer,
    clearIfCurrent: (PublicPlaceViewer) -> PublicPlaceViewer?,
    send: (String, String, String) -> BlockedPublisherResult
): BlockedPublisherResult {
    val viewer = request.viewer
    val bearer = viewer.token ?: return BlockedPublisherResult.ViewerChanged
    if (currentViewer() != viewer) return BlockedPublisherResult.ViewerChanged
    val id = request.deleteId
    if (id != null && !isCanonicalMerchantId(id)) return BlockedPublisherResult.Unavailable
    val path = if (id == null) "me/blocked-publishers" else "me/blocked-publishers/$id"
    val response = runCatching { send(path, if (id == null) "GET" else "DELETE", bearer) }
    if (currentViewer() != viewer) return BlockedPublisherResult.ViewerChanged
    val failure = response.exceptionOrNull() as? ApiFailure
    if (failure?.json == true && isMerchantSessionRejection(failure.status, failure.message)) {
        clearIfCurrent(viewer)
        return BlockedPublisherResult.ViewerChanged
    }
    return response.getOrElse { BlockedPublisherResult.Unavailable }
}

fun readBlockedPublishers(input: Reader): List<BlockedPublisher> = JsonReader(input).use { reader ->
    reader.isLenient = false
    reader.beginArray()
    val rows = mutableListOf<BlockedPublisher>()
    val seen = mutableSetOf<String>()
    while (reader.hasNext()) {
        val fields = readMerchantStrings(reader, setOf("id", "label"))
        val id = requireNotNull(fields["id"])
        require(isCanonicalMerchantId(id) && seen.add(id))
        rows.add(BlockedPublisher(id, requireNotNull(fields["label"])))
    }
    reader.endArray()
    require(reader.peek() == JsonToken.END_DOCUMENT)
    rows
}
