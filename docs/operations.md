# 로컬 운용과 복구

모든 예시는 저장소 루트의 PowerShell 7 기준이다. Docker Desktop Linux 모드와 JDK 21, Node.js 24가 필요하다. 패키지·이미지를 받을 네트워크는 설치와 빌드에만 필요하다. 기동 후 서비스 네트워크는 내부 전용이다.

## 실행과 종료

```powershell
./scripts/up.ps1
# 두 프로세스를 쓸 때는 위 명령 대신
./scripts/up.ps1 -Pair
```

`https://127.0.0.1:8443/`에서 확인한다. 로컬 CA를 OS에 자동 설치하지 않는다. 기본 브라우저에는 신뢰 경고가 나올 수 있다. 브라우저 테스트는 테스트 전용 컨텍스트를 쓴다. 신뢰 자체는 별도로 Caddy의 루트 인증서를 명시한 클라이언트에서 인증서 체인과 IP 일치를 검증한다.

```powershell
node --input-type=module -e 'import https from "node:https"; import fs from "node:fs"; https.get("https://127.0.0.1:8443/", {ca:fs.readFileSync(".local/werewolf/root.crt")},r=>{console.log(r.statusCode,r.socket.authorized); r.resume()})'
```

첫 실행은 프로젝트별 난수로 DB 관리자, 마이그레이션, 앱 비밀번호를 따로 생성해 `.local/<프로젝트>/runtime.env`에 쓴다. 기존 DB가 있으면 이 파일과 볼륨을 함께 보존한다. 파일만 교체해도 기존 역할의 비밀번호가 바뀌지는 않는다. 작업 폴더가 동기화 대상이면 비밀·브라우저·덤프 보관은 동기화되지 않는 깨끗한 복제본을 권장한다. Git 제외는 파일 접근 권한이나 백업 암호화를 대신하지 않는다.

`-Detached`는 컨테이너를 준비하고 중계 명령을 출력한다. `-SkipBuild`는 이미 같은 소스로 준비한 `.local/app.jar`를 쓸 때만 사용한다. `-DbOnly`는 초기화된 DB만 기동한다. 중계 터미널에서 Ctrl+C를 누른 뒤 아래 명령으로 컨테이너를 중지한다. 일반 종료에서 볼륨을 지우지 않는다.

```powershell
docker compose -p werewolf --env-file .local/werewolf/runtime.env --profile pair --profile monitor down
```

## 노출 경계

[Docker 포트 게시 주의사항](https://docs.docker.com/engine/network/port-publishing/)에 따라 28 이전 엔진도 고려했다. 호스트에 Docker 포트를 하나도 게시하지 않는다. `scripts/loopback.mjs`가 IPv4 127.0.0.1에만 바인딩한다. 연결마다 Docker exec의 표준 입출력과 게이트웨이 내부의 nc를 사용해 암호화된 바이트를 Caddy에 전달한다. 복호화와 분배는 Caddy에서 수행한다. Docker 접근 권한이 필요하고 새 TCP 연결에 프로세스 실행 비용이 있다. k6 결과는 이 비용과 동일 PC의 제약을 포함한다. 브라우저의 localhost 대신 지정된 IP를 사용한다.

Caddy는 두 앱의 명시적인 호스트 이름을 사용한다. `-Pair`가 프로필과 업스트림을 함께 변경한다. [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)의 활성 점검을 쓸 수 있는 고정 목록이다. 외부 입력은 경로 허용 목록과 요청 크기로 제한한다. Referer 전달을 막고 같은 출처 정책을 적용한다. 초대 쿼리와 헤더가 프록시 오류 로그에 남지 않도록 해당 로그를 제외한다. 정적 파일과 API 외의 경로는 404다.

앱은 UID 10001, 읽기 전용 루트와 임시 /tmp, 추가 Linux 권한 없이 실행한다. 실행 이미지에는 JRE와 JAR만 복사한다. DB 초기화는 별도 DDL 역할과 앱 DML 역할을 만든다. 앱은 스키마를 생성하거나 역할을 관리할 수 없다. Flyway는 시작 시 별도 자격 증명으로 마이그레이션한다. 이 자격 증명도 프로세스 환경에 존재하므로 Docker 권한 보유자를 신뢰하는 로컬 모델이다. `docker inspect` 전체 결과, 환경 파일과 로그 원문을 공개하지 않는다.

## 상태 확인

- 기동은 Compose가 DB 준비와 앱 healthcheck를 기다린다. 초기화는 readinessState를 반영하는 startup 그룹에서도 확인한다. 느린 로컬 기동과 두 JVM의 동시 마이그레이션을 고려해 기동 감시 한도는 240초다.
- Docker는 livenessState만 10초 주기, 3초 제한, 60초 초기 유예, 3회 실패로 관찰한다. unhealthy 자체가 자동 재기동을 발생시키지는 않는다. 비정상 프로세스 종료는 on-failure 최대 3회 정책의 대상이다. 명시적인 stop은 다시 start해야 한다.
- Caddy는 readinessState를 5초 주기, 2초 제한, 3회 연속 실패로 제외하고 한 번 성공하면 복귀시킨다. 실패 판정 전 요청은 실패할 수 있다. POST를 프록시가 임의로 대체 전송하지 않는다.
- PostgreSQL max_connections는 48, 각 앱 Hikari 최대 6개, 연결 대기 2.5초다. 두 개와 동수의 교체 인스턴스가 모두 떠도 풀 상한 합계는 24다. 나머지는 Flyway, 관리, 끊어진 연결 감지와 서버 예약분을 위한 여유다. 정리 작업은 풀 한 개를 점유한다. 재기동 중 연결 단절은 일시적인 오류가 될 수 있다.
- 기본 메모리 한도는 앱별 672MiB, DB 448MiB, Caddy 96MiB다. 힙 상한 46% 외에 코드 캐시·메타스페이스·스레드·해싱과 네이티브 메모리를 고려했다. 다수 앱을 같은 PC에서 실행할 때는 호스트와 WSL 메모리를 함께 관찰한다.

```powershell
docker ps --filter label=com.docker.compose.project=werewolf --format '{{.Names}} {{.Status}} {{.Ports}}'
docker network inspect --format '{{.Internal}}' werewolf_default
docker exec werewolf-app-a-1 wget -qO- http://127.0.0.1:8080/actuator/health/readiness
docker exec werewolf-app-a-1 wget -qO- http://127.0.0.1:8080/actuator/prometheus | Select-String '^(werewolf_|http_server_requests|process_cpu|jvm_gc|jvm_memory|hikaricp_)'
docker exec werewolf-db-1 psql -U postgres -d werewolf -c "SELECT state,wait_event_type,count(*) FROM pg_stat_activity WHERE datname=current_database() GROUP BY 1,2"
docker exec werewolf-db-1 psql -U postgres -d werewolf -c "SELECT relname,n_live_tup,pg_total_relation_size(relid) FROM pg_stat_user_tables ORDER BY 3 DESC"
```

구조화 로그는 요청별 trace와 인스턴스·작업·상태·결과를 연결한다. 사용자별 값은 메트릭에 담지 않는다. HTTP 상태·소요 시간과 JVM·풀 지표 외에 werewolf_requests_total의 action/result, 정리 duration·removed·failures·pending·oldest·wait를 확인한다. 정리 적체는 마지막 완료 시점의 표본이므로 실패·실행 시간과 함께 해석한다. 실패 시 완료 슬롯을 쓰지 않아 다음 실행에서 재시도한다.

`./scripts/up.ps1 -Pair -Monitor`는 내부 전용 Prometheus와 Grafana를 선택적으로 실행한다. 각각 256MiB 한도다. Prometheus는 15초마다 수집하고 6시간 보관한다. Grafana는 익명 읽기와 내부 Prometheus 데이터 소스를 사용한다. 관리 포트와 시각화 서비스는 공용 게이트웨이로 내보내지 않는다. 기본 개발과 비교 부하 측정에서는 제외한다. 내부망에 맞춰 플러그인 공개 키의 자동 내려받기를 껐다. 서명 없는 플러그인 실행을 허용하지 않는다. 모니터링 이미지와 내장 키는 업데이트 시 함께 검토한다.

기동 직후에는 Grafana의 자체 DB 초기화와 첫 수집에 시간이 필요하다. 두 앱을 쓰는 일회용 환경에서는 [검증 절차](testing.md)의 monitor 모드가 Grafana의 데이터 소스를 통해 양쪽의 up=1을 최대 180초간 기다린다. 일반 환경에서 다음처럼 15초 주기의 표본을 조회할 수 있다.

```powershell
$gateway = 'werewolf-gateway-1'
$source = docker exec $gateway wget -qO- http://grafana:3000/api/datasources | ConvertFrom-Json
$base = "http://grafana:3000/api/datasources/proxy/uid/$($source.uid)/api/v1/query"
$query = docker exec $gateway wget -qO- "$($base)?query=up" | ConvertFrom-Json
$query.data.result | ForEach-Object { "$($_.metric.instance) $($_.value[1])" }
```

## 백업과 복원

```powershell
node scripts/backup.mjs werewolf
```

일관된 단일 pg_dump 스냅숏을 동일 PostgreSQL 17 컨테이너의 공식 도구로 만든다. `.local/werewolf/backups/` 아래 새 파일만 생성한다. 종료 코드와 아카이브 헤더를 확인한다. 이 로컬 도구는 메모리에 덤프를 담으며 최대 256MiB다. 해시·세션·개인 링크가 포함될 수 있는 민감한 파일이다. 별도 저장소에 옮길 때에는 암호화와 접근 통제가 필요하다. 볼륨과 같은 물리 디스크의 사본은 장비 유실에 대비한 백업이 아니다.

[검증 절차](testing.md)의 복원 연습은 신규 프로젝트와 빈 DB를 만들고 pg_restore 단일 트랜잭션을 적용한다. 복원 대상에는 앱 기동 전 과거 Spring Session, 권한, 게스트, 방문과 브라우저 식별자를 제거한다. 그 결과 이전 로그인과 복원 시점의 게스트 접근은 폐기된다. 회원에게 이전된 소유권과 가입·클릭 영수증은 유지한다. 원본과 복원본의 회원·부모·링크·점수·일기·영수증·Flyway 행을 대조하고 복원본에서 실제로 로그인한다. 원본 볼륨에 덮어쓰는 명령은 제공하지 않는다. 실제 장애 시에도 성공한 복원본을 격리 검토하고 기존 환경은 보존한다.

복구 시점은 마지막 성공한 덤프의 스냅숏이다. 그 뒤의 가입·감염·클릭 등은 유실될 수 있다. 자동 원격 사본, 지속적인 WAL 보관과 임의 시각 복구, DB 고가용성은 구성하지 않았다.
