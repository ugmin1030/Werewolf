package werewolf

import org.testcontainers.postgresql.PostgreSQLContainer

/** 테스트 컨테이너의 public 스키마를 DataSource와 Flyway에 지정한다. 자식 JVM의 종료는 호출자가 맡는다. */
internal fun startPostgresTestApp(
    postgres: PostgreSQLContainer,
    mainClass: Class<*>,
    vararg arguments: String,
): Process {
    val argsFile = checkNotNull(System.getProperty("werewolf.sessionRestartArgs")) {
        "Gradle test 태스크가 제공하는 자식 JVM 클래스패스가 필요하다"
    }
    val command = ProcessBuilder(
        ProcessHandle.current().info().command().orElseThrow(),
        "@$argsFile", mainClass.name, *arguments,
    ).redirectError(ProcessBuilder.Redirect.INHERIT)
    command.environment().apply {
        // 상속받은 별도 Flyway 설정이나 SPRING_APPLICATION_JSON이 외부 DB를 가리키지 않게 한다.
        keys.removeIf { it.startsWith("SPRING_", ignoreCase = true) }
        put("SPRING_DATASOURCE_URL", postgres.jdbcUrl)
        put("SPRING_DATASOURCE_USERNAME", postgres.username)
        put("SPRING_DATASOURCE_PASSWORD", postgres.password)
        put("SPRING_DATASOURCE_HIKARI_SCHEMA", "public")
        put("SPRING_FLYWAY_URL", postgres.jdbcUrl)
        put("SPRING_FLYWAY_USER", postgres.username)
        put("SPRING_FLYWAY_PASSWORD", postgres.password)
        put("SPRING_FLYWAY_SCHEMAS", "public")
    }
    return command.start()
}
