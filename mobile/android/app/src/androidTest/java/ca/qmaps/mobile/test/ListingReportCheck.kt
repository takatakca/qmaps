package ca.qmaps.mobile.test

import ca.qmaps.mobile.ListingReportKey
import ca.qmaps.mobile.ListingReportOutcome
import ca.qmaps.mobile.ListingReportSubject
import ca.qmaps.mobile.ListingReports
import ca.qmaps.mobile.MerchantWriteReply
import ca.qmaps.mobile.PublicPlaceViewer
import ca.qmaps.mobile.classifyListingReportReply
import ca.qmaps.mobile.clearExpiredListingReportSession
import ca.qmaps.mobile.submitListingReport

private const val PLACE = "50e23367-37f1-4898-9fa7-08bf1ca85466"
private const val OTHER_PLACE = "b72edc34-6c83-47c2-8404-6e3519f499f3"
private val listing = ListingReportKey(PLACE, ListingReportSubject.BUSINESS)
private val publisher = ListingReportKey(PLACE, ListingReportSubject.USER)
private const val DETAILS = "\uFEFF Information à corriger\u00A0\t"

fun verifyListingReportModel() {
    fun classify(status: Int, body: String = "", mime: String? = null, data: Map<String, String>? = null) =
        classifyListingReportReply(MerchantWriteReply(status, mime, body)) { _, _ -> data }

    check(classify(204) == ListingReportOutcome.Confirmed)
    check(classify(204, mime = "application/json; charset=utf-8") == ListingReportOutcome.Confirmed)
    for (status in listOf(200, 201, 202, 205, 301, 307, 500, 502, 504))
        check(classify(status) == ListingReportOutcome.Unconfirmed) { "Status $status is not a listing report receipt" }
    for (body in listOf(" ", "\n", "{}", "[]", "null", "<html>error</html>"))
        check(classify(204, body, "application/json") == ListingReportOutcome.Unconfirmed)

    fun jsonError(status: Int, message: String, mime: String = "application/json") =
        classify(status, "fixture", mime, mapOf("error" to message))
    val rejected = jsonError(400, "Précisez le motif")
    check(rejected == ListingReportOutcome.Rejected("Précisez le motif"))
    check(jsonError(404, "Signalement indisponible") == ListingReportOutcome.Rejected("Signalement indisponible"))
    check(jsonError(408, "Délai dépassé") == ListingReportOutcome.Unconfirmed)
    check(jsonError(403, " ") == ListingReportOutcome.Unconfirmed)
    val expired = jsonError(401, "Session expirée")
    val invalid = jsonError(401, "Session invalide")
    check(expired == ListingReportOutcome.SessionRejected("Session expirée"))
    check(invalid == ListingReportOutcome.SessionRejected("Session invalide"))
    val badExpiry = listOf(jsonError(401, "Session expirée", "text/html"), classify(401),
        jsonError(401, "Session expirée "), jsonError(401, "Connexion requise"))
    check(badExpiry.all { it == ListingReportOutcome.Unconfirmed })

    val viewer = PublicPlaceViewer("fixture-a", 1)
    val switched = PublicPlaceViewer("fixture-b", 2)
    val aba = PublicPlaceViewer("fixture-a", 2)
    val guest = PublicPlaceViewer(null, 2)
    fun expiryCase(outcome: ListingReportOutcome, expected: PublicPlaceViewer? = null,
                   duringPost: PublicPlaceViewer? = null, beforeClear: PublicPlaceViewer? = null) {
        var current = viewer
        var posts = 0
        var clears = 0
        val received = submitListingReport(listing, DETAILS, viewer, { current }) { path, token, subject, reason ->
            check(path == "places/$PLACE/report" && token == viewer.token && subject == "business")
            check(reason == "Information à corriger")
            posts++
            duringPost?.let { current = it }
            outcome
        }
        beforeClear?.let { current = it }
        val cleared = clearExpiredListingReportSession(viewer, received, { current }) { captured ->
            clears++
            if (captured == current) guest.also { current = it } else null
        }
        check(posts == 1 && clears == (if (received is ListingReportOutcome.SessionRejected) 1 else 0))
        check(cleared == expected && current == (expected ?: beforeClear ?: duringPost ?: viewer))
    }
    expiryCase(expired, expected = guest)
    expiryCase(invalid, expected = guest)
    for (outcome in badExpiry) expiryCase(outcome)
    expiryCase(jsonError(403, "Session invalide"))
    expiryCase(expired, duringPost = switched)
    expiryCase(expired, duringPost = aba)
    expiryCase(invalid, beforeClear = switched)
    expiryCase(invalid, beforeClear = aba)

    var sends = 0
    val confirmed = submitListingReport(publisher, "x".repeat(1000), viewer, { viewer }) { _, _, subject, reason ->
        check(subject == "user" && reason.length == 1000)
        sends++
        ListingReportOutcome.Confirmed
    }
    check(confirmed == ListingReportOutcome.Confirmed && sends == 1)
    val lost = submitListingReport(listing, DETAILS, viewer, { viewer }) { _, _, _, _ -> sends++; error("Réponse perdue") }
    check(lost == ListingReportOutcome.Unconfirmed && sends == 2)
    val unexpected = { _: String, _: String, _: String, _: String -> sends++; ListingReportOutcome.Confirmed }
    for (place in listOf("not-a-uuid", "../places/$PLACE", PLACE.uppercase()))
        check(submitListingReport(listing.copy(placeId = place), DETAILS, viewer, { viewer }, unexpected) is ListingReportOutcome.Rejected)
    for (details in listOf("", "\u00A0ab\uFEFF", "x".repeat(1001)))
        check(submitListingReport(listing, details, viewer, { viewer }, unexpected) is ListingReportOutcome.Rejected)
    check(submitListingReport(listing, DETAILS, guest, { guest }, unexpected) == ListingReportOutcome.ViewerChanged)
    check(submitListingReport(listing, DETAILS, viewer, { aba }, unexpected) == ListingReportOutcome.ViewerChanged)
    check(sends == 2)

    val flow = ListingReports()
    flow.attach(viewer)
    check(flow.begin(viewer, listing, "ab") == null)
    val first = checkNotNull(flow.begin(viewer, listing, DETAILS))
    check(flow.begin(viewer, listing, "Autre motif") == null && flow.state(listing).locked)
    check(flow.finish(viewer, first, rejected) && flow.state(listing).details == DETAILS && !flow.state(listing).locked)
    val corrected = "Motif corrigé"
    val second = checkNotNull(flow.begin(viewer, listing, corrected))
    check(flow.finish(viewer, second, lost))
    flow.attach(viewer) // a new dialog for the same fiche and viewer
    check(flow.state(listing).locked && flow.state(listing).details == corrected && flow.state(listing).outcome == lost)
    check(!flow.reopenConfirmed(viewer, listing) && flow.begin(viewer, listing, "Autre motif") == null)
    val differentSubject = checkNotNull(flow.begin(viewer, publisher, DETAILS))
    check(flow.finish(viewer, differentSubject, confirmed))
    check(flow.state(publisher).locked && flow.state(publisher).details.isEmpty() && flow.begin(viewer, publisher, DETAILS) == null)
    check(!flow.reopenConfirmed(aba, publisher) && flow.reopenConfirmed(viewer, publisher))
    check(flow.state(publisher) == ListingReports.State() && flow.begin(viewer, publisher, "") == null)
    val separateReport = checkNotNull(flow.begin(viewer, publisher, "Autre problème"))
    check(flow.finish(viewer, separateReport, confirmed))

    val other = listing.copy(placeId = OTHER_PLACE)
    val old = checkNotNull(flow.begin(viewer, other, DETAILS))
    flow.attach(aba)
    check(flow.state(listing) == ListingReports.State() && flow.state(publisher) == ListingReports.State())
    val current = checkNotNull(flow.begin(aba, other, corrected))
    check(!flow.finish(aba, old, confirmed) && flow.state(other).attempt === current)
    check(flow.finish(aba, current, rejected) && flow.state(other).details == corrected)
}

fun verifyListingReport() {
    verifyListingReportModel()
    fun parse(status: Int, raw: String, mime: String? = "application/json; charset=utf-8") =
        classifyListingReportReply(MerchantWriteReply(status, mime, raw))
    check(parse(401, """{"error":"Session expirée"}""") == ListingReportOutcome.SessionRejected("Session expirée"))
    check(parse(400, """{"error":"Précisez le motif"}""") == ListingReportOutcome.Rejected("Précisez le motif"))
    for (invalid in listOf("", "{}", "[]", """{"error":false}""", """{"error":null}""", """{'error':'Session expirée'}""",
        """{"error":"Session expirée","error":"Session expirée"}""", """{"error":"Session expirée"} {}"""))
        check(parse(401, invalid) == ListingReportOutcome.Unconfirmed)
}
