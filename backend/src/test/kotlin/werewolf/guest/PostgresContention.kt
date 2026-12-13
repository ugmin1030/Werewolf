package werewolf.guest

import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit.SECONDS
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate

/**
 * 첫 작업의 커밋을 보류한다. 두 번째 작업이 첫 연결의 잠금을 기다린다는 사실을
 * 별도 관찰 연결로 확인한 뒤에만 커밋을 허용해, 두 요청이 순차 실행되면 테스트가 실패한다.
 */
internal class PostgresContention(private val jdbc: JdbcTemplate, manager: PlatformTransactionManager) {
    private val transaction = TransactionTemplate(manager).apply {
        isolationLevel = TransactionDefinition.ISOLATION_READ_COMMITTED
    }

    fun <A : Any, B : Any> race(
        first: () -> A,
        second: () -> B,
        whileBlocked: () -> Unit = {},
    ): Pair<A, B> {
        val workers = Executors.newFixedThreadPool(2)
        val firstReady = CompletableFuture<Int>()
        val secondReady = CompletableFuture<Int>()
        val allowCommit = CountDownLatch(1)
        try {
            val leader = workers.submit<A> {
                try {
                    checkNotNull(transaction.execute {
                        val result = first()
                        firstReady.complete(connectionPid())
                        check(allowCommit.await(20, SECONDS)) { "선행 트랜잭션 커밋 대기 시간 초과" }
                        result
                    })
                } catch (failure: Throwable) {
                    firstReady.completeExceptionally(failure)
                    throw failure
                }
            }
            val blocker = firstReady.get(15, SECONDS)
            val follower = workers.submit<B> {
                checkNotNull(transaction.execute {
                    secondReady.complete(connectionPid())
                    second()
                })
            }
            val waiter = secondReady.get(10, SECONDS)
            assertNotEquals(blocker, waiter)
            val deadline = System.nanoTime() + SECONDS.toNanos(8)
            while (jdbc.queryForObject("SELECT ? = ANY(pg_blocking_pids(?))", Boolean::class.java, blocker, waiter) != true) {
                if (follower.isDone) {
                    follower.get()
                    error("후행 작업이 선행 트랜잭션을 기다리지 않고 끝났다")
                }
                check(System.nanoTime() < deadline) { "PostgreSQL 잠금 대기를 관찰하지 못했다" }
                Thread.sleep(10)
            }
            println("pg_blocking_pids 확인 (선행 연결 $blocker, 대기 연결 $waiter)")
            whileBlocked()
            allowCommit.countDown()
            return leader.get(15, SECONDS) to follower.get(15, SECONDS)
        } finally {
            allowCommit.countDown()
            workers.shutdown()
            if (!workers.awaitTermination(15, SECONDS)) workers.shutdownNow()
        }
    }

    private fun connectionPid(): Int = checkNotNull(jdbc.queryForObject("SELECT pg_backend_pid()", Int::class.java))
}
