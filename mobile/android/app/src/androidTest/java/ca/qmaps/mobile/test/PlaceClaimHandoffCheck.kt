package ca.qmaps.mobile.test

import ca.qmaps.mobile.PlaceClaimHandoff
import ca.qmaps.mobile.PublicPlaceViewer
import org.json.JSONArray
import org.json.JSONObject

fun verifyPlaceClaimHandoff() {
    val id = "bb000000-0000-4000-8000-000000000001"
    val otherId = "bb000000-0000-4000-8000-000000000002"
    val title = "Commerce de recette"
    val epoch = 7
    val guest = PublicPlaceViewer(null, 2)
    val signedIn = PublicPlaceViewer("local-test-session", 3)
    fun detail(placeId: String = id, name: String = title, claimable: Any = true) =
        JSONObject().put("id", placeId).put("name", name).put("claimable", claimable)
    fun withDetail(value: JSONObject, selected: String = id, viewer: PublicPlaceViewer = guest) =
        PlaceClaimHandoff.fromDetail(selected, value, epoch, viewer)
    fun expected(placeId: String) = "https://qmaps.ca/compte?fiche=$placeId&mode=revendication"

    val eligible = checkNotNull(withDetail(detail().put("url", "https://example.invalid/ignored")))
    check(eligible.urlIfCurrent(epoch, guest) == expected(id))
    check(eligible.urlIfCurrent(epoch + 1, guest) == null)
    check(eligible.urlIfCurrent(epoch, signedIn) == null)
    check(eligible.urlIfCurrent(epoch, PublicPlaceViewer(null, guest.generation + 1)) == null)
    val authenticated = checkNotNull(withDetail(detail(), viewer = signedIn))
    check(authenticated.urlIfCurrent(epoch, signedIn) == expected(id))
    check(authenticated.urlIfCurrent(epoch, PublicPlaceViewer("another-session", signedIn.generation)) == null)

    for (flag in listOf(false, "true", "TRUE", 1, JSONObject.NULL, JSONObject(), JSONArray())) {
        check(withDetail(detail(claimable = flag)) == null)
    }
    check(withDetail(detail().also { it.remove("claimable") }) == null) // Old API.
    check(withDetail(detail(otherId)) == null)
    check(withDetail(detail().also { it.remove("id") }) == null)
    check(withDetail(detail().put("id", JSONObject.NULL)) == null)
    check(withDetail(detail(id.uppercase())) == null)
    check(withDetail(detail(id.uppercase()), selected = id.uppercase()) == null)
    check(withDetail(detail("../other"), selected = "../other") == null)
    check(withDetail(detail().put("name", 8)) == null)
    check(withDetail(detail(name = " ")) == null)

    val examples = linkedMapOf(
        "a9bf0001-0000-4000-8000-000000000001" to "Bistro de nuit",
        "a9bf0001-0000-4000-8000-000000000002" to "Café du quartier",
        "a9bf0001-0000-4000-8000-000000000003" to "Atelier de services",
    )
    for ((exampleId, name) in examples) {
        check(withDetail(detail(exampleId, name), selected = exampleId) == null)
        check(withDetail(detail(exampleId, "QMAPS Démo — $name"), selected = exampleId) == null)
        check(withDetail(detail(exampleId, title), selected = exampleId)?.urlIfCurrent(epoch, guest) == expected(exampleId))
        check(withDetail(detail(name = name))?.urlIfCurrent(epoch, guest) == expected(id))
    }
}
