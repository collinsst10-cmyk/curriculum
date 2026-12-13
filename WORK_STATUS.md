# 진급·졸업 관리 | 2026-12-13

개발 브랜치 work/promotion-20261213. 기준 main 56c9a8a4a0e6c79bab1a02948a9d7852a087e0b5. 해당 커밋에서 AGENTS.md 확인. 루트 CLAUDE.md와 WORK_STATUS.md가 없어 이 파일 신규 작성. 운영 원본과 개인정보는 조회·복사·변경하지 않음. 원본 DB 백업과 운영 전후 대조는 미실시. 기준 커밋은 코드 복원 기준점이며 DB 백업과 별개임.

## 변경

- index.html, roster.js, promotion/ui.js, promotion/ui.css에 학급 관리 메뉴, 설정, 공동 배정, 학급 분석, 진급, 졸업, 학생 관리 화면의 졸업 적용일 필터와 차년도 요약 연동 추가.
- promotion/model.mjs에서 권한·버전·기간·원본 지문 검증, 영문 우선 정렬, 조정·취소·확정·해제·진급·졸업과 통계 처리. 학생 ID별 목적 반 저장, 예정 번호는 서버 계산 후 확정본에 고정.
- promotion/service.mjs, server.mjs에 인증·트랜잭션·변경 알림·Excel 출력 추가. 기존 Firestore 규칙 그대로 사용. promotionYears/{year}/boards/{grade} 아래 logs와 snapshots 저장. 다음 학년도 memberships와 classes는 신규 생성만 허용. 이미 존재하는 대상 학적·반 문서는 덮어쓰지 않음. 졸업은 별도 graduates 기록. 현재 학년도 전환은 수행하지 않음.
- 서버는 Firebase Admin SDK 사용. 브라우저의 직접 쓰기는 종전 규칙에서 거부. 운영용 서비스 계정, 키, 유료 서비스, DB 변경 또는 배포 작업 없음.

## 재현 및 검수

- Node 24, promotion 디렉터리에서 npm ci --ignore-scripts 후 npm test. 단위 테스트 8개 통과.
- 격리된 demo-yongwon 프로젝트, 기존 firestore.rules 적용 Firestore 에뮬레이터 127.0.0.1:8188 및 Auth 에뮬레이터 127.0.0.1:9198. 빈 환경에서만 실행. GCLOUD_PROJECT=demo-yongwon, FIRESTORE_EMULATOR_HOST=127.0.0.1:8188, FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9198, PROMOTION_ORIGIN=http://127.0.0.1:8844 를 두 프로세스에 설정. 저장소 루트에서 node promotion/server.mjs 실행 후 다른 터미널에서 node promotion/emulator.mjs 실행.
- 인증된 가상 계정 3개, 학생 12명. 타 학년·타 반 미배정·직접 DB 쓰기 거부, 공동 이동과 동시 확정 경합, 지연 요청 차단, 해제, 변경 알림, Excel 생성 및 재열기, 일괄 진급 실패 시 0건, 성공 시 차년도 10명, 졸업 1명과 보류 1명, 중복 방지, 차년도 담임 요약 조회 통과. 기존 12명 memberships 내용 동일.
- Python Playwright로 루트에서 python promotion/smoke.py 실행. CHROME_BIN으로 Chromium 실행 파일 지정 가능. 가상 응답과 기존 style.css로 드래그·클릭·스냅·메뉴 검사. 2048×1004, 1440×706, 1024×768, 390×844에서 문서 가로 넘침 없음. 운영 로그인과 전체 앱 회귀 검수는 별도 필요.

## 배포 전 남은 사항

- main 및 운영 미반영. ui.js의 endpoint는 빈 값으로 유지. GitHub Pages 단독으로 Node 서버 실행 불가. 사용 승인된 무료 신뢰 서버 한 대와 TLS 프록시, 고정 origin, 서버 전용 최소 권한 자격, 제한된 접근과 감사 체계를 검토한 후에만 연결. 사용자 승인 없이 Blaze 전환·운영 권한 부여·운영 DB 쓰기 금지. 배포 전 운영 데이터 백업과 원본 무결성 검증, 실제 대상 사이트 버전 대조 필수.
- 현재 단일 프로세스에서 접속자와 변경 이벤트 관리. 재접속 시 재조회. 학년 전체 원본 읽기 비용이 인원과 동시 접속자에 따라 늘어남. Spark 한도 내 부하·비용 시험 및 최적화 필요. 배포 전 실제 다중 브라우저·네트워크 단절·잠금·전체 메뉴 회귀·모바일 접근성 검수 필요.
- 코드에서 식생활·보건 원본 필드 확인 불가. diet/health가 없으면 미입력 표시. learningBelowStandard=false는 해당 없음 처리. 전출로 기존 배정 학생이 사라지면 유실 방지를 위해 차단하며 이력 보존형 정리 절차 필요. 기존 차년도 반이 이미 있으면 자동 병합하지 않음.
- 졸업 반영은 학생 관리 현황·목록과 졸업 화면 기준. 기존 통계·학습 지원 등 다른 화면의 졸업 기준과 과거 졸업생 조회, 차년도 이주배경 파생 자료 연동 추가 검토 필요.
