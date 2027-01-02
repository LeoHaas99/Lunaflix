package app.lunaflix.mobile

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.*
import androidx.annotation.OptIn
import androidx.media3.common.*
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import java.io.File
import org.json.JSONObject

@OptIn(UnstableApi::class)
internal class Cinema(
    private val activity:Activity,
    private val library:Library,
    private val args:JSONObject,
    private val callback:(JSONObject)->Unit,
    private val pip:()->Unit,
    private val dismiss:()->Unit
) {
    private val handler = Handler(Looper.getMainLooper())
    private val offline = args.optBoolean("offline")
    val id = args.getString("id").also { require(titleId.matches(it)) }
    private val token = args.optString("token")
    private val quality = args.getString("quality")
    private val initial = args.optDouble("resume",0.0)
    private val density = activity.resources.displayMetrics.density
    private fun dp(value:Int) = (value*density).toInt()
    private val controls=LinearLayout(activity)
    private val subtitle=TextView(activity)
    private val surface=PlayerView(activity)
    val view = FrameLayout(activity)
    private val http = DefaultHttpDataSource.Factory().setConnectTimeoutMs(16000).setReadTimeoutMs(90000)
        .setDefaultRequestProperties(mapOf("Origin" to library.server, "Cookie" to Home(library.server).cookie))
    private val engine = ExoPlayer.Builder(activity)
        .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(activity,http)))
        .setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000)
        .setAudioAttributes(AudioAttributes.DEFAULT,true).setHandleAudioBecomingNoisy(true).build()
    private var pipMode=false
    private var closed=false
    private var errorDialog:AlertDialog?=null
    val playing get()=engine.isPlaying
    private val labels=linkedMapOf("auto" to "Auto","480" to "480p","720" to "720p","1080" to "1080p",
        "hdr10-1080" to "1080p HDR10","hdr10" to "HDR10","rtx-1080" to "1080p RTX HDR","rtx" to "RTX HDR · 4K","original" to "Original")
    private fun button(text:String, action:()->Unit) {
        controls.addView(Button(activity,null,android.R.attr.borderlessButtonStyle).apply {
            this.text=text
            textSize=14f
            isAllCaps=false
            setTextColor(Color.WHITE)
            minWidth=0
            minimumWidth=dp(48)
            setOnClickListener { action() }
        },LinearLayout.LayoutParams(-2,dp(52)))
    }
    private fun emit(action:String,value:Any?=null) {
        if(closed)return
        val end=engine.playbackState==Player.STATE_ENDED
        val position=if(engine.playbackState==Player.STATE_IDLE && engine.currentPosition<=0)initial else engine.currentPosition/1000.0
        callback(JSONObject().put("serial",args.getInt("serial")).put("action",action).put("value",value)
            .put("position",position).put("ended",end).put("duration",maxOf(0L,engine.duration)/1000.0))
    }
    private val tick=object:Runnable{
        override fun run() {
            if(playing)emit("progress")
            handler.postDelayed(this,12000)
        }
    }

    fun start(){
        val uri = when {
            offline -> library.media(id)
            token.isNotEmpty() -> {
                require(jobId.matches(token))
                Uri.parse(library.server+"/stream/$token/index.m3u8")
            }
            else -> Uri.parse(library.server+"/video/$id?original=1")
        }
        val texts=mutableListOf<MediaItem.SubtitleConfiguration>()
        val tracks=args.optJSONArray("tracks")
        for (i in 0 until (tracks?.length() ?: 0)){
            val t=tracks!!.getJSONObject(i)
            val key=t.getString("id")
            if(!titleId.matches(key)||t.optBoolean("overlay"))continue
            val generation=t.optString("generation").takeIf { jobId.matches(it) }?.plus(".").orEmpty()
            val path=if(offline) Uri.fromFile(library.file(id,"$generation$key.vtt"))
                else Uri.parse(library.server+"/subtitles/$id/$key.vtt")
            texts+=MediaItem.SubtitleConfiguration.Builder(path).setMimeType(MimeTypes.TEXT_VTT)
                .setLabel(t.optString("label")).setLanguage(t.optString("language"))
                .setSelectionFlags(if(key==args.optString("subtitle"))C.SELECTION_FLAG_DEFAULT else 0).build()
        }
        view.setBackgroundColor(Color.BLACK)
        surface.player=engine
        surface.setShowBuffering(PlayerView.SHOW_BUFFERING_ALWAYS)
        surface.setShowSubtitleButton(true)
        surface.setShowNextButton(false)
        surface.setShowPreviousButton(false)
        surface.subtitleView?.setFractionalTextSize(when(args.optString("captions")){
            "small" -> .039f
            "large" -> .069f
            else -> .052f
        })
        view.addView(surface,FrameLayout.LayoutParams(-1,-1))
        controls.apply {
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(8),dp(10),dp(8),dp(8))
            setBackgroundColor(0xb0090e17.toInt())
        }
        view.addView(controls,FrameLayout.LayoutParams(-1,-2,Gravity.TOP))
        button("‹ Back"){finish()}
        val heading=LinearLayout(activity).apply { orientation=LinearLayout.VERTICAL }
        heading.addView(TextView(activity).apply {
            text=listOf(args.getString("title"),args.optString("episode")).filter {it.isNotEmpty()}.joinToString("  ·  ")
            setTextColor(Color.WHITE);textSize=16f;setSingleLine(true);ellipsize=android.text.TextUtils.TruncateAt.END
        })
        subtitle.apply { setTextColor(0xffc4cedc.toInt());textSize=12f;setSingleLine(true);text=labels[quality] }
        heading.addView(subtitle)
        controls.addView(heading,LinearLayout.LayoutParams(0,-2,1f))
        if(args.optBoolean("next"))button("Next"){emit("next")}
        button("Options"){options()}
        surface.setControllerVisibilityListener(PlayerView.ControllerVisibilityListener {
            controls.visibility=if(pipMode)View.GONE else it
        })
        engine.addListener(object:Player.Listener{
            override fun onIsPlayingChanged(isPlaying:Boolean){
                view.keepScreenOn=isPlaying
                if(engine.duration>0)emit("progress")
            }
            override fun onPlaybackStateChanged(state:Int){
                if(state==Player.STATE_ENDED)emit("progress")
            }
            override fun onTracksChanged(tracks:Tracks){
                val info=engine.videoFormat
                val hdr=info?.colorInfo?.colorTransfer==C.COLOR_TRANSFER_ST2084
                subtitle.text=listOfNotNull(labels[quality],info?.takeIf {it.width>0}?.let{"${it.width} × ${it.height}"},
                    if(hdr)"PQ" else null,engine.audioFormat?.sampleMimeType?.substringAfter('/')?.uppercase()).joinToString(" · ")
            }
            override fun onPlayerError(error:PlaybackException){
                if(closed)return
                errorDialog=AlertDialog.Builder(activity).setTitle("Playback interrupted")
                    .setMessage(if(offline)"Check the file is still available and your device supports its format." else "Check home Wi-Fi or try a compatible stream.")
                    .setNegativeButton("Back"){_,_->finish()}
                    .setPositiveButton("Retry"){_,_->engine.prepare();engine.play()}
                    .apply { if(!offline) setNeutralButton("1080p"){_,_->emit("quality","1080")} }
                    .show()
            }
        })
        engine.setMediaItem(MediaItem.Builder().setUri(uri).setSubtitleConfigurations(texts).build(),(initial*1000).toLong())
        engine.prepare()
        engine.play()
        handler.postDelayed(tick,12000)
    }

    private fun options(){
        val items=linkedMapOf<String,()->Unit>()
        if(!offline && args.optBoolean("conversion")){
            items["Streaming quality"]={
                val choices=labels.filterKeys { when(it) {
                    "rtx" -> args.optBoolean("rtx")
                    "rtx-1080" -> args.optBoolean("rtx1080")
                    "hdr10","hdr10-1080" -> args.optBoolean("hdr")
                    else -> true
                } }
                AlertDialog.Builder(activity).setTitle("Streaming quality").setItems(choices.values.toTypedArray()){_,i->
                    emit("quality",choices.keys.elementAt(i))
                }.show()
            }
            val audio=args.optJSONArray("audios")
            if(audio!=null && audio.length()>1)items["Audio language"]={
                AlertDialog.Builder(activity).setTitle("Audio language")
                    .setItems(Array(audio.length()){audio.getJSONObject(it).getString("name")}){_,i->emit("audio",i)}.show()
            }
            if(quality.startsWith("rtx")||quality.startsWith("hdr"))items["Use stereo audio"]={emit("stereo")}
        }
        items["Picture in picture"]=pip
        items["Playback details"]={
            val video=engine.videoFormat
            val audio=engine.audioFormat
            val transfer=when(video?.colorInfo?.colorTransfer){
                C.COLOR_TRANSFER_ST2084 -> "HDR · PQ"
                C.COLOR_TRANSFER_HLG -> "HDR · HLG"
                else -> "SDR or unknown"
            }
            val details=listOfNotNull(labels[quality],video?.let{"${it.width} × ${it.height} · ${it.sampleMimeType}"},
                transfer,audio?.let{"${it.sampleMimeType} · ${it.channelCount} channels"},if(offline)"Offline" else "Home PC")
            AlertDialog.Builder(activity).setTitle("Playback details").setMessage(details.joinToString("\n")).setPositiveButton("Done",null).show()
        }
        AlertDialog.Builder(activity).setItems(items.keys.toTypedArray()){_,i->items.values.elementAt(i)()}.show()
    }
    fun inPip(value:Boolean){
        pipMode=value
        surface.useController=!value
        if(value)controls.visibility=View.GONE else surface.showController()
    }
    fun finish(){emit("close");dismiss()}
    fun pause(){engine.pause()}
    fun release(){
        closed=true
        errorDialog?.dismiss()
        handler.removeCallbacksAndMessages(null)
        surface.player=null
        engine.release()
    }
}
