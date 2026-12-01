package ca.qmaps.mobile

import org.json.JSONObject

data class GuestWaitlistDraft(val name: String = "", val partySize: String = "2") {
    fun validationError(): String? = when {
        name.serverTrim().length !in 1..80 -> "Saisissez un nom pour l’accueil (1 à 80 caractères)."
        partySize.toIntOrNull()?.let { it in 1..30 } != true -> "Saisissez entre 1 et 30 personnes."
        else -> null
    }

    fun payload() = JSONObject().put("name", name).put("party_size", partySize.toInt())
}

sealed interface GuestWaitlistOutcome {
    data class Pending(val id: String) : GuestWaitlistOutcome
    data class Rejected(val message: String) : GuestWaitlistOutcome
    data class SessionRejected(val message: String) : GuestWaitlistOutcome
    data object Unconfirmed : GuestWaitlistOutcome
    data object ViewerChanged : GuestWaitlistOutcome
}

fun classifyGuestWaitlistReply(
    reply: MerchantWriteReply,
    readStrings: (String, Set<String>) -> Map<String, String>? = ::readMerchantPlaceStrings
): GuestWaitlistOutcome {
    if (!isMerchantJson(reply.contentType)) return GuestWaitlistOutcome.Unconfirmed
    if (reply.status == 201) {
        val fields = readStrings(reply.body, setOf("id", "status")) ?: return GuestWaitlistOutcome.Unconfirmed
        val id = fields["id"]?.takeIf(::isCanonicalMerchantId) ?: return GuestWaitlistOutcome.Unconfirmed
        return if (fields["status"] == "pending") GuestWaitlistOutcome.Pending(id) else GuestWaitlistOutcome.Unconfirmed
    }
    // A request timeout or an unexpected authorization response does not prove the write was rejected.
    if (reply.status !in 400..499 || reply.status == 408) return GuestWaitlistOutcome.Unconfirmed
    val message = readStrings(reply.body, setOf("error"))?.get("error")
    if (reply.status == 401) {
        return if (message != null && isMerchantSessionRejection(reply.status, message))
            GuestWaitlistOutcome.SessionRejected(message) else GuestWaitlistOutcome.Unconfirmed
    }
    if (reply.status == 409 && message == "Conflit") return GuestWaitlistOutcome.Rejected(
        "Une demande est peut-être déjà en attente. Vérifiez auprès du commerce avant de réessayer."
    )
    return message?.takeIf { it.isNotBlank() && it.length <= 400 }
        ?.let(GuestWaitlistOutcome::Rejected) ?: GuestWaitlistOutcome.Unconfirmed
}

fun submitGuestWaitlist(
    placeId: String,
    draft: GuestWaitlistDraft,
    viewer: PublicPlaceViewer,
    currentViewer: () -> PublicPlaceViewer,
    send: (String, String, GuestWaitlistDraft) -> GuestWaitlistOutcome
): GuestWaitlistOutcome = submitMerchantWrite(
    viewer, currentViewer, GuestWaitlistOutcome.Unconfirmed, GuestWaitlistOutcome.ViewerChanged
) { bearer ->
    when {
        !isCanonicalMerchantId(placeId) -> GuestWaitlistOutcome.Rejected("Fiche introuvable.")
        else -> draft.validationError()?.let(GuestWaitlistOutcome::Rejected)
            ?: send("places/$placeId/waitlist", bearer, draft)
    }
}

fun clearExpiredGuestWaitlistSession(
    viewer: PublicPlaceViewer,
    outcome: GuestWaitlistOutcome,
    currentViewer: () -> PublicPlaceViewer,
    clearIfCurrent: (PublicPlaceViewer) -> PublicPlaceViewer?
): PublicPlaceViewer? = if (outcome is GuestWaitlistOutcome.SessionRejected) {
    clearExpiredMerchantSession(viewer, currentViewer, clearIfCurrent)
} else null

/** Retains a pending or uncertain request per fiche for the exact signed-in viewer. */
class GuestWaitlist {
    data class State(val draft: GuestWaitlistDraft = GuestWaitlistDraft(), val outcome: GuestWaitlistOutcome? = null)
    class Attempt(val placeId: String, val viewer: PublicPlaceViewer, val draft: GuestWaitlistDraft)

    private var viewer: PublicPlaceViewer? = null
    private val states = mutableMapOf<String, State>()
    private val attempts = mutableMapOf<String, Attempt>()

    fun attach(currentViewer: PublicPlaceViewer) {
        if (viewer == currentViewer) return
        viewer = currentViewer
        states.clear()
        attempts.clear()
    }

    fun state(placeId: String) = states[placeId] ?: State()
    fun sending(placeId: String) = placeId in attempts
    fun locked(placeId: String): Boolean = when (state(placeId).outcome) {
        is GuestWaitlistOutcome.Pending, GuestWaitlistOutcome.Unconfirmed -> true
        else -> sending(placeId)
    }

    fun edit(currentViewer: PublicPlaceViewer, placeId: String, draft: GuestWaitlistDraft) {
        if (viewer == currentViewer && !locked(placeId)) states[placeId] = State(draft)
    }

    fun begin(currentViewer: PublicPlaceViewer, placeId: String): Attempt? {
        if (viewer != currentViewer || currentViewer.token == null || !isCanonicalMerchantId(placeId) || locked(placeId)) return null
        val draft = state(placeId).draft
        if (draft.validationError() != null) return null
        states[placeId] = State(draft)
        return Attempt(placeId, currentViewer, draft).also { attempts[placeId] = it }
    }

    fun finish(currentViewer: PublicPlaceViewer, attempt: Attempt, outcome: GuestWaitlistOutcome): Boolean {
        if (attempts[attempt.placeId] !== attempt) return false
        attempts.remove(attempt.placeId)
        if (viewer != currentViewer || attempt.viewer != currentViewer || outcome == GuestWaitlistOutcome.ViewerChanged) return false
        states[attempt.placeId] = State(attempt.draft, outcome)
        return true
    }
}
