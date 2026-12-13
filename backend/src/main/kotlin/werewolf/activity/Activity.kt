package werewolf.activity

import java.util.UUID
import java.util.concurrent.ThreadLocalRandom
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import werewolf.web.Rejected

/** 일기 원문은 최근 100개만 보관한다. 멱등 기록에는 문장 대신 확정된 수치만 남긴다. */
internal enum class Event(val reward: Int, val sentence: String) {
    GREETING(1, "이웃에게 먼저 인사했다."),
    UMBRELLA(2, "비를 맞던 사람에게 우산을 기울여 주었다."),
    SPOON(5, "보름달이 뜬 저녁, 이웃집 식탁에 내 몫의 수저가 놓여 있었다.");

    companion object {
        fun draw(n: Int): Event = when (n) {
            in 0..58 -> GREETING
            in 59..92 -> UMBRELLA
            in 93..99 -> SPOON
            else -> throw IllegalArgumentException("0..99")
        }
    }
}

internal data class Score(val actor: UUID, val score: Long, val revision: Long, val applied: Boolean)
internal data class Place(val rank: Long, val nickname: String, val score: Long)

/** 호출자가 인증 또는 브라우저·게스트 행을 확인한 뒤 소유권 행을 잠근다. */
@Service
internal class Activity(private val jdbc: JdbcClient) {
    @Transactional
    fun click(actor: UUID, member: Boolean, request: UUID): Score {
        val column = if (member) "member_id" else "guest_id"
        val owner = jdbc.sql("SELECT owner_id FROM activity_owner WHERE $column=? FOR UPDATE")
            .param(actor).query(Long::class.java).optional().orElseThrow { Rejected("STALE") }
        val previous = jdbc.sql("SELECT score,revision FROM activity_click WHERE owner_id=? AND request_id=?")
            .param(owner).param(request).query { row, _ -> Score(actor, row.getLong(1), row.getLong(2), false) }
            .optional()
        if (previous.isPresent) return previous.get()

        val event = Event.draw(ThreadLocalRandom.current().nextInt(100))
        // 소유권 잠금과 중복 조회 뒤에만 50ms씩 예산을 예약한다. 최대 120건의 여유, 초당 20건 회복.
        // 거절되면 점수·예산·영수증 모두 그대로다. 시각은 잠금 대기가 끝난 후 한 번만 읽는다.
        val score = jdbc.sql(
            """WITH tick AS (SELECT clock_timestamp() AS t)
               UPDATE activity_owner SET score=score+?, revision=revision+1,
                      click_ready_at=greatest(click_ready_at,tick.t)+interval '50 milliseconds'
               FROM tick WHERE owner_id=? AND click_ready_at<=tick.t+interval '5950 milliseconds'
               RETURNING score,revision""",
        ).param(event.reward).param(owner).query { row, _ -> Score(actor, row.getLong(1), row.getLong(2), true) }
            .optional().orElseThrow { Rejected("RATE", 429) }
        jdbc.sql("INSERT INTO activity_click(owner_id,request_id,revision,reward,score) VALUES (?,?,?,?,?)")
            .param(owner).param(request).param(score.revision).param(event.reward).param(score.score).update()
        jdbc.sql("INSERT INTO diary_entry(owner_id,revision,sentence) VALUES (?,?,?)")
            .param(owner).param(score.revision).param(event.sentence).update()
        if (score.revision > 100) {
            jdbc.sql("DELETE FROM diary_entry WHERE owner_id=? AND revision<=?")
                .param(owner).param(score.revision - 100).update()
        }
        return score
    }

    fun diary(member: UUID): List<String> = jdbc.sql(
        """SELECT d.sentence FROM diary_entry d JOIN activity_owner a USING(owner_id)
           WHERE a.member_id=? ORDER BY d.revision DESC LIMIT 100""",
    ).param(member).query(String::class.java).list().requireNoNulls()

    fun board(): List<Place> = jdbc.sql(
        """SELECT rank() OVER (ORDER BY score DESC), nickname, score
           FROM activity_owner JOIN member_account USING(member_id)
           ORDER BY score DESC, nickname COLLATE "C", member_id""",
    ).query { row, _ -> Place(row.getLong(1), row.getString(2), row.getLong(3)) }.list()
}
