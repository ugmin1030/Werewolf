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
node --input-type=module -e 'import {runtimeDir} from "./scripts/runtime.mjs"; import https from "node:https"; import fs from "node:fs"; https.get("https://127.0.0.1:8443/", {ca:fs.readFileSync(runtimeDir("werewolf","root.crt"))},r=>{console.log(r.statusCode,r.socket.authorized); r.resume()})'
```

경로는 `node scripts/runtime.mjs werewolf`로 확인한다. Windows 기본 위치는 `%LOCALAPPDATA%\Werewolf\<프로젝트>`다. 다른 OS에서는 `$XDG_STATE_HOME/werewolf` 또는 `$HOME/.local/state/werewolf` 아래에 프로젝트별 디렉터리를 둔다. `WEREWOLF_HOME`을 설정하면 그 절대 경로 아래에 프로젝트명을 붙인다. 모든 터미널과 백업·종료에서 같은 설정을 쓴다. 저장소, 알려진 OneDrive 루트 및 상대 경로는 거절한다. 다른 동기화 도구, 임의 폴더 리디렉션과 사용자 권한은 자동 판별할 수 없으므로 본인만 접근할 수 있는 비동기화 로컬 폴더를 지정한다.

- 실행 폴더에는 `runtime.env`, 공개 검증용 `root.crt`, `backups/`, 테스트 프로필과 `visual/`을 둔다. 실제 테스트 브라우저가 자동 생성하는 수명이 짧은 임시 자료는 사용자 임시 폴더에도 생길 수 있다. 저장소의 `.local/app.jar`는 이미지 빌드용으로만 쓴다.
- 최초 실행은 DB 관리자·마이그레이션·앱 비밀번호를 별도 난수로 만들고 새 파일에만 쓴다. 예전 `.local/<프로젝트>/runtime.env`가 있고 새 파일이 없으면 복사하고 원본은 유지한다. 어느 쪽에도 없는데 같은 데이터 볼륨이 있으면 기동을 중단한다. 기존 볼륨에는 원래 자격 증명이 필요하다. 다른 환경 파일을 사용하거나 파일만 재발급해도 기존 DB의 비밀번호는 바뀌지 않는다.
- 이전 폴더가 남아 있으면 DB 연결과 자료를 검증한 뒤 소유자가 예전 비밀·프로필·덤프와 이미 동기화된 사본을 별도로 관리한다. 자동 이전은 실행 환경 파일에만 적용한다. Git 제외만으로 파일 접근·암호화·동기화 이력이 관리되지는 않는다.

`-Detached`는 컨테이너를 준비하고 중계 명령을 출력한다. `-SkipBuild`는 이미 같은 소스로 준비한 `.local/app.jar`를 쓸 때만 사용한다. `-DbOnly`는 초기화된 DB만 기동한다. 중계 터미널에서 Ctrl+C를 누른 뒤 아래 명령으로 컨테이너를 중지한다. 일반 종료에서 볼륨을 지우지 않는다.

```powershell
$runtime = node scripts/runtime.mjs werewolf
docker compose -p werewolf --env-file "$runtime/runtime.env" --profile pair --profile monitor down
```

## 노출 경계

[Docker 포트 게시 주의사항](https://docs.docker.com/engine/network/port-publishing/)에 따라 28 이전 엔진도 고려했다. 호스트에 Docker 포트를 하나도 게시하지 않는다. `scripts/loopback.mjs`가 IPv4 127.0.0.1에만 바인딩한다. 연결마다 Docker exec의 표준 입출력과 게이트웨이 내부의 nc를 사용해 암호화된 바이트를 Caddy에 전달한다. 복호화와 분배는 Caddy에서 수행한다. Docker 접근 권한이 필요하고 새 TCP 연결에 프로세스 실행 비용이 있다. k6 결과는 이 비용과 동일 PC의 제약을 포함한다. 브라우저의 localhost 대신 지정된 IP를 사용한다.

Caddy는 두 앱의 명시적인 호스트 이름을 사용한다. `-Pair`가 프로필과 업스트림을 함께 변경한다. [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)의 활성 점검을 쓸 수 있는 고정 목록이다. 외부 입력은 경로 허용 목록과 요청 크기로 제한한다. Referer 전달을 막고 같은 출처 정책을 적용한다. 초대 쿼리와 헤더가 프록시 오류 로그에 남지 않도록 해당 로그를 제외한다. 정적 파일과 API 외의 경로는 404다.

앱은 UID 10001, 읽기 전용 루트와 임시 /tmp, 추가 Linux 권한 없이 실행한다. 실행 이미지에는 JRE와 JAR만 복사한다. DB 초기화는 별도 DDL 역할과 앱 DML 역할을 만든다. 앱은 스키마를 생성하거나 역할을 관리할 수 없다. Flyway는 시작 시 별도 자격 증명으로 마이그레이션한다. 이 자격 증명도 프로세스 환경에 존재하므로 Docker 권한 보유자를 신뢰하는 로컬 모델이다. `docker inspect` 전체 결과, 환경 파일과 로그 원문을 공개하지 않는다.

## 상태 확인

- Compose는 DB와 앱 liveness를 최대 240초 기다린다. 이어서 `wait-app.ps1`이 실행 대상 JVM 각각에 직접 startup과 readiness를 조회한다. 두 응답의 status가 모두 UP이어야 중계 단계로 간다. 추가 대기 예산은 전체 180초다. 기본 두 그룹 모두 readinessState를 쓰므로 공유 DB의 계속된 가용성까지 증명하지는 않는다.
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

구조화 로그는 요청별 trace와 인스턴스·작업·상태·결과를 연결한다. 사용자별 값은 메트릭에 담지 않는다. HTTP 상태·소요 시간과 JVM·풀 지표 외에 werewolf_requests_total의 action/result, 정리 duration·removed·failures·pending·oldest·wait를 확인한다. pending과 oldest.seconds는 해당 JVM이 마지막 정리 끝에 표본으로 읽은 종료·만료 게스트 수와 가장 오래된 대상의 경과 초다. 아직 실행하지 않은 JVM의 0과 이전 표본에 주의한다. 브라우저 삭제 건수는 removed에 포함되지 않는다. wait는 게스트 후보 조회·정렬과 SKIP LOCKED 실행 전체 소요 시간이다. advisory lock은 대기 없이 시도하며 duration은 잠금 획득 실패 또는 완료 슬롯을 보고 빠진 호출도 센다. 실제 잠금은 pg_locks와 pg_stat_activity로 확인한다. 실패 시 완료 슬롯을 쓰지 않아 다음 실행에서 재시도한다.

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

일관된 단일 pg_dump 스냅숏을 동일 PostgreSQL 17 컨테이너의 공식 도구로 만든다. 실행 폴더의 `backups/` 아래 새 파일만 생성한다. 종료 코드와 아카이브 헤더를 확인한다. 이 로컬 도구는 메모리에 덤프를 담으며 최대 256MiB다. 해시·세션·개인 링크가 포함될 수 있는 민감한 파일이다. 별도 저장소에 옮길 때에는 암호화와 접근 통제가 필요하다. 볼륨과 같은 물리 디스크의 사본은 장비 유실에 대비한 백업이 아니다.

[검증 절차](testing.md)의 복원 연습은 신규 프로젝트와 빈 DB를 만들고 pg_restore 단일 트랜잭션을 적용한다. 복원 대상에는 앱 기동 전 과거 Spring Session, 권한, 게스트, 방문과 브라우저 식별자를 제거한다. 그 결과 이전 로그인과 복원 시점의 게스트 접근은 폐기된다. 회원에게 이전된 소유권과 가입·클릭 영수증은 유지한다. 원본과 복원본의 회원·부모·링크·점수·일기·영수증·Flyway 행을 대조하고 복원본에서 실제로 로그인한다. 원본 볼륨에 덮어쓰는 명령은 제공하지 않는다. 실제 장애 시에도 성공한 복원본을 격리 검토하고 기존 환경은 보존한다.

격리 대상은 앱을 기동하지 않은 빈 실험 DB로 한정한다. 복원 전 PUBLIC·앱·스키마 역할의 CONNECT를 회수하고 다른 클라이언트가 있으면 진행하지 않는다. 복원 뒤 권한·게스트·인증 제한 자료 삭제와 두 역할의 CONNECT 재허가는 같은 트랜잭션이다. 중간 실패 시 앱을 연결하지 않고 해당 대상을 격리한 채 원인을 확인한다. 재시도는 새 빈 대상에서 수행한다. 테스트는 불완전한 덤프에서 마지막 폐기를 실패시키고 두 역할의 접속 불가를 조회한 뒤 그 실험용 볼륨만 폐기한다.

**미가입 게스트는 덤프에 들어 있던 점수와 일기, 클릭 이력까지 잃는다.** 과거 브라우저 귀속을 폐기하기 때문에 복원된 회원도 다시 로그인해야 한다. 복원 대상에서 가입 복구용 과거 쿠키를 재사용할 수 없다.

복구 시점은 마지막 성공한 덤프의 스냅숏이다. 그 뒤의 가입·감염·클릭 등은 유실될 수 있다. 자동 원격 사본, 지속적인 WAL 보관과 임의 시각 복구, DB 고가용성은 구성하지 않았다.
