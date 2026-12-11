package com.algorand.perarn.migration.database

import android.content.Context
import java.security.KeyStore

// keyStore.deleteEntry("alias") and LegacyDataWiper(context).wipeMigrated(0, emptySet()) are only text here.
/* context.deleteDatabase("pera.db") and prefs.edit().clear().apply() too. */
/* outer /* nested */ context.deleteDatabase("pera.db") stays inside the outer comment */
internal class LegacyScan(private val context: Context) {
    private val notes = "deleteEntry( deleteDatabase( .edit().clear() LegacyDataWiper"
    private val raw = """prefs.edit().remove("k").commit()"""

    fun read(keyStore: KeyStore): Boolean = keyStore.containsAlias("alias")

    fun writeSettings() {
        context.getSharedPreferences("p", 0).edit().putString("a", "b").apply()
        val editor = context.getSharedPreferences("p", 0).edit()
        editor.putBoolean("c", true)
        editor.apply()
        context.getSharedPreferences("p", 0).edit { putInt("n", 1) }
        context.getDatabasePath("pera.db").exists()
    }

    fun drive(proved: Int, secrets: Set<LegacySecretRef>) {
        wiper.wipeMigrated(proved, secrets)
        wiper.wipeMigrated(proved = proved, secrets = secrets)
        wiper.forceClear()
    }
}
