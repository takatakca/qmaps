package ca.qmaps.mobile.test

import ca.qmaps.mobile.FlexsSourceCredit
import org.json.JSONArray
import org.json.JSONObject

private data class ExpectedCredit(
    val source: String,
    val sourceLabel: String,
    val sourceUrl: String,
    val reference: String,
    val licence: String = "CC-BY-4.0",
    val licenceLabel: String = "CC BY 4.0",
    val licenceUrl: String = "https://creativecommons.org/licenses/by/4.0/deed.fr",
    val datasetNoticeUrl: String? = null,
    val municipal: Boolean = false,
)

fun verifyFlexsSourceCredit() {
    val hostileUrl = "https://unused.invalid/credit"
    fun detail(source: Any = "mtl_food", licence: Any = "CC-BY-4.0", reference: Any = "123") =
        JSONObject().put("attributes", JSONObject().put("qmaps_directory_import", JSONObject()
            .put("source", source).put("licence", licence).put("external_id", reference)
            .put("label", "Wrong label").put("sourceLabel", "Wrong source label")
            .put("url", hostileUrl).put("sourceUrl", hostileUrl)
            .put("licenceLabel", "Wrong licence label").put("licenceUrl", hostileUrl)
            .put("datasetNoticeUrl", hostileUrl).put("municipal", false)))

    val credits = listOf(
        ExpectedCredit("rbq", "Régie du bâtiment du Québec, « Liste des licences actives »",
            "https://www.donneesquebec.ca/recherche/dataset/licencesactives", "A1-00"),
        ExpectedCredit("mtl_food", "Ville de Montréal, « Établissements alimentaires »",
            "https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires", "123", municipal = true),
        ExpectedCredit("mtl_shops", "Ville de Montréal, « Locaux commerciaux et statuts d’occupation »",
            "https://www.donneesquebec.ca/recherche/dataset/vmtl-locaux-commerciaux", "123-Shop"),
        ExpectedCredit("opc", "Office de la protection du consommateur, « Liste des permis et des exemptions en vigueur »",
            "https://www.donneesquebec.ca/recherche/dataset/liste-des-permis-actifs", "000-Quebec"),
        ExpectedCredit("sit", "Ministère du Tourisme, Système d’information touristique Québec",
            "https://www.quebec.ca/tourisme-et-loisirs/services-industrie-touristique/accueil-et-informations-touristiques/systeme-information-touristique-quebec-sit-quebec",
            "RESTMTOV500XYZ"),
        ExpectedCredit("shb", "Entreprendre Sherbrooke, « Répertoire des locaux et entreprises du territoire de Sherbrooke »",
            "https://www.donneesquebec.ca/recherche/dataset/repertoire-des-entreprises", "shb:dataset/2", "CC0-1.0",
            "CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/deed.fr"),
        ExpectedCredit("osm", "© les contributeurs d’OpenStreetMap", "https://www.openstreetmap.org/copyright/fr",
            "node/123456", "ODbL-1.0", "ODbL 1.0", "https://opendatacommons.org/licenses/odbl/1-0/",
            "https://qmaps.ca/downloads/flexs-quebec-osm-odbl.html"),
    )

    for (expected in credits) {
        val credit = checkNotNull(FlexsSourceCredit.from(detail(expected.source, expected.licence, expected.reference))) {
            "Missing FLEXS credit for ${expected.source}"
        }
        check(credit.source == expected.source && credit.reference == expected.reference && credit.municipal == expected.municipal) {
            "Incorrect FLEXS identity for ${expected.source}"
        }
        check(credit.sourceLabel == expected.sourceLabel && credit.sourceUrl == expected.sourceUrl) {
            "Incorrect FLEXS source link for ${expected.source}"
        }
        check(credit.licenceLabel == expected.licenceLabel && credit.licenceUrl == expected.licenceUrl &&
            credit.datasetNoticeUrl == expected.datasetNoticeUrl) { "Incorrect FLEXS licensing for ${expected.source}" }
        for (wrongLicence in listOf("CC-BY-4.0", "CC0-1.0", "ODbL-1.0").filter { it != expected.licence }) {
            check(FlexsSourceCredit.from(detail(expected.source, wrongLicence, expected.reference)) == null)
        }
    }

    for (accepted in listOf("1", "123", "12345678901234567890")) {
        check(FlexsSourceCredit.from(detail(reference = accepted))?.reference == accepted)
    }
    for (invalid in listOf("", "0", "0123", "-1", "1\n", "1 2", "١٢", "123456789012345678901", 123, JSONObject.NULL)) {
        check(FlexsSourceCredit.from(detail(reference = invalid)) == null)
    }
    for (accepted in listOf("0", "A1_2.3/4:5-6", "A".repeat(240), hostileUrl)) {
        val credit = checkNotNull(FlexsSourceCredit.from(detail("rbq", reference = accepted)))
        check(credit.reference == accepted && credit.sourceUrl == credits[0].sourceUrl && credit.datasetNoticeUrl == null)
    }
    for (invalid in listOf("", "-x", "/12", " x", "x ", "x\n", "x?y", "x@evil", "é", "A".repeat(241), 123, JSONObject.NULL)) {
        check(FlexsSourceCredit.from(detail("rbq", reference = invalid)) == null)
    }

    for (unknown in listOf("on2go.ca", "MTL_FOOD", "mtl_food ", "__proto__", "toString", hostileUrl, JSONObject.NULL, 1)) {
        check(FlexsSourceCredit.from(detail(source = unknown)) == null)
    }
    check(FlexsSourceCredit.from(detail(licence = JSONArray().put("CC-BY-4.0"))) == null)
    check(FlexsSourceCredit.from(JSONObject()) == null)
    check(FlexsSourceCredit.from(JSONObject().put("attributes", JSONArray())) == null)
    check(FlexsSourceCredit.from(JSONObject().put("attributes", JSONObject().put("qmaps_directory_import", "wrong"))) == null)
    check(FlexsSourceCredit.from(JSONObject().put("attributes", JSONObject().put("qmaps_directory_import", JSONArray()))) == null)
}
