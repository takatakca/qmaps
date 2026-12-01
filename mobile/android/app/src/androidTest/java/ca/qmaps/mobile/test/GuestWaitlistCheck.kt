package ca.qmaps.mobile.test

import ca.qmaps.mobile.GuestWaitlist
import ca.qmaps.mobile.GuestWaitlistDraft
import ca.qmaps.mobile.GuestWaitlistOutcome
import ca.qmaps.mobile.MerchantWriteReply
import ca.qmaps.mobile.PublicPlaceViewer
import ca.qmaps.mobile.classifyGuestWaitlistReply
import ca.qmaps.mobile.clearExpiredGuestWaitlistSession
import ca.qmaps.mobile.submitGuestWaitlist

private const val PLACE = "50e23367-37f1-4898-9fa7-08bf1ca85466"
private const val OTHER_PLACE = "b72edc34-6c83-47c2-8404-6e3519f499f3"
private const val REQUEST = "b2238e1e-59bb-42e7-a3f4-4a791ee8acc1"
private val submitted = GuestWaitlistDraft("\uFEFF Érable \t", "3")
private val pending = GuestWaitlistOutcome.Pending(REQUEST)

fun verifyGuestWaitlistModel() {
    val fields = mapOf("id" to REQUEST, "status" to "pending")
    fun classify(status: Int, data: Map<String, String>? = fields, mime: String? = "application/json; charset=utf-8") =
        classifyGuestWaitlistReply(MerchantWriteReply(status, mime, "fixture")) { _, _ -> data }

    check(classify(201) == pending)
    for (status in listOf(200, 202, 204, 301, 307, 500, 502, 504)) {
        check(classify(status) == GuestWaitlistOutcome.Unconfirmed) { "Status $status is not a pending waitlist receipt" }
    }
    for (mime in listOf(null, "text/html", "application/jsonx"))
        check(classify(201, mime = mime) == GuestWaitlistOutcome.Unconfirmed)
    for (bad in listOf(null, emptyMap(), fields - "id", fields - "status", fields + ("id" to "bad-uuid"),
        fields + ("id" to REQUEST.uppercase()), fields + ("status" to "accepted"), fields + ("status" to "Pending")))
        check(classify(201, bad) == GuestWaitlistOutcome.Unconfirmed)

    val rejected = GuestWaitlistOutcome.Rejected("Nombre de personnes invalide")
    check(classify(400, mapOf("error" to rejected.message)) == rejected)
    check(classify(400, null) == GuestWaitlistOutcome.Unconfirmed)
    check(classify(408, mapOf("error" to "Délai dépassé")) == GuestWaitlistOutcome.Unconfirmed)
    val conflict = classify(409, mapOf("error" to "Conflit")) as GuestWaitlistOutcome.Rejected
    check(conflict.message.contains("peut-être") && conflict.message.contains("commerce"))
    val expired = classify(401, mapOf("error" to "Session expirée"))
    val invalid = classify(401, mapOf("error" to "Session invalide"))
    check(expired == GuestWaitlistOutcome.SessionRejected("Session expirée"))
    check(invalid == GuestWaitlistOutcome.SessionRejected("Session invalide"))
    val badExpiry = listOf(
        classify(401, mapOf("error" to "Session expirée"), "text/html"), classify(401, null),
        classify(401, mapOf("error" to "Session expirée ")),
        classify(401, mapOf("error" to "Connexion requise"))
    )
    check(badExpiry.all { it == GuestWaitlistOutcome.Unconfirmed })

    val viewer = PublicPlaceViewer("fixture-a", 1)
    val switched = PublicPlaceViewer("fixture-b", 2)
    val aba = PublicPlaceViewer("fixture-a", 2)
    val guest = PublicPlaceViewer(null, 2)
    fun expiryCase(outcome: GuestWaitlistOutcome, expected: PublicPlaceViewer? = null,
                   duringPost: PublicPlaceViewer? = null, beforeClear: PublicPlaceViewer? = null) {
        var current = viewer
        var posts = 0
        var clears = 0
        val received = submitGuestWaitlist(PLACE, submitted, viewer, { current }) { path, token, draft ->
            check(path == "places/$PLACE/waitlist" && token == viewer.token && draft == submitted)
            posts++
            duringPost?.let { current = it }
            outcome
        }
        beforeClear?.let { current = it }
        val cleared = clearExpiredGuestWaitlistSession(viewer, received, { current }) { captured ->
            clears++
            if (captured == current) guest.also { current = it } else null
        }
        check(posts == 1 && clears == (if (received is GuestWaitlistOutcome.SessionRejected) 1 else 0))
        check(cleared == expected && current == (expected ?: beforeClear ?: duringPost ?: viewer))
    }
    expiryCase(expired, expected = guest)
    expiryCase(invalid, expected = guest)
    for (outcome in badExpiry) expiryCase(outcome)
    expiryCase(classify(403, mapOf("error" to "Session invalide")))
    expiryCase(expired, duringPost = switched)
    expiryCase(expired, duringPost = aba)
    expiryCase(invalid, beforeClear = switched)
    expiryCase(invalid, beforeClear = aba)

    var sends = 0
    val lost = submitGuestWaitlist(PLACE, submitted, viewer, { viewer }) { _, _, _ -> sends++; error("Réponse perdue") }
    check(lost == GuestWaitlistOutcome.Unconfirmed && sends == 1)
    for (place in listOf("not-a-uuid", "../places/$PLACE", PLACE.uppercase()))
        check(submitGuestWaitlist(place, submitted, viewer, { viewer }) { _, _, _ -> sends++; pending } is GuestWaitlistOutcome.Rejected)
    for (draft in listOf(GuestWaitlistDraft(), submitted.copy(name = "a".repeat(81)), submitted.copy(partySize = "0"),
        submitted.copy(partySize = "31"), submitted.copy(partySize = "2.5")))
        check(submitGuestWaitlist(PLACE, draft, viewer, { viewer }) { _, _, _ -> sends++; pending } is GuestWaitlistOutcome.Rejected)
    check(submitGuestWaitlist(PLACE, submitted, guest, { guest }) { _, _, _ -> sends++; pending } == GuestWaitlistOutcome.ViewerChanged)
    check(submitGuestWaitlist(PLACE, submitted, viewer, { aba }) { _, _, _ -> sends++; pending } == GuestWaitlistOutcome.ViewerChanged)
    check(sends == 1)

    val flow = GuestWaitlist()
    flow.attach(viewer)
    check(flow.begin(viewer, PLACE) == null)
    flow.edit(viewer, PLACE, submitted)
    val first = checkNotNull(flow.begin(viewer, PLACE))
    check(flow.begin(viewer, PLACE) == null && flow.sending(PLACE))
    flow.edit(viewer, PLACE, submitted.copy(name = "Autre nom pendant l’envoi"))
    check(flow.finish(viewer, first, lost))
    flow.attach(viewer) // redrawn or reopened in the same session
    check(flow.locked(PLACE) && flow.state(PLACE).draft == submitted && flow.state(PLACE).outcome == lost)
    flow.edit(viewer, PLACE, submitted.copy(partySize = "6"))
    check(flow.begin(viewer, PLACE) == null && flow.state(PLACE).draft == submitted)

    flow.edit(viewer, OTHER_PLACE, submitted)
    val second = checkNotNull(flow.begin(viewer, OTHER_PLACE))
    check(flow.finish(viewer, second, rejected) && flow.state(OTHER_PLACE).draft == submitted)
    val corrected = submitted.copy(partySize = "4")
    flow.edit(viewer, OTHER_PLACE, corrected)
    val third = checkNotNull(flow.begin(viewer, OTHER_PLACE))
    check(third.draft == corrected && flow.finish(viewer, third, pending))
    check(flow.locked(OTHER_PLACE) && flow.state(OTHER_PLACE).outcome == pending && flow.begin(viewer, OTHER_PLACE) == null)

    val isolation = GuestWaitlist()
    isolation.attach(viewer)
    isolation.edit(viewer, PLACE, submitted)
    val superseded = checkNotNull(isolation.begin(viewer, PLACE))
    isolation.attach(aba)
    isolation.edit(aba, PLACE, corrected)
    val current = checkNotNull(isolation.begin(aba, PLACE))
    check(!isolation.finish(aba, superseded, pending) && isolation.sending(PLACE))
    check(isolation.finish(aba, current, rejected) && isolation.state(PLACE).draft == corrected)
    flow.attach(switched)
    check(flow.state(PLACE) == GuestWaitlist.State() && flow.state(OTHER_PLACE) == GuestWaitlist.State())
}

fun verifyGuestWaitlist() {
    verifyGuestWaitlistModel()
    val exact = """ {"id":"$REQUEST","status":"pending"} """
    fun parse(raw: String, status: Int = 201, mime: String = "application/json") =
        classifyGuestWaitlistReply(MerchantWriteReply(status, mime, raw))
    check(parse(exact, mime = "application/json; charset=UTF-8") == pending)
    check(parse("""{"status":"pending","id":"$REQUEST"}""") == pending)
    for (invalid in listOf("", "{}", "[]", "[$exact]", "$exact {}", "<html></html>",
        exact.replace("\"id\"", "id"), exact.replace('"', '\''), exact.replace("\"$REQUEST\"", "123"),
        exact.replace("\"pending\"", "null"), exact.replace("\"pending\"", "\"pending\",\"status\":\"pending\""))) {
        check(parse(invalid) == GuestWaitlistOutcome.Unconfirmed)
    }
    check(parse("""{"error":"Session expirée"}""", 401) == GuestWaitlistOutcome.SessionRejected("Session expirée"))
    check(parse("""{"error":"Session expirée"}""", 401, "text/html") == GuestWaitlistOutcome.Unconfirmed)
    check(parse("""{'error':'Session expirée'}""", 401) == GuestWaitlistOutcome.Unconfirmed)
    val payload = submitted.payload()
    check(payload.get("name") == submitted.name && payload.get("party_size") == 3)
}
