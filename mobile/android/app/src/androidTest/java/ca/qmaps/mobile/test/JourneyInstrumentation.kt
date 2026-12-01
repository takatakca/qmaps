package ca.qmaps.mobile.test

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import android.graphics.Bitmap
import java.io.File
import java.text.Normalizer
import ca.qmaps.mobile.R
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.TextView
import ca.qmaps.mobile.MainActivity

/** Runs against the installed APK and its real activity on the emulator. */
class JourneyInstrumentation : Instrumentation() {
    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    override fun onStart() {
        val result = runCatching {
            verifyFlexsSourceCredit()
            verifyAccountReceipt()
            verifyMerchantPlaceCreation()
            verifyMerchantNewsPublication()
            verifyGuestWaitlist()
            verifyListingReport()
            verifyBlockedPublishers()
            verifyDirectoryPages()
            verifyPublicPlaceRead()
            val launch = Intent(targetContext, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            val activity = startActivitySync(launch)
            try {
                fun sceneRoot() = activity.window.decorView
                awaitScreen("Catalogue chargé") {
                    sceneRoot().findViewById<View>(R.id.catalogue_place)?.isShown == true && sceneRoot().findText("Chargement…") == null
                }
                fun searchCity(value: String) = onUi {
                    val field = checkNotNull(sceneRoot().findViewWithTag<EditText>("qmaps-city-search"))
                    field.setText(value)
                    check(checkNotNull(sceneRoot().findText("Rechercher")).performClick())
                }
                searchCity("Qmaps-ville-inexistante-zz")
                awaitScreen("Aucun commerce dans cette ville") {
                    sceneRoot().findText("Aucun commerce.") != null && sceneRoot().findViewById<View>(R.id.catalogue_place) == null
                }
                searchCity("  Montreal  ")
                awaitScreen("Résultats de Montréal") {
                    val first = sceneRoot().findViewById<View>(R.id.catalogue_place)
                    val results = first?.parent as? ViewGroup ?: return@awaitScreen false
                    val cards = (0 until results.childCount).map(results::getChildAt)
                        .filter { it.id == R.id.catalogue_place }
                    cards.isNotEmpty() && cards.all { card ->
                        val label = (card as ViewGroup).getChildAt(1) as TextView
                        val city = Normalizer.normalize(label.text, Normalizer.Form.NFD)
                            .replace(Regex("\\p{M}+"), "")
                        city.equals("Montreal", ignoreCase = true)
                    } && sceneRoot().findText("Chargement…") == null
                }
                searchCity("")
                // PixelCopy may span several frames. Recheck the actual catalogue
                // in the same UI tick that opens its first card.
                fun readyCatalogueCard(): View? {
                    if (activity.isFinishing || activity.isDestroyed) return null
                    val frame = sceneRoot()
                    if (!frame.isAttachedToWindow || !frame.isShown) return null
                    val city = frame.findViewWithTag<EditText>("qmaps-city-search")
                    if (city?.text?.isEmpty() != true || frame.findText("Rechercher") == null ||
                        frame.findText("Chargement…") != null) return null
                    return frame.findViewById<View>(R.id.catalogue_place)?.takeIf { it.isShown }
                }
                awaitScreen("Retour au catalogue avec recherche réinitialisée") { readyCatalogueCard() != null }
                capture(activity, "accueil")
                awaitScreen("Ouverture d’une fiche depuis le catalogue") {
                    readyCatalogueCard()?.performClick() == true
                }
                awaitScreen("Fiche chargée") {
                    sceneRoot().findText("Enregistrer dans mes favoris") != null &&
                        sceneRoot().findText("Chargement…") == null
                }
                capture(activity, "fiche")
                onUi { check(checkNotNull(sceneRoot().findText("Compte")).performClick()) }
                awaitScreen("Compte") {
                    sceneRoot().findText("Se connecter") != null &&
                        sceneRoot().findText("Supprimer mon compte QMAPS") != null
                }
                capture(activity, "compte")
            } finally {
                runOnMainSync { activity.finish() }
            }
        }
        val response = Bundle().apply {
            putString("qmaps_result", if (result.isSuccess) "passed" else "failed")
            putString("stream", result.exceptionOrNull()?.stackTraceToString() ?: "Discovery and account verified")
        }
        finish(if (result.isSuccess) Activity.RESULT_OK else Activity.RESULT_CANCELED, response)
    }

    private fun <T> onUi(operation: () -> T): T {
        var result: Result<T>? = null
        runOnMainSync { result = runCatching(operation) }
        return checkNotNull(result).getOrThrow()
    }

    private fun awaitScreen(name: String, ready: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 45000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (onUi(ready)) {
                waitForIdleSync()
                return
            }
            SystemClock.sleep(200)
        }
        error("Écran non chargé : $name")
    }

    private fun capture(activity: Activity, name: String) {
        val window = activity.window
        val root = window.decorView
        val shot = onUi { Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888) }
        val ready = CountDownLatch(1)
        var result = PixelCopy.ERROR_UNKNOWN
        val handler = Handler(Looper.getMainLooper())
        try {
            // Read the QMAPS window after its new layout reaches the compositor.
            // Device launcher dialogs and notifications belong to other windows.
            onUi {
                root.postOnAnimation {
                    root.postOnAnimation {
                        PixelCopy.request(window, shot, { outcome ->
                            result = outcome
                            ready.countDown()
                        }, handler)
                    }
                }
            }
            check(ready.await(15, TimeUnit.SECONDS) && result == PixelCopy.SUCCESS) {
                "Capture de la fenêtre QMAPS impossible : $name ($result)"
            }
            File(targetContext.cacheDir, "qmaps-$name.png").outputStream().use {
                check(shot.compress(Bitmap.CompressFormat.PNG, 100, it))
            }
        } finally { shot.recycle() }
    }

    private fun View.findText(label: String): TextView? {
        if (this is TextView && isShown && text.toString() == label) return this
        if (this is ViewGroup) {
            for (index in 0 until childCount) {
                getChildAt(index).findText(label)?.let { return it }
            }
        }
        return null
    }
}
