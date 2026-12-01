package ca.qmaps.mobile

import org.json.JSONObject

data class FlexsSourceAttribution(
    val source: String,
    val sourceLabel: String,
    val sourceUrl: String,
    val licenceLabel: String,
    val licenceUrl: String,
    val reference: String,
    val datasetNoticeUrl: String?,
    val municipal: Boolean,
)

object FlexsSourceCredit {
    private data class Licence(val code: String, val label: String, val url: String)
    private data class Source(val label: String, val url: String, val licence: Licence, val datasetNoticeUrl: String? = null)

    private val ccBy = Licence("CC-BY-4.0", "CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/deed.fr")
    // Keep these exact source/licence pairs in sync with the public web allowlist.
    // Metadata from a listing is never used as link text or a URL.
    private val sources = mapOf(
        "rbq" to Source(
            "Régie du bâtiment du Québec, « Liste des licences actives »",
            "https://www.donneesquebec.ca/recherche/dataset/licencesactives",
            ccBy,
        ),
        "mtl_food" to Source(
            "Ville de Montréal, « Établissements alimentaires »",
            "https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires",
            ccBy,
        ),
        "mtl_shops" to Source(
            "Ville de Montréal, « Locaux commerciaux et statuts d’occupation »",
            "https://www.donneesquebec.ca/recherche/dataset/vmtl-locaux-commerciaux",
            ccBy,
        ),
        "opc" to Source(
            "Office de la protection du consommateur, « Liste des permis et des exemptions en vigueur »",
            "https://www.donneesquebec.ca/recherche/dataset/liste-des-permis-actifs",
            ccBy,
        ),
        "sit" to Source(
            "Ministère du Tourisme, Système d’information touristique Québec",
            "https://www.quebec.ca/tourisme-et-loisirs/services-industrie-touristique/accueil-et-informations-touristiques/systeme-information-touristique-quebec-sit-quebec",
            ccBy,
        ),
        "shb" to Source(
            "Entreprendre Sherbrooke, « Répertoire des locaux et entreprises du territoire de Sherbrooke »",
            "https://www.donneesquebec.ca/recherche/dataset/repertoire-des-entreprises",
            Licence("CC0-1.0", "CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/deed.fr"),
        ),
        "osm" to Source(
            "© les contributeurs d’OpenStreetMap",
            "https://www.openstreetmap.org/copyright/fr",
            Licence("ODbL-1.0", "ODbL 1.0", "https://opendatacommons.org/licenses/odbl/1-0/"),
            "https://qmaps.ca/downloads/flexs-quebec-osm-odbl.html",
        ),
    )
    private val municipalReference = Regex("[1-9][0-9]{0,19}")
    private val sourceReference = Regex("[A-Za-z0-9][A-Za-z0-9_./:-]{0,239}")

    fun from(detail: JSONObject): FlexsSourceAttribution? {
        val marker = detail.optJSONObject("attributes")?.optJSONObject("qmaps_directory_import") ?: return null
        val source = marker.opt("source") as? String ?: return null
        val credit = sources[source] ?: return null
        if (marker.opt("licence") != credit.licence.code) return null
        val reference = marker.opt("external_id") as? String ?: return null
        val municipal = source == "mtl_food"
        if (!(if (municipal) municipalReference else sourceReference).matches(reference)) return null
        return FlexsSourceAttribution(
            source = source,
            sourceLabel = credit.label,
            sourceUrl = credit.url,
            licenceLabel = credit.licence.label,
            licenceUrl = credit.licence.url,
            reference = reference,
            datasetNoticeUrl = credit.datasetNoticeUrl,
            municipal = municipal,
        )
    }
}
