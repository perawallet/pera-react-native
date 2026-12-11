package x

fun emptyCatch() {
    try { run() } catch (_: JSONException) {}
}

fun returnsNull(): String? {
    try { return read() } catch (e: Exception) { return null }
}

fun valueNull(): String? = try { read() } catch (_: Throwable) { null }

fun returnsEmptyList(): List<String> {
    try { return read() } catch (e: Exception) { return emptyList<String>() }
}

fun orEmptyOnRead(fooRead: LegacyRead<String>): String = fooRead.valueOrNull().orEmpty()

fun elvisOnRead(x: LegacyRead<Map<String, String>>) = x.valueOrNull() ?: emptyMap()

fun orEmptyOnCall(db: Db) = readRows(db).orEmpty()

fun elvisEmptyList(x: LegacyRead<List<String>>) = x.valueOrNull() ?: emptyList()

fun missingReason() {
    try { run() } catch (_: JSONException) {} // allow-swallow:
}
