package app.lunaflix.mobile

import android.webkit.CookieManager
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CancellationException
import org.json.JSONArray
import org.json.JSONObject

internal class Home(val base: String, private val viewer: String = "") {
    val cookie = CookieManager.getInstance().getCookie(base + "/").orEmpty()

    fun open(path: String, body: JSONObject? = null, timeout: Int = 60000): HttpURLConnection {
        require(path.startsWith("/") && !path.startsWith("//"))
        val c = URL(base + path).openConnection() as HttpURLConnection
        c.instanceFollowRedirects = false
        c.connectTimeout = 14000
        c.readTimeout = timeout
        c.setRequestProperty("Origin", base)
        c.setRequestProperty("Accept-Encoding", "identity")
        if (cookie.isNotEmpty()) c.setRequestProperty("Cookie", cookie)
        if (viewer.isNotEmpty()) c.setRequestProperty("X-Lunaflix-Profile", viewer)
        if (body != null) {
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        return c
    }

    fun json(path: String, body: JSONObject? = null, timeout: Int = 30000): JSONObject {
        val c = open(path, body, timeout)
        try {
            checkResponse(c)
            return JSONObject(c.inputStream.bufferedReader().use { it.readText() })
        } finally { c.disconnect() }
    }
}

internal fun checkResponse(c: HttpURLConnection) {
    when (val code = c.responseCode) {
        200, 206 -> return
        410 -> throw CancellationException()
        401, 403 -> error("Open Lunaflix at home and unlock your library.")
        409, 412, 422 -> error("The PC copy changed. Retry this download.")
        else -> throw IOException("PC returned HTTP $code")
    }
}

internal fun verifyRange(range: String?, start: Long, end: Long, size: Long) =
    start > 0 && size > start && end == size - 1 && range == "bytes $start-$end/$size"

internal fun validatePiece(index: Int, count: Int, offset: Long, size: Long, written: Long, total: Long): Long {
    require(index in 0 until count && size >= 0 && offset >= 0 && offset <= Long.MAX_VALUE - size)
    if (index == count - 1) {
        require(offset == 0L && total > 0 && written == total && size == minOf(65536L, total))
        return total
    }
    require(offset == if (index == 0) (if (total > 0) minOf(65536L, total) else 65536L) else written)
    return offset + size
}

internal class Transfer(
    private val library: Library,
    private val request: JSONObject,
    private val wire: UsbIncoming?,
    private val progress: (String, Int?, Long) -> Unit
) {
    private val file = request.getJSONObject("file")
    val id = file.getString("id")
    val token = request.getString("download")
    val quality = file.getString("quality")
    val title = file.getString("title")
    private val pc = Home(library.server, request.optString("viewer"))
    private val control = "/api/downloads/$token"
    private val video = "/video/$id"
    private val output = library.file(id, "partial")
    private val marker = library.file(id, "resume")
    @Volatile private var cancelled = false
    @Volatile private var current: HttpURLConnection? = null
    private var lastReport = 0L
    init { require(jobId.matches(token) && titleId.matches(id) && quality in qualities) }

    private fun ensureActive() {
        if (cancelled || Thread.currentThread().isInterrupted) throw CancellationException()
    }
    fun stop() {
        cancelled = true
        val stream = current
        Thread {
            if (wire != null) { wire.socket.close();return@Thread }
            stream?.disconnect()
            runCatching { pc.json(control, JSONObject().put("action","cancel"), 5000) }
        }.start()
    }
    fun poll() {
        if (cancelled || wire != null) return
        val state = pc.json(control, timeout = 5000)
        if (state.optString("state") == "cancelled") stop()
        if (state.optString("state") == "preparing") {
            val sent = state.optLong("bytes")
            progress(if (sent == 0L) "Preparing" else "Preparing and downloading · " + mb(sent), state.optInt("percent"), 0)
        }
    }

    private fun mb(bytes: Long) = (bytes / 1000000).toString() + " MB"
    private fun checkSpace(bytes: Long) {
        if (bytes > library.free - 32L * 1024 * 1024) error("Not enough device storage. Free space or choose a smaller download.")
    }
    private fun copy(c: HttpURLConnection, dest: RandomAccessFile, offset: Long, size: Long, total: Long) {
        require(size >= 0)
        checkSpace(size)
        dest.seek(offset)
        c.inputStream.use { input ->
            val buf = ByteArray(256 * 1024)
            var left = size
            while (left > 0) {
                ensureActive()
                val n = input.read(buf, 0, minOf(left,buf.size.toLong()).toInt())
                if (n < 0) throw EOFException("Interrupted download")
                dest.write(buf,0,n)
                left -= n
                if (System.currentTimeMillis() - lastReport > 500) {
                    lastReport = System.currentTimeMillis()
                    val bytes = offset + size - left
                    if (total > 0) progress("Downloading", (100.0 * bytes / total).toInt(), total)
                    else progress("Preparing and downloading · " + mb(bytes), null, 0)
                }
            }
            if (input.read() != -1) throw IOException("Unexpected bytes")
        }
    }

    private fun whole(url: String): Pair<String,Long> {
        val previous = record(marker)
        val size = previous?.optLong("size") ?: 0
        val etag = previous?.optString("etag").orEmpty()
        val offset = if (size > 1 && etag.startsWith('"') && previous?.optString("quality") == quality)
            minOf(output.length(),size-1) else 0L
        val c = pc.open(url)
        current = c
        try {
            if (offset > 0) {
                c.setRequestProperty("Range","bytes=$offset-")
                c.setRequestProperty("If-Range",etag)
            }
            checkResponse(c)
            val length = c.contentLengthLong
            val tag = c.getHeaderField("ETag").orEmpty()
            val start = if (c.responseCode == 206) offset else 0L
            val total = start + length
            val format = when (c.contentType?.substringBefore(';')) {
                "video/mp4" -> "mp4"
                "video/x-m4v" -> "m4v"
                "video/webm" -> "webm"
                "video/x-matroska" -> "mkv"
                "video/quicktime" -> "mov"
                "video/x-msvideo" -> "avi"
                "video/x-ms-wmv" -> "wmv"
                else -> error("Unsupported video response")
            }
            require(length > 0 && total > 0)
            if (c.responseCode == 206) {
                require(total == size && tag == etag && format == previous?.optString("format") &&
                    verifyRange(c.getHeaderField("Content-Range"),start,total-1,size))
            }
            RandomAccessFile(output,"rw").use { dest ->
                dest.setLength(start)
                writeRecord(marker, JSONObject().put("size",total).put("etag",tag)
                    .put("format",format).put("quality",quality))
                copy(c,dest,start,length,total)
                dest.fd.sync()
            }
            return format to total
        } finally { c.disconnect(); current = null }
    }

    // The server reserves the first block until the MP4 length and index are final.
    private fun pieces(url: String, plan: JSONObject): Pair<String,Long> {
        val count = plan.getInt("parts")
        val tag = plan.getString("etag")
        require(count in 3..241 && tag.matches(Regex("\"[0-9a-f]{32}\"")))
        val previous = record(marker)
        var first = 0
        var bytes = 0L
        if (previous?.optString("etag") == tag && previous.has("next") && previous.optLong("bytes") <= output.length()) {
            first = previous.getInt("next")
            bytes = previous.getLong("bytes")
        }
        require(first in 0 until count && bytes >= 0)
        RandomAccessFile(output,"rw").use { dest ->
            dest.setLength(bytes)
            for (i in first until count) {
                ensureActive()
                val c = pc.open("$url&piece=$i",timeout=180000)
                current = c
                try {
                    c.setRequestProperty("If-Match",tag)
                    checkResponse(c)
                    require(c.responseCode == 200 && c.getHeaderField("ETag") == tag)
                    val start = c.getHeaderField("X-Video-Offset").toLong()
                    val total = c.getHeaderField("X-Video-Size")?.toLong() ?: 0
                    val length = c.contentLengthLong
                    val next = validatePiece(i,count,start,length,bytes,total)
                    copy(c,dest,start,length,total)
                    dest.fd.sync()
                    bytes = next
                    if (i < count-1) writeRecord(marker,JSONObject().put("etag",tag).put("next",i+1).put("bytes",bytes))
                } finally { c.disconnect(); current = null }
            }
        }
        return "mp4" to bytes
    }

    private fun receive(): Pair<String,Long> {
        if (wire != null) {
            check(!output.exists()) { "Remove the unfinished copy in Downloads first." }
            val size=file.getLong("size")
            checkSpace(size)
            try { wire.copy(output, progress) }
            catch(e:Exception){ output.delete();throw e }
            return file.getString("format") to size
        }
        if (quality == "original") return whole("$video?original=1&download=$token")
        val url = "$video?prepared=1&quality=$quality&download=$token"
        val args = JSONObject().put("download",token).put("quality",quality).put("hevc",false)
            .put("audio",request.opt("audio")).put("supportedAudio",request.optJSONArray("supportedAudio") ?: JSONArray())
            .put("progressive",true).put("retry",true)
        while (true) {
            ensureActive()
            val r = pc.json(video,args)
            args.put("retry",false)
            if (!r.isNull("audioLanguage")) file.put("audioLanguage",r.getString("audioLanguage"))
            when (r.getString("state")) {
                "ready" -> return whole(url)
                "pending" -> {
                    r.optJSONObject("layout")?.let { return pieces(url,it) }
                    progress("Preparing",r.optInt("percent"),0)
                }
                "busy" -> progress("Waiting for PC",null,0)
                "cancelled" -> throw CancellationException()
                else -> error("PC could not prepare this quality. Try another format.")
            }
            Thread.sleep(1600)
        }
    }

    private fun captions() {
        val tracks = pc.json("/subtitles/$id").optJSONArray("tracks") ?: return
        val stored = JSONArray()
        for (i in 0 until minOf(tracks.length(),32)) {
            val t = tracks.getJSONObject(i)
            val track = t.getString("id")
            if (!titleId.matches(track) || t.optBoolean("overlay")) continue
            ensureActive()
            val dest = library.file(id, "$track.vtt")
            val c = pc.open("/subtitles/$id/$track.vtt")
            current = c
            try {
                checkResponse(c)
                c.inputStream.use { input -> dest.outputStream().use { input.copyTo(it) } }
                stored.put(t)
            } finally { c.disconnect(); current = null }
        }
        file.put("tracks",stored).put("subtitles",JSONObject().put("count",stored.length()))
    }

    fun run(): JSONObject? {
        try {
            library.get(id)?.let { return it }
            val (format, size) = receive()
            ensureActive()
            require(size > 0 && output.length() == size)
            if(wire==null) {
                progress("Saving subtitles",null,size)
                runCatching { captions() }
            }
            ensureActive()
            file.put("size",size).put("format",format).put("playable",true).put("downloadedAt",System.currentTimeMillis())
            val dest = library.file(id,"video.$format")
            check(output.renameTo(dest)) { "Could not finalize video" }
            try { writeRecord(library.file(id,"json"),file) }
            catch (e: Exception) { dest.renameTo(output); throw e }
            marker.delete()
            runCatching { wire?.socket?.getOutputStream()?.write(1) }
            return file
        } catch (e: Exception) {
            if (cancelled || e is CancellationException) {
                if (library.get(id) == null) library.remove(id)
                return null
            }
            throw e
        } finally {
            if (wire!=null) wire.socket.close()
            else runCatching { pc.json(control,JSONObject().put("action",if (cancelled) "cancel" else "finish"),4500) }
        }
    }
}
