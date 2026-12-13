FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --chown=10001:10001 .local/app.jar app.jar
USER 10001:10001
ENTRYPOINT ["java","-XX:MaxRAMPercentage=46","-XX:ActiveProcessorCount=2","-XX:TieredStopAtLevel=1","-Djava.io.tmpdir=/tmp","-jar","/app/app.jar"]
