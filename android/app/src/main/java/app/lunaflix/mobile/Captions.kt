package app.lunaflix.mobile

import java.io.DataInputStream
import java.io.InputStream
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

// A generation is published only after every WebVTT file has been verified.
// An interrupted refresh leaves the previous tracks and the video untouched.
internal fun Library.readCaptions(file: JSONObject, input: InputStream, bytes: Long, incomplete: Boolean = false) {
    val id = file.getString("id")
    val reader = DataInputStream(input)
    require(bytes in 6..(33L * 1024 * 1024))
    val length = reader.readInt()
    require(length in 2..524288 && length + 4 <= bytes)
    val index = JSONArray(String(ByteArray(length).also { reader.readFully(it) }, Charsets.UTF_8))
    require(index.length() <= 64)
    val generation = UUID.randomUUID().toString().replace("-", "")
    val saved = JSONArray()
    val tracks = mutableSetOf<String>()
    var total = 0L
    try {
        for (n in 0 until index.length()) {
            val entry = index.getJSONObject(n)
            val key = entry.getString("id")
            val size = entry.getInt("size")
            require(titleId.matches(key) && tracks.add(key) && !entry.optBoolean("overlay"))
            require(size in 6..(5 * 1024 * 1024) && total + size <= bytes - length - 4)
            val data = ByteArray(size).also { reader.readFully(it) }
            require(String(data,0,6,Charsets.UTF_8) == "WEBVTT")
            file(id, "$generation.$key.vtt").writeBytes(data)
            total += size
            saved.put(JSONObject().put("id",key).put("label",entry.optString("label").take(180))
                .put("language",entry.optString("language").take(16)).put("generation",generation))
        }
        require(total + length + 4 == bytes)
        file.put("tracks",saved).put("subtitles", JSONObject().put("size",total)
            .put("count",saved.length()).put("incomplete",incomplete))
    } catch (e:Exception) {
        for (key in tracks) file(id,"$generation.$key.vtt").delete()
        throw e
    }
}

internal fun Library.fetchCaptions(file: JSONObject, home: Home, refresh: Boolean = false) {
    val id = file.getString("id")
    require(titleId.matches(id))
    val c = home.open("/subtitles/$id/offline?text=1",timeout=180000)
    try {
        val etag = file.optJSONObject("subtitles")?.optString("etag").orEmpty()
        if (etag.isNotEmpty()) c.setRequestProperty("If-None-Match",etag)
        if (c.responseCode == 304) return
        checkResponse(c)
        val partial = c.getHeaderField("X-Subtitle-Incomplete") == "1"
        check(!refresh || !partial) { "Some subtitles are unavailable." }
        c.inputStream.use { readCaptions(file,it,c.contentLengthLong,partial) }
        c.getHeaderField("ETag")?.let { file.getJSONObject("subtitles").put("etag",it) }
    } finally { c.disconnect() }
}

internal fun Library.refreshCaptions(id: String): JSONObject {
    val movie = get(id) ?: error("Missing download")
    require(!movie.has("document"))
    val old = movie.optJSONArray("tracks")
    fetchCaptions(movie,Home(server),true)
    if (old !== movie.optJSONArray("tracks")) {
        check(get(id)?.getLong("downloadedAt") == movie.getLong("downloadedAt"))
        writeRecord(file(id,"json"),movie)
        for (i in 0 until (old?.length() ?: 0)) {
            val previous = old!!.getJSONObject(i)
            val prefix = previous.optString("generation").takeIf { jobId.matches(it) }?.plus(".").orEmpty()
            val key = previous.optString("id")
            if (titleId.matches(key)) file(id,"$prefix$key.vtt").delete()
        }
    }
    return JSONObject().put("tracks",movie.getJSONArray("tracks")).put("subtitles",movie.getJSONObject("subtitles"))
}
