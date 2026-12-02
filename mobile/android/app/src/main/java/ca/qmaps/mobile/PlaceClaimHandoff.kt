package ca.qmaps.mobile

import org.json.JSONObject

internal class PlaceClaimHandoff private constructor(
    private val destination: String,
    private val epoch: Int,
    private val viewer: PublicPlaceViewer,
) {
    fun urlIfCurrent(currentEpoch: Int, currentViewer: PublicPlaceViewer): String? =
        destination.takeIf { epoch == currentEpoch && viewer == currentViewer }

    companion object {
        // Same exact example identities as the web and qmaps_is_demo_place.
        private val examples = mapOf(
            "a9bf0001-0000-4000-8000-000000000001" to "Bistro de nuit",
            "a9bf0001-0000-4000-8000-000000000002" to "Café du quartier",
            "a9bf0001-0000-4000-8000-000000000003" to "Atelier de services",
        )

        fun fromDetail(selectedId: String, detail: JSONObject, epoch: Int, viewer: PublicPlaceViewer): PlaceClaimHandoff? {
            // JSONObject.optBoolean would also accept a string such as "true".
            if (!isCanonicalMerchantId(selectedId) || detail.opt("id") != selectedId || detail.opt("claimable") != true) return null
            val name = (detail.opt("name") as? String)?.takeUnless { it.isBlank() } ?: return null
            val example = examples[selectedId]
            if (example != null && (name == example || name == "QMAPS Démo — $example")) return null
            return PlaceClaimHandoff("https://qmaps.ca/compte?fiche=$selectedId&mode=revendication", epoch, viewer)
        }
    }
}
