package werewolf.infection

import java.util.UUID
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.stereotype.Repository

internal data class Reach(val member: UUID, val direct: Long, val descendants: Long, val directRank: Long, val totalRank: Long)

/** 가입 시 이미 존재하는 부모만 연결한다. 아래 CTE의 시작점은 본인을 제외한 첫 자녀다. */
@Repository
internal class InfectionRanking(private val jdbc: JdbcClient) {
    fun results() = jdbc.sql(QUERY).query { row, _ ->
        Reach(row.getObject(1, UUID::class.java), row.getLong(2), row.getLong(3), row.getLong(4), row.getLong(5))
    }.list()

    companion object {
        const val QUERY = """
            WITH RECURSIVE family(ancestor, child) AS (
                SELECT parent_id,member_id FROM infection WHERE parent_id IS NOT NULL
                UNION ALL
                SELECT f.ancestor,i.member_id FROM family f JOIN infection i ON i.parent_id=f.child
            ), direct AS (
                SELECT parent_id,count(*) AS n FROM infection GROUP BY parent_id
            ), totals AS (
                SELECT ancestor,count(*) AS n FROM family GROUP BY ancestor
            )
            SELECT i.member_id,coalesce(d.n,0),coalesce(t.n,0),
                   rank() OVER (ORDER BY coalesce(d.n,0) DESC),
                   rank() OVER (ORDER BY coalesce(t.n,0) DESC)
            FROM infection i LEFT JOIN direct d ON d.parent_id=i.member_id
                             LEFT JOIN totals t ON t.ancestor=i.member_id
            ORDER BY i.member_id
        """
    }
}
