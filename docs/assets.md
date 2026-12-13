# 웹 실행 자산

## 손그림

프로젝트 제작자 직접 제작. Werewolf 실행, 이 공개 저장소와 실행 이미지에 포함하는 용도로 사용한다. 저작권은 제작자가 보유하며 제3자 자유 이용 허락은 부여하지 않는다. `frontend/public/art/`에 실행 사본만 둔다.

| 파일 | 용도 | 원본 픽셀 | 바이트 |
| --- | --- | ---: | ---: |
| wolf.png | 사회생활 버튼 | 1042 × 1551 | 124932 |
| board.png | 게시판 버튼과 순위표 | 1080 × 1295 | 72442 |
| diary.png | 일기장 버튼 | 934 × 1091 | 62507 |
| ring.png | 왼쪽 바인더 | 125 × 86 | 4623 |

총 264504바이트다. 게시판 두 원본의 SHA-256 일치를 확인했다. 알파 채널·비율을 유지하도록 PNG를 재인코딩하지 않았다. 청크 검사 결과 IHDR, sBIT, sRGB, IDAT, IEND만 있었다. 화면별 시안, 실패 시안, 원본 기획과 Yoon Childfundkorea DaeHan·MinGuk·ManSeh OTF·TTF는 로컬에만 보존한다. 이 외부 글꼴들의 공개 재배포 근거는 확인하지 않았다.

## 학교안심 꼬꼬마 R

- 저작권 표기는 `Copyright © KERIS. All rights reserved.`이다. 한국교육학술정보원이 저작권자이며 Design210 제작, 내장 명칭 Hakgyoansim Kkokkoma R, Version 1.0이다.
- [KERIS 공식 배포 페이지](https://copyright.keris.or.kr/wft/fntDwnldView?fntGrpId=GFT202312110000000000004)의 학교 안심폰트 OFL 허용 범위와 [SIL OFL 1.1](https://openfontlicense.org/open-font-license-official-text/)을 확인했다. [눈누 배포 안내](https://noonnu.cc/font_page/1300)에 따른 [버전 고정 WOFF2](https://cdn.jsdelivr.net/gh/projectnoonnu/noonfonts_2402_keris@1.0/TTHakgyoansimKkokkomaR.woff2)를 변환·서브셋·이름 변경 없이 `frontend/public/art/kkokkoma.woff2`에 포함했다. 226420바이트, SHA-256 `c15745ea49ea3c951dc16226f2148f57678f45906d95dd3ce12208b28dda17c2`.
- KERIS 공식 미리보기 WOFF의 SHA-256은 `ea7dfa912515abb77edf5104a7e7fbaa19e8244e2ad93f7ca6312fea282eba41`이다. FontTools로 두 파일의 name, unitsPerEm(1000), getBestCmap과 RecordingPen의 윤곽 명령, advance width를 대조했다. 12614개 문자 모두 매핑·윤곽·너비가 일치했다. 한글 가~힣 11172자와 인쇄용 ASCII 95자 전부를 포함한다. 다른 문자는 시스템 글꼴로 대체한다. 입력 규칙은 글꼴에 종속되지 않는다.
- 웹폰트 내부에 별도 라이선스 URL과 전문은 없었다. 확인한 저작권 고지에 별도 Reserved Font Name 선언은 없으며 이 프로젝트는 배포본을 그대로 사용한다. 이후 수정 시 예약 이름·OFL 조건을 다시 검토한다. 폰트 단독 판매를 금지하며 재배포 시 글꼴의 OFL 조건과 저작권을 유지한다.
- [저작권 고지 및 라이선스 전문](../frontend/public/art/OFL.txt)은 [SPDX OFL-1.1 전문](https://github.com/spdx/license-list-data/blob/main/text/OFL-1.1.txt)을 이용했다. 앱과 함께 `/art/OFL.txt`로 배포한다. `font-display: swap`과 동일 출처 파일을 쓰며 외부 CDN을 실행 시 호출하지 않는다.

## 표시와 배포 확인

2026-12-13 KST에 Chrome의 CSS.getPlatformFontsForNode로 사용 글꼴과 실제 그려진 글리프를 확인했다. 한글·영문·숫자·기호 표본 44개와 한글 12자 닉네임, 일기 문장 세 개(13·23·35개)는 모두 Hakgyoansim Kkokkoma R이었다. 미지원 늑대 이모지 1개는 이 PC의 Segoe UI Emoji였다. 0/O는 너비, 1/I/l은 가로획과 형태가 달랐다. 입력한 비밀번호는 시스템 마스킹을 사용한다. 글꼴 적용으로 입력 가능 문자를 바꾸지 않았다.

PC 및 폭 390px의 실제 화면과 가입 오류·게시판·일기장을 확인했다. 브라우저 검증 스크립트의 상세 절차와 후속 보완은 검증 기록을 따른다. 스크린샷은 공개하지 않는다.

`frontend/public/art` 여섯 파일을 Vite dist, 실행 JAR의 `BOOT-INF/classes/static/art`에서 SHA-256으로 대조했다. Compose 앱 두 개에 들어간 `/app/app.jar`도 대조한 JAR과 동일했다. 브라우저에서 라이선스는 같은 출처의 `/art/OFL.txt`로 제공한다.
