package ca.qmaps.mobile.test

import ca.qmaps.mobile.MerchantNewsDraft
import ca.qmaps.mobile.MerchantNewsOutcome
import ca.qmaps.mobile.MerchantNewsPost
import ca.qmaps.mobile.MerchantNewsPublication
import ca.qmaps.mobile.MerchantWriteReply
import ca.qmaps.mobile.PublicPlaceViewer
import ca.qmaps.mobile.classifyMerchantNewsReply
import ca.qmaps.mobile.clearExpiredMerchantNewsSession
import ca.qmaps.mobile.readMerchantNewsFeed
import ca.qmaps.mobile.submitMerchantNews
import java.io.StringReader

private const val PLACE_ID = "50e23367-37f1-4898-9fa7-08bf1ca85466"
private const val OTHER_PLACE = "b72edc34-6c83-47c2-8404-6e3519f499f3"
private const val POST_ID = "b2238e1e-59bb-42e7-a3f4-4a791ee8acc1"
private val draft = MerchantNewsDraft("\uFEFF Actualité Érable\u00A0", "Texte de recette")
private val receipt = MerchantNewsOutcome.Confirmed(POST_ID, "Actualité Érable")

fun verifyMerchantNewsPublicationModel() {
    val fields = mapOf("id" to POST_ID, "title" to receipt.title)
    fun classify(status: Int, mime: String? = "application/json; charset=utf-8",
                 data: Map<String, String>? = fields) = classifyMerchantNewsReply(
        draft, MerchantWriteReply(status, mime, "fixture")
    ) { _, _ -> data }

    check(classify(201) == receipt)
    for (status in listOf(200, 202, 204, 301, 307, 500, 504)) {
        check(classify(status) == MerchantNewsOutcome.Unconfirmed) { "Status $status is not a publication receipt" }
    }
    for (type in listOf(null, "text/html", "application/jsonx"))
        check(classify(201, type) == MerchantNewsOutcome.Unconfirmed)
    for (bad in listOf(null, emptyMap(), fields - "id", fields - "title", fields + ("id" to "bad"),
        fields + ("id" to POST_ID.uppercase()), fields + ("title" to "Autre actualité"),
        fields + ("title" to "Actualité Érable ")))
        check(classify(201, data = bad) == MerchantNewsOutcome.Unconfirmed)
    val rejected = MerchantNewsOutcome.Rejected("Titre requis")
    check(classify(400, data = mapOf("error" to rejected.message)) == rejected)
    check(classify(400, data = emptyMap()) == MerchantNewsOutcome.Unconfirmed)
    val expired = classify(401, data = mapOf("error" to "Session expirée"))
    val invalid = classify(401, data = mapOf("error" to "Session invalide"))
    check(expired == MerchantNewsOutcome.SessionRejected("Session expirée"))
    check(invalid == MerchantNewsOutcome.SessionRejected("Session invalide"))

    val viewer = PublicPlaceViewer("fixture-a", 1)
    val switched = PublicPlaceViewer("fixture-b", 2)
    val aba = PublicPlaceViewer("fixture-a", 2)
    val guest = PublicPlaceViewer(null, 2)
    fun expiryCase(response: MerchantNewsOutcome, beforeClear: PublicPlaceViewer? = null,
                   duringPost: PublicPlaceViewer? = null, expected: PublicPlaceViewer? = null) {
        var current = viewer
        var posts = 0
        var clears = 0
        val outcome = submitMerchantNews(viewer, { current }) { token ->
            check(token == viewer.token) // Cannot retry as a guest or another viewer.
            posts++
            duringPost?.let { current = it }
            response
        }
        beforeClear?.let { current = it }
        val actual = clearExpiredMerchantNewsSession(viewer, outcome, { current }) { candidate ->
            clears++
            if (candidate == current) guest.also { current = it } else null
        }
        check(posts == 1 && clears == (if (outcome is MerchantNewsOutcome.SessionRejected) 1 else 0))
        check(actual == expected && current == (expected ?: beforeClear ?: duringPost ?: viewer))
    }
    expiryCase(expired, expected = guest)
    expiryCase(invalid, expected = guest)
    expiryCase(expired, duringPost = switched)
    expiryCase(expired, beforeClear = switched)
    expiryCase(expired, beforeClear = aba)
    expiryCase(classify(401, "text/html", mapOf("error" to "Session expirée")))
    expiryCase(classify(401, data = null))
    expiryCase(classify(401, data = mapOf("error" to "Session expirée ")))
    expiryCase(classify(403, data = mapOf("error" to "Session invalide")))

    var sends = 0
    val lost = submitMerchantNews(viewer, { viewer }) { sends++; error("Réponse perdue") }
    check(lost == MerchantNewsOutcome.Unconfirmed && sends == 1)
    check(submitMerchantNews(viewer, { switched }) { sends++; receipt } == MerchantNewsOutcome.ViewerChanged)
    check(submitMerchantNews(guest, { guest }) { sends++; receipt } == MerchantNewsOutcome.ViewerChanged)
    check(sends == 1)

    val flow = MerchantNewsPublication()
    val post = MerchantNewsPost(POST_ID, receipt.title, draft.body)
    flow.attach(viewer)
    check(flow.begin(viewer, PLACE_ID) == null)
    flow.edit(viewer, PLACE_ID, draft)
    flow.edit(viewer, OTHER_PLACE, draft)
    val first = checkNotNull(flow.begin(viewer, PLACE_ID))
    check(flow.begin(viewer, PLACE_ID) == null && flow.begin(viewer, OTHER_PLACE) == null)
    flow.edit(viewer, PLACE_ID, draft.copy(title = "Édition pendant l’envoi"))
    check(first.draft == draft && flow.state(PLACE_ID).draft == draft)
    check(flow.finish(viewer, first, lost))
    flow.attach(viewer)
    check(flow.state(PLACE_ID).draft == draft && flow.state(PLACE_ID).outcome == lost)
    check(flow.state(OTHER_PLACE).outcome == null)
    flow.acknowledgeReview(viewer, PLACE_ID)
    check(flow.begin(viewer, PLACE_ID) == null)
    val failingRead = checkNotNull(flow.beginRead(viewer, PLACE_ID))
    check(flow.beginRead(viewer, PLACE_ID) == null && flow.finishRead(viewer, failingRead, null))
    flow.acknowledgeReview(viewer, PLACE_ID)
    check(flow.begin(viewer, PLACE_ID) == null && flow.state(PLACE_ID).readFailed)
    val recheck = checkNotNull(flow.beginRead(viewer, PLACE_ID))
    check(flow.finishRead(viewer, recheck, listOf(post)))
    check(flow.state(PLACE_ID).outcome == lost && flow.begin(viewer, PLACE_ID) == null)
    flow.acknowledgeReview(viewer, PLACE_ID)
    val second = checkNotNull(flow.begin(viewer, PLACE_ID))
    check(second.draft == draft && flow.finish(viewer, second, rejected) && flow.state(PLACE_ID).draft == draft)
    val third = checkNotNull(flow.begin(viewer, PLACE_ID))
    check(flow.finish(viewer, third, receipt) && flow.state(PLACE_ID).draft == MerchantNewsDraft())
    for (missing in listOf(null, emptyList(), listOf(post.copy(title = "Mauvais titre")))) {
        val read = checkNotNull(flow.beginRead(viewer, PLACE_ID))
        check(flow.finishRead(viewer, read, missing))
        check(flow.state(PLACE_ID).readFailed && flow.state(PLACE_ID).outcome == receipt)
        check(flow.begin(viewer, PLACE_ID) == null) // Reload is never another POST.
    }
    flow.edit(viewer, PLACE_ID, draft.copy(title = "Nouvelle actualité"))
    check(flow.canPublish(viewer, PLACE_ID)) // A new draft is independent of follow-up read failure.
    val eventualRead = checkNotNull(flow.beginRead(viewer, PLACE_ID))
    check(flow.finishRead(viewer, eventualRead, listOf(post)) && !flow.state(PLACE_ID).readFailed)
    val oldRead = checkNotNull(flow.beginRead(viewer, PLACE_ID))
    val superseded = checkNotNull(flow.begin(viewer, PLACE_ID))
    check(flow.finish(viewer, superseded, lost))
    check(!flow.finishRead(viewer, oldRead, listOf(post)))
    flow.acknowledgeReview(viewer, PLACE_ID)
    check(flow.begin(viewer, PLACE_ID) == null)
    val switchedRead = checkNotNull(flow.beginRead(viewer, PLACE_ID))
    val switchedAttempt = checkNotNull(flow.begin(viewer, OTHER_PLACE))
    flow.attach(aba)
    check(!flow.finish(aba, switchedAttempt, receipt) && !flow.finishRead(aba, switchedRead, listOf(post)))
    check(flow.state(PLACE_ID).outcome == null && !flow.sending(PLACE_ID) && flow.state(PLACE_ID).draft == MerchantNewsDraft())
}

fun verifyMerchantNewsPublication() {
    verifyMerchantNewsPublicationModel()
    val exact = """ {"id":"$POST_ID","title":"Actualité \u00c9rable"} """
    fun parse(raw: String, status: Int = 201, type: String = "application/json") =
        classifyMerchantNewsReply(draft, MerchantWriteReply(status, type, raw))

    check(parse(exact, type = "application/json; charset=UTF-8") == receipt)
    check(parse("""{"title":"Actualité Érable","id":"$POST_ID"}""") == receipt)
    for (invalid in listOf("", "{}", "[]", "[ $exact ]", "$exact {}", "<html></html>",
        exact.replace("\"id\"", "id"), exact.replace('"', '\''), exact.replace("\"$POST_ID\"", "123"),
        exact.replace("\"Actualité \\u00c9rable\"", "null"),
        exact.replace("\"Actualité \\u00c9rable\"", "\"Actualité Érable\",\"title\":\"Actualité Érable\"")))
        check(parse(invalid) == MerchantNewsOutcome.Unconfirmed)
    check(parse("""{"error":"Session expirée"}""", 401) == MerchantNewsOutcome.SessionRejected("Session expirée"))
    check(parse("""{"error":"Session expirée"}""", 401, "text/html") == MerchantNewsOutcome.Unconfirmed)
    check(parse("""{'error':'Session expirée'}""", 401) == MerchantNewsOutcome.Unconfirmed)

    val row = """{"id":"$POST_ID","title":"Actualité Érable","body":"Texte de recette"}"""
    check(readMerchantNewsFeed(StringReader("[$row]")) == listOf(MerchantNewsPost(POST_ID, receipt.title, draft.body)))
    check(readMerchantNewsFeed(StringReader("[]")).isEmpty())
    for (invalid in listOf(row, "[$row,$row]", "[[$row]]", "[$row] {}", "[null]",
        "[${row.replace("\"Texte de recette\"", "123")}]",
        "[${row.replace("\"$POST_ID\"", "\"not-an-id\"")}]"))
        check(runCatching { readMerchantNewsFeed(StringReader(invalid)) }.isFailure)
}
