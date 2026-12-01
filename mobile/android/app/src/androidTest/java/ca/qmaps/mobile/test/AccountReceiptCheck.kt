package ca.qmaps.mobile.test

import ca.qmaps.mobile.AccountOperation
import ca.qmaps.mobile.AccountReceipt
import ca.qmaps.mobile.parseAccountReceipt
import ca.qmaps.mobile.unconfirmedAccountWrite
import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject

fun verifyAccountReceipt() {
    // Synthetic values exercise the fixed-length base64url contract, not live accounts.
    val token = "aZ0_-".repeat(8) + "A2A"
    val recoveryCode = "bY1-_".repeat(8) + "B3E"
    val handle = "compte_qa-01"
    val submittedHandle = "\uFEFF CoMpTe_QA-01\u00A0"
    fun payload(session: Any = token, code: Any = recoveryCode): JSONObject =
        JSONObject().put("handle", handle).put("token", session).put("recovery_code", code)
    fun parse(operation: AccountOperation, value: Any?): AccountReceipt =
        parseAccountReceipt(operation, submittedHandle, value)

    val invalidScalars = listOf(
        "", "a".repeat(42), "a".repeat(44), "a".repeat(42) + "=", "a".repeat(42) + "/",
        "a".repeat(42) + "+", "a".repeat(42) + "\n", " " + "a".repeat(42), "a".repeat(42) + "é",
        123, BigInteger("1".repeat(43)), true, JSONObject.NULL,
        JSONObject().put("value", token), JSONArray().put(token),
    )
    val login = AccountOperation.LOGIN
    val loginReceipt = AccountReceipt.Confirmed(token, null)
    check(parse(login, JSONObject().put("handle", handle).put("token", token)) == loginReceipt)
    check(parse(login, payload()) == loginReceipt)
    for (invalid in invalidScalars) {
        check(parse(login, payload(code = invalid)) == loginReceipt) {
            "Login must ignore any unexpected recovery code."
        }
    }

    val writes = listOf(AccountOperation.REGISTER, AccountOperation.RECOVER)
    for (operation in writes) {
        check(parse(operation, payload()) == AccountReceipt.Confirmed(token, recoveryCode))
        check(parse(operation, JSONObject().put("handle", handle).put("token", token)) == AccountReceipt.Unconfirmed) {
            "$operation must not confirm a missing recovery code."
        }
        for (invalid in invalidScalars) {
            check(parse(operation, payload(code = invalid)) == AccountReceipt.Unconfirmed) {
                "$operation must not confirm an invalid recovery code."
            }
        }
    }

    for (operation in AccountOperation.entries) {
        check(parse(operation, payload().also { it.remove("handle") }) == AccountReceipt.Unconfirmed)
        for (invalidHandle in listOf("wrong_qa", handle.uppercase(), " $handle", 123, JSONObject.NULL)) {
            check(parse(operation, payload().put("handle", invalidHandle)) == AccountReceipt.Unconfirmed)
        }
        check(parseAccountReceipt(operation, "\u001C$handle", payload()) == AccountReceipt.Unconfirmed)
        for (missingToken in listOf(
            null, JSONObject.NULL, JSONObject(), JSONObject().put("handle", handle).put("recovery_code", recoveryCode),
            JSONObject().put("data", payload()), JSONArray().put(payload()), payload().toString(),
        )) {
            check(parse(operation, missingToken) == AccountReceipt.Unconfirmed) {
                "$operation must not confirm a missing or nested token."
            }
        }
        for (invalid in invalidScalars) {
            check(parse(operation, payload(session = invalid)) == AccountReceipt.Unconfirmed) {
                "$operation must not confirm an invalid token."
            }
        }
    }

    val uncertainStatuses = listOf(null, 200, 201, 204, 299, 300, 399, 500, 503, 599)
    val clientErrorStatuses = listOf(400, 401, 403, 409, 422, 429, 499)
    for (status in uncertainStatuses + clientErrorStatuses) {
        for (jsonError in listOf(false, true)) {
            check(!unconfirmedAccountWrite(login, status, jsonError)) { "Login must not be classified as an uncertain write." }
            val uncertain = !jsonError || status !in clientErrorStatuses
            for (operation in writes) {
                check(unconfirmedAccountWrite(operation, status, jsonError) == uncertain) {
                    "$operation has wrong uncertainty for status $status with typed error $jsonError."
                }
            }
        }
    }
}
