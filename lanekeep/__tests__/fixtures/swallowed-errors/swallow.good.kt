package x

fun failed(place: String) = try { read() } catch (e: Exception) { failedRead(place, e) }

fun typedNull(): String? = try { read() } catch (_: JSONException) { null }

fun nameOrEmpty(info: Info?): String = info?.name.orEmpty()

val sql = """
    SELECT x FROM y -- .orEmpty()
"""

fun quote(): String {
    val c = '"'
    return readRows(c).toString()
}

fun logged() {
    try { run() } catch (e: Exception) { Log.w("x", "failed", e) }
}

fun marked(x: LegacyRead<String>): String = x.valueOrNull().orEmpty() // allow-swallow: the status travels in the payload
