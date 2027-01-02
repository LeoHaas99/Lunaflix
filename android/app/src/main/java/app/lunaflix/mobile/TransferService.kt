package app.lunaflix.mobile

import android.app.*
import android.content.Intent
import android.os.IBinder
import android.os.PowerManager
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class TransferService : Service() {
    companion object {
        private const val CHANNEL = "transfers"
        private const val NOTICE = 371
        val states = ConcurrentHashMap<String,String>()
        @Volatile internal var active: Transfer? = null
    }
    private val tasks = Executors.newScheduledThreadPool(2)
    private val manager by lazy { getSystemService(NotificationManager::class.java) }
    override fun onBind(intent: Intent): IBinder? = null

    private fun notice(title: String, status: String, percent: Int?, token: String?): Notification {
        val show = Intent(this,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val n = Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title).setContentText(status).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(PendingIntent.getActivity(this,0,show,PendingIntent.FLAG_IMMUTABLE))
        if (token != null) {
            val stop = Intent(this,TransferService::class.java).setAction("cancel").putExtra("token",token)
            n.setOngoing(true).setProgress(100,percent ?: 0,percent == null)
                .addAction(Notification.Action.Builder(null,"Cancel",
                    PendingIntent.getService(this,1,stop,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build())
        } else n.setAutoCancel(true).setSmallIcon(android.R.drawable.stat_sys_download_done)
        return n.build()
    }

    override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
        val token = intent.getStringExtra("token") ?: return START_NOT_STICKY
        if (intent.action == "cancel") {
            active?.takeIf { it.token == token }?.stop()
            return START_NOT_STICKY
        }
        if (active != null) {
            if (intent.getBooleanExtra("usb",false)) UsbIncoming.pending.getAndSet(null)?.socket?.close()
            if (active?.token != token) states[token] = JSONObject().put("error","Another transfer is running. Retry when it finishes.").toString()
            return START_NOT_STICKY
        }
        manager.createNotificationChannel(NotificationChannel(CHANNEL,"Downloads",NotificationManager.IMPORTANCE_LOW))
        val request = JSONObject(intent.getStringExtra("request")!!)
        val library = Library(this,origin(intent.getStringExtra("base")!!))
        val title = request.getJSONObject("file").getString("title")
        val wire=if(intent.getBooleanExtra("usb",false))UsbIncoming.pending.getAndSet(null) else null
        val transfer = Transfer(library,request,wire) { status,percent,size ->
            states[token] = JSONObject().put("status",status).put("percent",percent).put("size",size).toString()
            manager.notify(NOTICE,notice(title,status,percent,token))
        }
        active = transfer
        startForeground(NOTICE,notice(title,"Connecting to PC",null,token))
        val poll = tasks.scheduleWithFixedDelay({ runCatching { transfer.poll() } },2,2,TimeUnit.SECONDS)
        tasks.execute {
            val lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Lunaflix:transfer")
            val result = JSONObject()
            try {
                lock.acquire(6*60*60*1000L)
                val saved = transfer.run()
                if (saved == null) result.put("cancelled",true) else result.put("saved",saved)
            } catch (e: Exception) {
                val message = when {
                    e.message?.contains("ENOSPC") == true -> "Device storage full. Free space and retry."
                    e is IllegalStateException -> e.message
                    else -> "Download interrupted. Reconnect to your PC and retry."
                }
                result.put("error",message)
            } finally {
                poll.cancel(true)
                if (lock.isHeld) lock.release()
                mainExecutor.execute {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    active = null
                    states[token] = result.toString()
                    if (!result.has("cancelled")) manager.notify(NOTICE+1,notice(title,
                        result.optString("error","Ready to watch offline"),null,null))
                    stopSelf()
                }
            }
        }
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int, fgsType: Int) {
        tasks.shutdownNow()
        stopSelf()
    }
    override fun onDestroy() {
        tasks.shutdownNow()
        super.onDestroy()
    }
}
