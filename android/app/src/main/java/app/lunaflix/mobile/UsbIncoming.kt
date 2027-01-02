package app.lunaflix.mobile

import java.io.DataInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject

// ADB reverses a single ephemeral loopback port to the desktop. The start
// intent never supplies a path or URL. Acceptance is required on the device.
internal class UsbIncoming private constructor(val socket:Socket,val meta:JSONObject,
    val captionBytes:Long,val captionCount:Int,val incomplete:Boolean) {
    companion object {
        val pending=AtomicReference<UsbIncoming?>()
        private val ticket=Regex("([0-9]{1,5})-([0-9a-f]{48})")
        private val formats=setOf("mp4","m4v","webm","mkv","mov","avi","wmv")
        fun receive(value:String):UsbIncoming {
            val (port,nonce)=ticket.matchEntire(value)?.destructured ?: error("Invalid USB request")
            require(port.toInt() in 1024..65535)
            val socket=Socket()
            try {
                socket.connect(InetSocketAddress("127.0.0.1",port.toInt()),8000)
                socket.soTimeout=15000
                socket.getOutputStream().write((nonce+"\n").toByteArray())
                val input=DataInputStream(socket.getInputStream())
                val length=input.readInt()
                require(length in 1..16384)
                val bytes=ByteArray(length)
                input.readFully(bytes)
                val data=JSONObject(String(bytes,Charsets.UTF_8))
                require(titleId.matches(data.getString("id")) && titleId.matches(data.getString("groupId")))
                require(data.getString("quality") in qualities && data.getString("format") in formats)
                require(data.getString("kind") in listOf("movie","series") && data.getLong("size")>0)
                require(data.getString("title").length in 1..512)
                val meta=JSONObject()
                for (key in listOf("id","groupId","title","quality","format","size","kind","year","season","episode","episodeTitle","duration","audioLanguage","edition"))
                    if(!data.isNull(key))meta.put(key,data.get(key))
                val text=data.optLong("captionBytes",0)
                require(text in 0..(33L*1024*1024))
                return UsbIncoming(socket,meta,text,data.optInt("captionCount",0),data.optBoolean("incomplete"))
            }catch(e:Exception){socket.close();throw e}
        }
    }

    fun copy(file:File, progress:(String,Int?,Long)->Unit) {
        val size=meta.getLong("size")
        var left=size
        val buf=ByteArray(256*1024)
        socket.soTimeout=60000
        val input=socket.getInputStream()
        var last=0L
        socket.getOutputStream().write(if(captionBytes>0)3 else 2)
        FileOutputStream(file).use { out ->
            while(left>0){
                val n=input.read(buf,0,minOf(left,buf.size.toLong()).toInt())
                check(n>0){"USB disconnected. Reconnect and retry."}
                out.write(buf,0,n)
                left-=n
                if(System.currentTimeMillis()-last>400){
                    progress("Receiving via USB",(100.0*(size-left)/size).toInt(),size)
                    last=System.currentTimeMillis()
                }
            }
            out.fd.sync()
        }
    }
}
