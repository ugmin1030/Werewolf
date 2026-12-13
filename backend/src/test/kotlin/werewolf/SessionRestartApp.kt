package werewolf

import org.springframework.boot.runApplication
import org.springframework.session.Session
import org.springframework.session.SessionRepository
import org.springframework.session.jdbc.JdbcIndexedSessionRepository

/** 실제 Werewolf 앱을 한 번 기동해 부모 테스트가 요청한 세션 작업을 수행한 뒤 컨텍스트를 닫는다. */
internal object SessionRestartApp {
    private const val ATTRIBUTE = "restart-marker"

    @JvmStatic
    fun main(args: Array<String>) {
        // 원래 stdout은 부모에게만 연결된 응답 파이프다. Spring의 기동·종료 로그는 stderr로 보낸다.
        val reply = System.out
        System.setOut(System.err)
        val input = checkNotNull(System.`in`.bufferedReader(Charsets.UTF_8).readLine())
        runApplication<WerewolfApplication>("--server.address=127.0.0.1", "--server.port=0").use { app ->
            val repository = app.getBean(JdbcIndexedSessionRepository::class.java)
            val result = sessionOperation(repository, args.single(), input)
            reply.use { stream -> result.forEach(stream::println) }
        }
    }

    private fun <S : Session> sessionOperation(
        repository: SessionRepository<S>,
        operation: String,
        input: String,
    ): List<String> = when (operation) {
        "save" -> {
            val session = repository.createSession()
            session.setAttribute(ATTRIBUTE, input)
            repository.save(session)
            listOf(session.id)
        }
        "restore" -> {
            val session = checkNotNull(repository.findById(input)) { "앱 B가 이전 세션을 찾지 못했다" }
            val value = checkNotNull(session.getAttribute<String>(ATTRIBUTE)) { "복구된 세션에 속성이 없다" }
            listOf(session.id, value)
        }
        else -> error("지원하지 않는 테스트 세션 작업")
    }
}
