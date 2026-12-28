# WidgetUpdater creates these by reflection, and Glance stores widget ids under their class names.
-keep class * extends androidx.glance.appwidget.GlanceAppWidget { <init>(); }
