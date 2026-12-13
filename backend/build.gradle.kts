plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.spring") version "2.4.21"
    id("org.springframework.boot") version "4.2.0"
    id("io.spring.dependency-management") version "1.1.7"
}

group = "werewolf"
version = "0.0.1-SNAPSHOT"
description = "Werewolf backend"

providers.gradleProperty("werewolfBuildDir").orNull?.let { outputDirectory ->
    layout.buildDirectory.set(file(outputDirectory))
}

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}

repositories {
    mavenCentral()
}

// AGENTS.md specifies JUnit 5. The Boot 4.2 BOM defaults to JUnit 6.
extra["junit-jupiter.version"] = "5.14.3"

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    implementation("org.springframework.boot:spring-boot-starter-security")
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
    implementation("org.springdoc:springdoc-openapi-starter-webmvc-api:3.3.0")
    runtimeOnly("io.micrometer:micrometer-registry-prometheus")
    implementation("org.springframework.boot:spring-boot-starter-flyway")
    implementation("org.springframework.boot:spring-boot-starter-session-jdbc")
    implementation("org.springframework.boot:spring-boot-starter-webmvc")
    implementation("org.jetbrains.kotlin:kotlin-reflect")
    implementation("tools.jackson.module:jackson-module-kotlin")
    runtimeOnly("org.flywaydb:flyway-database-postgresql")
    runtimeOnly("org.postgresql:postgresql")

    testImplementation("org.junit.jupiter:junit-jupiter")
    testImplementation("org.testcontainers:testcontainers-junit-jupiter")
    testImplementation("org.testcontainers:testcontainers-postgresql")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin {
    compilerOptions {
        freeCompilerArgs.add("-Xjsr305=strict")
    }
}

tasks.withType<Test> {
    useJUnitPlatform()

    // Gradle 테스트 워커의 클래스패스를 새 JVM에도 전달한다. 인자 파일은 Windows 명령 길이 제한을 피한다.
    doFirst {
        val argsFile = temporaryDir.resolve("session-restart.args")
        val escapedClasspath = classpath.asPath.replace("\\", "\\\\").replace("\"", "\\\"")
        argsFile.writeText("-classpath\n\"$escapedClasspath\"\n")
        systemProperty("werewolf.sessionRestartArgs", argsFile.absolutePath)
    }
}

// 테스트는 별도의 프론트엔드 작업 디렉터리에 의존하지 않는다.
tasks.processResources {
    providers.gradleProperty("frontendDist").orNull?.let { dist ->
        from(file(dist)) { into("static") }
    }
}
