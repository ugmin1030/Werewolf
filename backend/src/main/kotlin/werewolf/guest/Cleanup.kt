package werewolf.guest

import io.micrometer.core.instrument.MeterRegistry
import java.sql.Connection
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.sql.DataSource
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.SingleConnectionDataSource
import org.springframework.scheduling.annotation.EnableScheduling
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

/** 세션 잠금을 획득한 동일한 연결에서 100행씩 커밋한다. 커밋된 묶음은 실패해도 유지한다. */
@Component
@EnableScheduling
internal class Cleanup(private val source: DataSource, private val metrics: MeterRegistry) {
    private val pending = AtomicLong()
    private val oldest = AtomicLong()

    init {
        metrics.gauge("werewolf.cleanup.pending", pending)
        metrics.gauge("werewolf.cleanup.oldest.seconds", oldest)
    }

    @Scheduled(cron = "\${werewolf.cleanup-cron:0 0 * * * *}", zone = "UTC")
    fun scheduled() {
        run()
    }

    fun run(): Int {
        val started = System.nanoTime()
        try {
            return source.connection.use { connection ->
                val sql = JdbcTemplate(SingleConnectionDataSource(connection, true))
                val locked = sql.queryForObject("SELECT pg_try_advisory_lock(807301)", Boolean::class.java)
                if (locked != true) return@use 0
                try {
                    connection.autoCommit = false
                    val removed = clean(connection, sql)
                    connection.commit()
                    removed
                } finally {
                    // 예외로 트랜잭션이 중단됐으면 먼저 롤백하고 해제한다. 해제 실패 시 풀에 재사용시키지 않는다.
                    try {
                        connection.rollback()
                        connection.autoCommit = true
                        check(sql.queryForObject("SELECT pg_advisory_unlock(807301)", Boolean::class.java) == true)
                    } catch (e: Exception) {
                        connection.abort { it.run() }
                        throw e
                    }
                }
            }
        } catch (e: Exception) {
            metrics.counter("werewolf.cleanup.failures").increment()
            throw e
        } finally {
            metrics.timer("werewolf.cleanup.duration").record(System.nanoTime() - started, TimeUnit.NANOSECONDS)
        }
    }

    private fun clean(connection: Connection, sql: JdbcTemplate): Int {
        sql.execute("SET LOCAL lock_timeout='2s'")
        val slot = sql.queryForObject("SELECT date_trunc('hour',clock_timestamp())", java.sql.Timestamp::class.java)
        if (sql.queryForObject("SELECT count(*) FROM cleanup_run WHERE slot=?", Int::class.java, slot) == 1) return 0
        var total = 0
        while (true) {
            // 먼저 브라우저를 잠그고, 최신 기한을 별도 SQL에서 다시 판정한다.
            val start = System.nanoTime()
            sql.execute("SET LOCAL lock_timeout='2s'")
            val ids = sql.queryForList(
                """SELECT b.browser_id FROM guest_browser b JOIN guest_account g USING(browser_id)
                   WHERE g.ended_at IS NOT NULL OR g.expires_at<=clock_timestamp()
                   ORDER BY coalesce(g.ended_at,g.expires_at),g.guest_id LIMIT 100 FOR UPDATE OF b SKIP LOCKED""",
                Long::class.javaObjectType,
            )
            metrics.timer("werewolf.cleanup.wait").record(System.nanoTime()-start, TimeUnit.NANOSECONDS)
            if (ids.isEmpty()) break
            val params = ids.joinToString(",") { "?" }
            val count = sql.update(
                """DELETE FROM guest_account WHERE guest_id IN (
                   SELECT guest_id FROM guest_account WHERE browser_id IN ($params)
                   AND (ended_at IS NOT NULL OR expires_at<=clock_timestamp())
                   ORDER BY coalesce(ended_at,expires_at),guest_id LIMIT 100)""",
                *ids.toTypedArray(),
            )
            connection.commit()
            total += count
            metrics.counter("werewolf.cleanup.removed").increment(count.toDouble())
            if (count == 0) break
        }
        // 계정 없는 브라우저와 그 접속 이력은 쿠키 유효 기간과 유예 기간이 모두 지난 뒤 같이 지운다.
        while (true) {
            val keys = sql.queryForList(
                """SELECT b.browser_id FROM guest_browser b
                   WHERE last_activity_at < clock_timestamp()-interval '192 hours'
                   AND NOT EXISTS (SELECT FROM guest_account g WHERE g.browser_id=b.browser_id)
                   ORDER BY last_activity_at,browser_id LIMIT 100 FOR UPDATE SKIP LOCKED""", Long::class.javaObjectType,
            )
            if (keys.isEmpty()) break
            for (id in keys) {
                // READ COMMITTED의 다음 문장에서 보존 기한과 소유권을 모두 재검사한다.
                if (sql.queryForObject(
                    """SELECT EXISTS(SELECT FROM guest_browser b WHERE browser_id=?
                       AND last_activity_at<clock_timestamp()-interval '192 hours'
                       AND NOT EXISTS (SELECT FROM guest_account g WHERE g.browser_id=b.browser_id))""",
                    Boolean::class.java, id,
                ) == true) {
                    sql.update("DELETE FROM guest_visit WHERE browser_id=?", id)
                    sql.update("DELETE FROM guest_browser WHERE browser_id=?", id)
                }
            }
            connection.commit()
        }
        sql.update("DELETE FROM login_grant WHERE active_at<=now()-interval '30 minutes' OR started_at<=now()-interval '8 hours'")
        sql.update("DELETE FROM auth_attempt WHERE period<now()-interval '2 minutes'")
        sql.update("DELETE FROM cleanup_run WHERE slot<now()-interval '30 days'")
        sql.update("INSERT INTO cleanup_run(slot,removed) VALUES (?,?)", slot, total)
        val remaining = sql.queryForMap(
            """SELECT count(*) AS pending,coalesce(extract(epoch FROM now()-min(coalesce(ended_at,expires_at))),0) AS age
               FROM guest_account WHERE ended_at IS NOT NULL OR expires_at<=now()""",
        )
        pending.set((remaining.getValue("pending") as Number).toLong())
        oldest.set((remaining.getValue("age") as Number).toLong())
        return total
    }
}
