package ca.qmaps.mobile

enum class ListingReportSubject(val value: String) { BUSINESS("business"), USER("user") }

data class ListingReportKey(val placeId: String, val subject: ListingReportSubject)

sealed interface ListingReportOutcome {
    data object Confirmed : ListingReportOutcome
    data class Rejected(val message: String) : ListingReportOutcome
    data class SessionRejected(val message: String) : ListingReportOutcome
    data object Unconfirmed : ListingReportOutcome
    data object ViewerChanged : ListingReportOutcome
}

fun classifyListingReportReply(
    reply: MerchantWriteReply,
    readStrings: (String, Set<String>) -> Map<String, String>? = ::readMerchantPlaceStrings
): ListingReportOutcome {
    if (reply.status == 204 && reply.body.isEmpty()) return ListingReportOutcome.Confirmed
    if (!isMerchantJson(reply.contentType) || reply.status !in 400..499 || reply.status == 408)
        return ListingReportOutcome.Unconfirmed
    val message = readStrings(reply.body, setOf("error"))?.get("error")
    if (reply.status == 401) {
        return if (message != null && isMerchantSessionRejection(reply.status, message))
            ListingReportOutcome.SessionRejected(message) else ListingReportOutcome.Unconfirmed
    }
    return message?.takeIf { it.isNotBlank() && it.length <= 400 }
        ?.let(ListingReportOutcome::Rejected) ?: ListingReportOutcome.Unconfirmed
}

fun submitListingReport(
    key: ListingReportKey,
    details: String,
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    send: (path: String, bearer: String, subject: String, trimmed: String) -> ListingReportOutcome
): ListingReportOutcome = submitMerchantWrite(
    viewer, currentViewer, ListingReportOutcome.Unconfirmed, ListingReportOutcome.ViewerChanged
) { bearer ->
    val reason = details.serverTrim()
    when {
        !isCanonicalMerchantId(key.placeId) -> ListingReportOutcome.Rejected("Fiche introuvable.")
        reason.length !in 3..1000 -> ListingReportOutcome.Rejected("Décrivez le problème (3 à 1 000 caractères).")
        else -> send("places/${key.placeId}/report", bearer, key.subject.value, reason)
    }
}

fun clearExpiredListingReportSession(
    viewer: PublicPlaceViewer,
    outcome: ListingReportOutcome,
    currentViewer: () -> PublicPlaceViewer,
    clearIfCurrent: (PublicPlaceViewer) -> PublicPlaceViewer?
): PublicPlaceViewer? = if (outcome is ListingReportOutcome.SessionRejected) {
    clearExpiredMerchantSession(viewer, currentViewer, clearIfCurrent)
} else null

/** There is no customer read-back to resolve an ambiguous report. Never reuse a locked key in this session. */
class ListingReports {
    data class State(val details: String = "", val outcome: ListingReportOutcome? = null, val attempt: Attempt? = null) {
        val locked get() = attempt != null || outcome == ListingReportOutcome.Unconfirmed || outcome == ListingReportOutcome.Confirmed
    }

    class Attempt(val key: ListingReportKey, val viewer: PublicPlaceViewer, val details: String)

    private var viewer: PublicPlaceViewer? = null
    private val states = mutableMapOf<ListingReportKey, State>()

    fun attach(currentViewer: PublicPlaceViewer) {
        if (viewer == currentViewer) return
        viewer = currentViewer
        states.clear()
    }

    fun state(key: ListingReportKey) = states[key] ?: State()

    fun reopenConfirmed(currentViewer: PublicPlaceViewer, key: ListingReportKey): Boolean {
        if (viewer != currentViewer || state(key).outcome != ListingReportOutcome.Confirmed) return false
        states.remove(key)
        return true
    }

    fun begin(currentViewer: PublicPlaceViewer, key: ListingReportKey, details: String): Attempt? {
        if (viewer != currentViewer || currentViewer.token == null || !isCanonicalMerchantId(key.placeId) ||
            state(key).locked || details.serverTrim().length !in 3..1000) return null
        return Attempt(key, currentViewer, details).also { states[key] = State(details, attempt = it) }
    }

    fun finish(currentViewer: PublicPlaceViewer, attempt: Attempt, outcome: ListingReportOutcome): Boolean {
        if (state(attempt.key).attempt !== attempt) return false
        if (viewer != currentViewer || attempt.viewer != currentViewer || outcome == ListingReportOutcome.ViewerChanged) {
            states.remove(attempt.key)
            return false
        }
        val details = if (outcome == ListingReportOutcome.Confirmed) "" else attempt.details
        states[attempt.key] = State(details, outcome)
        return true
    }
}
