package app.lunaflix.mobile

import android.Manifest
import android.app.AlertDialog
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.media.MediaCodecList
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.*
import android.text.InputType
import android.util.Rational
import android.view.*
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private companion object {
        val startupCheck = java.util.concurrent.atomic.AtomicBoolean()
    }
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var container: FrameLayout
    private lateinit var web: WebView
    private lateinit var library: Library
    private var player: Cinema? = null
    @Volatile private var syncing:String?=null
    private val settings by lazy { getSharedPreferences("home", MODE_PRIVATE) }
    private val defaultHost by lazy { runCatching {
        assets.open("home.txt").bufferedReader().use { origin(it.readText()) }
    }.getOrDefault("https://lunaflix.local") }

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
    private val picker = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { picked ->
        val local = library
        io.execute {
            for (uri in picked.distinct()) {
                runCatching {
                    val data = local.link(uri)
                    runOnUiThread { if (library === local) js("window.lunaApp.onImport($data)") }
                }.onFailure { message("Couldn’t link this file. Choose a local video that isn’t in Downloads.") }
            }
        }
    }
    private var exporting: String? = null
    private val export = registerForActivityResult(ActivityResultContracts.CreateDocument("video/*")) { uri ->
        val id = exporting ?: return@registerForActivityResult
        val local = library
        if (uri != null) io.execute {
            runCatching {
                contentResolver.openInputStream(local.media(id))!!.use { input ->
                    contentResolver.openOutputStream(uri,"w")!!.use { input.copyTo(it,256*1024) }
                }
            }.onSuccess { message("Saved to Files") }.onFailure { message("Couldn’t save a copy. Check storage.") }
        }
    }

    private fun message(text: String) = runOnUiThread { Toast.makeText(this,text,Toast.LENGTH_LONG).show() }
    private fun js(script: String) { if (!isDestroyed) web.evaluateJavascript(script,null) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val base = settings.getString("origin",null) ?: defaultHost
        library = Library(applicationContext, base)
        container = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        setContentView(container)
        web = WebView(this)
        container.addView(web,FrameLayout.LayoutParams(-1,-1))
        var keyboard=false
        ViewCompat.setOnApplyWindowInsetsListener(container) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            val visible=insets.isVisible(WindowInsetsCompat.Type.ime())
            if(visible!=keyboard){
                keyboard=visible
                js("document.documentElement?.classList.toggle('ime-open', $visible)")
            }
            web.layoutParams = (web.layoutParams as FrameLayout.LayoutParams).apply {
                setMargins(bars.left,bars.top,bars.right,bars.bottom)
            }
            insets
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web.setBackgroundColor(Color.rgb(3,6,12))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowContentAccess = false
            allowFileAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
        }
        web.webChromeClient = WebChromeClient()
        web.webViewClient = Shell(base)
        web.addJavascriptInterface(Bridge(),"Lunaflix")
        web.loadUrl("$base/")
        incoming(intent)
        onBackPressedDispatcher.addCallback(this,object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val cinema=player
                if(cinema != null) cinema.finish() else web.evaluateJavascript("window.lunaApp?.back()") {
                    if (it != "true") moveTaskToBack(true)
                }
            }
        })
    }

    override fun onNewIntent(intent:Intent) {
        super.onNewIntent(intent)
        incoming(intent)
    }
    private fun incoming(intent:Intent) {
        val value=intent.getStringExtra("lunaflixUsb") ?: return
        intent.removeExtra("lunaflixUsb")
        val local=library
        io.execute {
            val incoming=runCatching { UsbIncoming.receive(value) }.getOrElse {
                message("Couldn’t connect to the PC over USB.")
                return@execute
            }
            val file=incoming.meta
            val id=file.getString("id")
            val size=file.getLong("size")
            runOnUiThread {
                val issue=when{
                    isDestroyed || local!==library -> "Open the app and retry."
                    local.get(id)!=null -> "Already in Downloads. Remove that copy to change quality."
                    local.file(id,"partial").exists() -> "An unfinished copy already exists. Check Downloads."
                    size>local.free-32L*1024*1024-incoming.captionBytes -> "Not enough free device storage."
                    TransferService.active!=null -> "Finish the current transfer first."
                    else -> null
                }
                if(issue!=null){ incoming.socket.close();message(issue);return@runOnUiThread }
                var accepted=false
                val quality=when(val value=file.getString("quality")){
                    "original" -> "Original"
                    "hdr10" -> "Full resolution HDR10"
                    "hdr10-1080" -> "1080p HDR10"
                    "rtx" -> "RTX HDR · Up to 4K"
                    "rtx-1080" -> "1080p RTX HDR"
                    else -> value+"p"
                }
                val episode=if(file.optString("kind")=="series") " · S${file.optInt("season")} E${file.optInt("episode")}" else ""
                val tracks=if(incoming.captionCount>0) "\nSubtitle tracks · "+incoming.captionCount else ""
                val text=file.getString("title")+episode+"\n"+quality+" · "+"%.2f GB".format(size/1e9)+tracks
                val dialog=AlertDialog.Builder(this).setTitle("Receive from PC over USB?")
                    .setMessage(text).setNegativeButton("Decline",null)
                    .setPositiveButton("Save to Downloads"){_,_->
                        if(TransferService.active!=null || local!==library || !UsbIncoming.pending.compareAndSet(null,incoming)){
                            message("Reopen Downloads and retry the USB transfer.")
                            return@setPositiveButton
                        }
                        val token=java.util.UUID.randomUUID().toString().replace("-","")
                        val request=JSONObject().put("file",file).put("download",token)
                        TransferService.states[token]="""{"status":"Receiving via USB"}"""
                        try{
                            startForegroundService(Intent(this,TransferService::class.java)
                                .putExtra("request",request.toString()).putExtra("token",token)
                                .putExtra("base",library.server).putExtra("usb",true))
                            accepted=true
                            watchUsb(token,file.getString("title"))
                        }catch(e:Exception){
                            UsbIncoming.pending.compareAndSet(incoming,null)
                            message("USB transfer could not start.")
                        }
                    }.show()
                dialog.setOnDismissListener { if(!accepted)incoming.socket.close() }
                web.postDelayed({if(dialog.isShowing)dialog.dismiss()},80000)
            }
        }
    }
    private fun watchUsb(token:String,title:String) {
        if(isDestroyed)return
        val state=TransferService.states[token] ?: return
        val event=JSONObject(state).put("title",title)
        web.evaluateJavascript("window.lunaApp?.usb?.('$token',$event)") { ready ->
            if(event.has("status")||ready!="true") web.postDelayed({watchUsb(token,title)},500)
            else TransferService.states.remove(token)
        }
    }

    // Scripts and markup always come from the signed APK, including offline.
    // The site receives only its API traffic. No cross-origin top-level pages,
    // frames, remote scripts, file URLs or relaxed TLS verification.
    private inner class Shell(private val base: String) : WebViewClient() {
        private val paths = assets.list("mobile").orEmpty().toSet()
        private val policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' blob: data: https://image.tmdb.org; connect-src 'self'; media-src 'self' blob:; " +
            "frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; font-src 'self'"
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        private fun blocked() = WebResourceResponse("text/plain","UTF-8",403,"Blocked",emptyMap(),ByteArrayInputStream(byteArrayOf()))
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (!request.isForMainFrame && url.scheme == "https" && url.host == "image.tmdb.org" && request.method == "GET") return null
            if (url.scheme + "://" + url.encodedAuthority != base) return blocked()
            val path = url.encodedPath ?: return blocked()
            if (request.isForMainFrame && path != "/") return blocked()
            val name = when(path) {
                "/" -> "phone.html"
                "/lunaflix-logo.png" -> "icon-192.png"
                else -> path.drop(1)
            }
            if (name == "android.js" || name in paths) {
                val mime = when(name.substringAfterLast('.')) {
                    "js" -> "text/javascript"
                    "css" -> "text/css"
                    "png" -> "image/png"
                    "svg" -> "image/svg+xml"
                    "html" -> "text/html"
                    else -> "application/json"
                }
                val bytes = when(name) {
                    "phone.html" -> assets.open("mobile/phone.html").bufferedReader().use { it.readText() }
                        .replace("<head>","<head><script src=\"/android.js\"></script>").byteInputStream()
                    "android.js" -> assets.open(name)
                    else -> assets.open("mobile/$name")
                }
                return WebResourceResponse(mime,if(mime=="image/png") null else "UTF-8",200,"OK",
                    mapOf("Content-Security-Policy" to policy,"Cache-Control" to "no-store","X-Content-Type-Options" to "nosniff"),bytes)
            }
            return if (path.substringBeforeLast('/',path).isNotEmpty() &&
                Regex("^/(api|artwork|episode-preview|subtitles|stream|video)/").containsMatchIn(path)) null else blocked()
        }
    }

    private fun configureHost() {
        if (TransferService.active!=null) { message("Finish your download before switching PCs.");return }
        val field = EditText(this).apply {
            setText(library.server)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
        }
        val dialog = AlertDialog.Builder(this).setTitle("Home PC")
            .setMessage("Enter the HTTPS address shown in Settings → Phone access. Downloads are kept separately for each PC address.")
            .setView(field).setNegativeButton("Cancel",null)
            .setNeutralButton("Default") { _,_ -> settings.edit().remove("origin").apply();recreate() }
            .setPositiveButton("Connect",null).show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val base=runCatching { origin(field.text.toString()) }.getOrNull()
            if(base==null) field.error="Enter a valid HTTPS address" else {
                settings.edit().putString("origin",base).apply()
                dialog.dismiss()
                recreate()
            }
        }
    }

    private inner class Bridge {
        @JavascriptInterface fun free() = library.free.toDouble()
        @JavascriptInterface fun capacity() = library.folder.totalSpace.toDouble()
        @JavascriptInterface fun checkOnLaunch():Boolean {
            if(!startupCheck.compareAndSet(false,true))return false
            val manager=getSystemService(ConnectivityManager::class.java)
            val network=manager.getNetworkCapabilities(manager.activeNetwork) ?: return false
            return network.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        }
        @JavascriptInterface fun saved() = library.list().toString()
        @JavascriptInterface fun pick() = runOnUiThread { picker.launch(arrayOf("video/*","application/x-matroska")) }
        @JavascriptInterface fun configure() = runOnUiThread { configureHost() }
        @JavascriptInterface fun update() = runOnUiThread {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(library.server+"/api/android/apk"))) }
                .onFailure { message("Open Phone settings in your browser to get the APK.") }
        }
        @JavascriptInterface fun exportFile(id: String) = runOnUiThread {
            val info=library.get(id) ?: return@runOnUiThread
            exporting=id
            export.launch(info.getString("title").replace('/','-') + "." + info.getString("format"))
        }
        @JavascriptInterface fun remove(id: String): Boolean {
            if (!titleId.matches(id) || id==TransferService.active?.id || id==player?.id || id==syncing) return false
            return runCatching { library.remove(id);true }.getOrDefault(false)
        }
        @JavascriptInterface fun subtitles(id:String):Boolean {
            if(!titleId.matches(id)||syncing!=null||id==TransferService.active?.id||id==player?.id)return false
            val local=library
            syncing=id
            io.execute {
                val result=runCatching { local.refreshCaptions(id) }.getOrNull()
                syncing=null
                runOnUiThread { js("window.lunaApp?.synced?.('$id',$result)") }
            }
            return true
        }
        @JavascriptInterface fun capabilities(): String {
            val hdr = windowManager.defaultDisplay.hdrCapabilities.supportedHdrTypes
            val codecs=MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filterNot {it.isEncoder}
                .flatMap { it.supportedTypes.toList() }.toSet()
            val audio=mapOf("audio/eac3" to "eac3","audio/ac3" to "ac3","audio/true-hd" to "truehd",
                "audio/flac" to "flac","audio/opus" to "opus","audio/mpeg" to "mp3","audio/vnd.dts" to "dts")
            return JSONObject().put("audio",JSONArray(audio.filterKeys { it in codecs }.values))
                .put("hdr",Display.HdrCapabilities.HDR_TYPE_HDR10 in hdr && "video/hevc" in codecs)
                .put("dv",Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION in hdr && "video/dolby-vision" in codecs)
                .put("version",BuildConfig.VERSION_NAME).put("code",BuildConfig.VERSION_CODE).toString()
        }
        @JavascriptInterface fun play(raw: String) = runOnUiThread {
            closePlayer()
            runCatching {
                val movie=Cinema(this@MainActivity,library,JSONObject(raw),{ event ->
                    js("window.lunaApp.event($event)")
                }, { pictureInPicture() }, { closePlayer() })
                player=movie
                container.addView(movie.view,FrameLayout.LayoutParams(-1,-1))
                WindowInsetsControllerCompat(window,container).apply {
                    systemBarsBehavior=WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.systemBars())
                }
                movie.start()
            }.onFailure {
                closePlayer()
                message("This copy couldn’t be opened. Check the file or choose a different quality.")
                js("window.lunaApp.event("+JSONObject().put("action","close").put("serial",JSONObject(raw).optInt("serial"))+")")
            }
        }
        @JavascriptInterface fun stop() = runOnUiThread { closePlayer() }
        @JavascriptInterface fun start(raw: String) {
            val token=JSONObject(raw).getString("download")
            require(jobId.matches(token))
            if(TransferService.active?.token==token) return
            TransferService.states[token] = """{"status":"Starting download"}"""
            runOnUiThread {
                try {
                    startForegroundService(Intent(this@MainActivity,TransferService::class.java)
                        .putExtra("request",raw).putExtra("token",token).putExtra("base",library.server))
                    if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
                        askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                } catch(e:Exception) {
                    TransferService.states[token]="""{"error":"Open Lunaflix and retry this download."}"""
                }
            }
        }
        @JavascriptInterface fun cancel(token: String) {
            TransferService.active?.takeIf { it.token==token }?.stop()
        }
        @JavascriptInterface fun status(token: String) = TransferService.states[token] ?: """{"error":"Reopen Downloads and retry."}"""
        @JavascriptInterface fun consumed(token: String) { TransferService.states.remove(token) }
    }

    private fun pictureInPicture() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return
        runCatching { enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(16,9)).build()) }
    }
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (player?.playing==true) pictureInPicture()
    }
    override fun onPictureInPictureModeChanged(pip: Boolean, config: Configuration) {
        super.onPictureInPictureModeChanged(pip,config)
        player?.inPip(pip)
    }
    private fun closePlayer() {
        val current = player ?: return
        player=null
        container.removeView(current.view)
        current.release()
        WindowInsetsControllerCompat(window,container).show(WindowInsetsCompat.Type.systemBars())
    }
    override fun onStop() {
        if(!isInPictureInPictureMode) player?.pause()
        super.onStop()
    }
    override fun onDestroy() {
        closePlayer()
        container.removeAllViews()
        web.removeJavascriptInterface("Lunaflix")
        web.destroy()
        io.shutdown()
        super.onDestroy()
    }
}
