package werewolf.guest

import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.UUID
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class DirectGuestTest {
    @Test
    fun `browser credentials round trip as 32 random bytes and only their digest identifies them in storage`() {
        val browser = BrowserIdentifier.issue()
        val raw = browser.cookieValue()
        assertTrue(Base64.getUrlDecoder().decode(raw).size == 32)
        assertFalse(browser.toString().contains(raw))
        assertFalse(BrowserIdentifier.issue().digest().contentEquals(browser.digest()))
        val restored = requireNotNull(BrowserIdentifier.fromCookie(raw))
        assertArrayEquals(MessageDigest.getInstance("SHA-256").digest(raw.toByteArray()), restored.digest())
    }

    @Test
    fun `malformed and noncanonical browser credentials are rejected`() {
        val raw = BrowserIdentifier.issue().cookieValue()
        assertNull(BrowserIdentifier.fromCookie(""))
        assertNull(BrowserIdentifier.fromCookie("$raw="))
        assertNull(BrowserIdentifier.fromCookie(raw.dropLast(1) + "!"))
        assertNull(BrowserIdentifier.fromCookie(raw.dropLast(1) + "B"))
    }

    @Test
    fun `the end of the 168 hour interval is exclusive`() {
        val start = Instant.parse("2026-12-01T00:00:00Z")
        val expiry = start.plus(Duration.ofHours(168))
        val guest = DirectGuest(UUID.randomUUID(), start, expiry)
        assertTrue(guest.isValidAt(expiry.minusNanos(1)))
        assertFalse(guest.isValidAt(expiry))
        assertFalse(guest.isValidAt(expiry.plusNanos(1)))
    }

    @Test
    fun `visit order starts above zero`() {
        assertThrows(IllegalArgumentException::class.java) { DirectVisit(UUID.randomUUID(), 0) }
        assertThrows(IllegalArgumentException::class.java) { DirectVisit(UUID.randomUUID(), -1) }
    }
}
