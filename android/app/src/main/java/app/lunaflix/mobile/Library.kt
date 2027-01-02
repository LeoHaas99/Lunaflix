package app.lunaflix.mobile

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.AtomicFile
import java.io.File
import java.net.URI
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

internal val titleId = Regex("[0-9a-f]{24}")
internal val jobId = Regex("[0-9a-f]{32}")
internal val qualities = setOf("original", "480", "720", "1080", "hdr10", "hdr10-1080", "rtx", "rtx-1080")

internal fun origin(input: String): String {
    val value = input.trim().trimEnd('/')
    val uri = URI(if ("://" in value) value else "https://$value")
    require(uri.scheme == "https" && uri.host != null && uri.userInfo == null &&
        uri.rawPath.isNullOrEmpty() && uri.rawQuery == null && uri.rawFragment == null &&
        (uri.port == -1 || uri.port in 1..65535))
    return "https://" + uri.host.lowercase() + if (uri.port !in listOf(-1, 443)) ":" + uri.port else ""
}

private fun identifier(value: String) = MessageDigest.getInstance("SHA-256")
    .digest(value.toByteArray()).take(12).joinToString("") { "%02x".format(it) }

internal fun writeRecord(file: File, record: JSONObject) {
    val target = AtomicFile(file)
    val stream = target.startWrite()
    try {
        stream.write(record.toString().toByteArray())
        target.finishWrite(stream)
    } catch (e: Exception) {
        target.failWrite(stream)
        throw e
    }
}

internal fun record(file: File) = runCatching { JSONObject(String(AtomicFile(file).readFully())) }.getOrNull()

// Each server has a separate catalogue and watch history. Only the native side
// holds document grants. The page receives opaque IDs, never filesystem paths.
internal class Library(private val context: Context, val server: String) {
    val folder = File(context.filesDir, "movies/" + identifier(server)).apply { mkdirs() }
    val free get() = folder.usableSpace
    fun file(id: String, extension: String): File {
        require(titleId.matches(id) && extension.matches(Regex("[a-z0-9.-]+")))
        return File(folder, "$id.$extension")
    }
    fun get(id: String) = record(file(id, "json"))
    fun media(id: String): Uri {
        val meta = get(id) ?: error("Download unavailable")
        return if (meta.has("document")) Uri.parse(meta.getString("document"))
            else Uri.fromFile(file(id, "video." + meta.getString("format")))
    }
    fun list(): JSONArray {
        val all = JSONArray()
        for (entry in folder.listFiles().orEmpty()) {
            if(entry.extension=="partial" && titleId.matches(entry.nameWithoutExtension)) {
                val id=entry.nameWithoutExtension
                if(get(id)==null)all.put(JSONObject().put("id",id).put("incomplete",true)
                    .put("title","Incomplete download").put("size",entry.length()))
                continue
            }
            if (entry.extension != "json" || !titleId.matches(entry.nameWithoutExtension)) continue
            val meta = record(entry) ?: continue
            meta.remove("document")
            all.put(meta)
        }
        return all
    }
    fun link(uri: Uri, match: JSONObject? = null): JSONObject {
        require(uri.scheme == "content")
        val resolver = context.contentResolver
        val (name, size) = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)!!.use {
            require(it.moveToFirst())
            it.getString(0) to it.getLong(1)
        }
        val format = name.substringAfterLast('.').lowercase()
        require(format in setOf("mp4","m4v","mkv","webm","avi","mov","wmv"))
        val id = match?.getString("id") ?: identifier(uri.toString())
        require(get(id) == null) { "Already in Downloads" }
        resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val meta = match ?: JSONObject().put("id", id).put("groupId", id).put("kind", "movie")
            .put("title", name.substringBeforeLast('.')).put("localOnly", true)
        meta.put("format", format).put("size", size).put("playable", true)
            .put("downloadedAt", System.currentTimeMillis()).put("document", uri.toString())
            .put("usb", true).put("quality", meta.optString("quality","original"))
        writeRecord(file(id, "json"), meta)
        meta.remove("document")
        return meta
    }
    fun remove(id: String) {
        val meta = get(id)
        if (meta?.has("document") == true) {
            runCatching { context.contentResolver.releasePersistableUriPermission(media(id), Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        }
        // Never delete a file picked from shared storage.
        folder.listFiles()?.filter { it.name.startsWith("$id.") }?.forEach { check(it.delete()) }
    }
}
