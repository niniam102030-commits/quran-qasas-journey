package com.quran.qasas

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors

@CapacitorPlugin(name = "NativeBackup")
class NativeBackupPlugin : Plugin() {
    private val executor = Executors.newSingleThreadExecutor()

    private fun backupDir(): File = File(context.filesDir, "auto-backup")

    private fun sanitizeProfileId(raw: String?): String {
        val cleaned = (raw ?: "").replace(Regex("[^a-zA-Z0-9_-]"), "").take(64)
        return cleaned.ifEmpty { "main" }
    }

    private fun primaryFile(profileId: String): File =
        File(backupDir(), "progress_${profileId}.json")

    private fun prevFile(profileId: String): File =
        File(backupDir(), "progress_${profileId}.prev.json")

    private fun tmpFile(profileId: String): File =
        File(backupDir(), "progress_${profileId}.json.tmp")

    @PluginMethod
    fun saveBackup(call: PluginCall) {
        val profileId = sanitizeProfileId(call.getString("profileId"))
        val payload = call.getString("payload")
        if (payload.isNullOrBlank()) {
            call.reject("Backup payload cannot be empty")
            return
        }
        val bytes = payload.toByteArray(StandardCharsets.UTF_8)
        if (bytes.size > 25 * 1024 * 1024) {
            call.reject("Backup payload exceeds 25MB limit")
            return
        }

        executor.execute {
            try {
                val dir = backupDir()
                if (!dir.exists()) dir.mkdirs()

                val primary = primaryFile(profileId)
                val prev = prevFile(profileId)
                val tmp = tmpFile(profileId)

                FileOutputStream(tmp).use { out ->
                    out.write(bytes)
                    out.flush()
                    out.fd.sync()
                }

                if (primary.exists() && primary.length() > 0L) {
                    primary.copyTo(prev, overwrite = true)
                }

                if (!tmp.renameTo(primary)) {
                    tmp.copyTo(primary, overwrite = true)
                    tmp.delete()
                }

                call.resolve(
                    JSObject()
                        .put("ok", true)
                        .put("bytes", bytes.size)
                        .put("updatedAt", primary.lastModified()),
                )
            } catch (e: Exception) {
                call.reject("Failed to save native backup: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun loadBackup(call: PluginCall) {
        val profileId = sanitizeProfileId(call.getString("profileId"))
        executor.execute {
            try {
                val primary = primaryFile(profileId)
                val prev = prevFile(profileId)

                val primaryText = if (primary.exists() && primary.length() > 0L) {
                    runCatching { primary.readText(StandardCharsets.UTF_8) }.getOrNull()
                } else null

                if (!primaryText.isNullOrBlank()) {
                    call.resolve(
                        JSObject()
                            .put("exists", true)
                            .put("payload", primaryText)
                            .put("bytes", primary.length())
                            .put("updatedAt", primary.lastModified())
                            .put("fromFallback", false),
                    )
                    return@execute
                }

                val prevText = if (prev.exists() && prev.length() > 0L) {
                    runCatching { prev.readText(StandardCharsets.UTF_8) }.getOrNull()
                } else null

                if (!prevText.isNullOrBlank()) {
                    call.resolve(
                        JSObject()
                            .put("exists", true)
                            .put("payload", prevText)
                            .put("bytes", prev.length())
                            .put("updatedAt", prev.lastModified())
                            .put("fromFallback", true),
                    )
                    return@execute
                }

                call.resolve(JSObject().put("exists", false))
            } catch (e: Exception) {
                call.reject("Failed to load native backup: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun clearBackup(call: PluginCall) {
        val profileId = sanitizeProfileId(call.getString("profileId"))
        executor.execute {
            try {
                val primary = primaryFile(profileId)
                val prev = prevFile(profileId)
                val tmp = tmpFile(profileId)
                if (primary.exists()) primary.delete()
                if (prev.exists()) prev.delete()
                if (tmp.exists()) tmp.delete()
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) {
                call.reject("Failed to clear native backup: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun getBackupInfo(call: PluginCall) {
        val profileId = sanitizeProfileId(call.getString("profileId"))
        executor.execute {
            try {
                val primary = primaryFile(profileId)
                val prev = prevFile(profileId)
                val target = when {
                    primary.exists() && primary.length() > 0L -> primary
                    prev.exists() && prev.length() > 0L -> prev
                    else -> null
                }
                if (target != null) {
                    call.resolve(
                        JSObject()
                            .put("exists", true)
                            .put("bytes", target.length())
                            .put("updatedAt", target.lastModified()),
                    )
                } else {
                    call.resolve(JSObject().put("exists", false))
                }
            } catch (e: Exception) {
                call.reject("Failed to inspect native backup: ${e.message}", e)
            }
        }
    }
}
