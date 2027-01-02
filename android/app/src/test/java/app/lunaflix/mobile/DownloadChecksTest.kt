package app.lunaflix.mobile

import org.junit.Assert.*
import org.junit.Test

class DownloadChecksTest {
    @Test fun serverAddress() {
        assertEquals("https://lunaflix.local", origin("Lunaflix.local/"))
        assertEquals("https://127.0.0.1:8443", origin("https://127.0.0.1:8443"))
        for (bad in listOf("http://pc", "https://name:password@pc", "pc/path", "https://pc?other", "file:///etc")) {
            assertThrows(Exception::class.java) { origin(bad) }
        }
    }
    @Test fun largeFileOffsets() {
        val length=11009350156L
        assertTrue(verifyRange("bytes 5000000000-11009350155/11009350156",5000000000L,length-1,length))
        assertFalse(verifyRange("bytes 5000000001-11009350155/11009350156",5000000000L,length-1,length))
        assertFalse(verifyRange(null,5000000000L,length-1,length))
    }
    @Test fun finalHeaderRequiresEveryByte() {
        val a=validatePiece(0,3,65536,4000000000L,0,0)
        val b=validatePiece(1,3,a,7000000000L,a,0)
        assertEquals(11000065536L,validatePiece(2,3,0,65536,b,b))
        assertThrows(IllegalArgumentException::class.java) { validatePiece(2,3,0,65536,b,b+1) }
        assertThrows(IllegalArgumentException::class.java) { validatePiece(1,3,a+1,9,a,0) }
        assertThrows(IllegalArgumentException::class.java) { validatePiece(0,3,65536,-1,0,0) }
    }
}
