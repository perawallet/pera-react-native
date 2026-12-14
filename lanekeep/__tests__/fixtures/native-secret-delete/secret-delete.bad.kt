package com.algorand.perarn.migration.database

import android.content.Context
import java.security.KeyStore

internal class LegacyScan(private val context: Context) {
    fun dropAlias(keyStore: KeyStore) {
        keyStore.deleteEntry("alias")
    }

    fun dropDatabases() {
        context.deleteDatabase("pera.db")
        context.getDatabasePath("pera.db").delete()
        context.getDatabasePath("pera.db").deleteRecursively()
    }

    fun dropPrefs() {
        context.getSharedPreferences("p", 0).edit().clear().apply()
        context.getSharedPreferences("p", 0)
            .edit()
            .remove("k")
            .commit()
        context.getSharedPreferences("p", 0).edit { clear() }
        context.getSharedPreferences("p", 0).edit().apply { remove("k") }.apply()
        val editor = context.getSharedPreferences("p", 0).edit()
        editor.putString("a", "b")
        editor.clear()
        editor.apply()
    }

    fun wipe() {
        LegacyDataWiper(context).wipeMigrated(0, emptySet())
    }

    fun wipeOther(count: Int) {
        wiper.wipeMigrated(count, emptySet())
    }
}
