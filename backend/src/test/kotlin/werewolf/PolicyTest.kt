package werewolf

import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import werewolf.activity.Event
import werewolf.auth.Input
import werewolf.web.Rejected

class PolicyTest {
    @Test
    fun `all 100 draws use the exact intervals and rewards`() {
        val draws = (0..99).map { Event.draw(it).reward }
        assertEquals(List(59) { 1 } + List(34) { 2 } + List(7) { 5 }, draws)
        assertThrows(IllegalArgumentException::class.java) { Event.draw(100) }
    }

    @Test
    fun `nickname accepts only complete Hangul syllables ASCII letters and digits`() {
        listOf("가힣", "Aa0", "가".repeat(12)).forEach { assertTrue(Input.nickname(it)) }
        listOf("", "a", "a ", "a\n", "가ㅎ", "가", "ab_", "가".repeat(13)).forEach { assertFalse(Input.nickname(it)) }
    }

    @Test
    fun `password preserves spaces normalizes before counting and never truncates`() {
        val base = "😀".repeat(13)
        assertEquals(" $base ", Input.normalize(" $base "))
        assertEquals("가$base!", Input.normalize("가$base!"))
        assertEquals("😀".repeat(64), Input.normalize("😀".repeat(64)))
        listOf("😀".repeat(65), "가$base", "x".repeat(14)).forEach {
            assertEquals("LENGTH", assertThrows(Rejected::class.java) { Input.normalize(it) }.code)
        }
        listOf("\n", "\r", "\t", "\u0000", "\u2029").forEach {
            assertEquals("CHARACTER", assertThrows(Rejected::class.java) { Input.normalize("가$base$it") }.code)
        }
    }
}
