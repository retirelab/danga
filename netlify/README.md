# 지출결의서 Gemini 연결

단가계산기는 기존 GitHub Pages 주소에서 사용합니다. Netlify에는 추천 함수만 배포합니다.

1. Netlify에 새 프로젝트를 만들고 GitHub의 `retirelab/danga` 저장소와 `main` 브랜치를 연결합니다. 저장소의 `netlify.toml`이 함수 경로와 게시 폴더를 설정합니다.
2. 새 프로젝트의 **Environment variables**에서 아래 두 값을 등록합니다. 설정 화면에 범위 선택이 있으면 **Functions**를 포함합니다.
   - `GEMINI_API_KEY`에는 Google AI Studio에서 발급한 본인 API 키를 입력합니다.
   - `DANGA_EXPENSE_TOKEN`에는 API 키와 별개로 만든 32자 이상의 무작위 접속 암호를 입력합니다.
3. 환경변수를 저장한 뒤 배포를 한 번 실행합니다.
4. 단가계산기의 **지출결의서 → Gemini 연결 설정**에서 Netlify 프로젝트의 HTTPS 주소와 `DANGA_EXPENSE_TOKEN` 값을 입력하고 **연결 확인**을 누릅니다.
5. 카드 엑셀을 불러온 뒤 **Gemini 계정 추천**을 누르고, 검토한 결과를 개별 또는 일괄 적용합니다.

Netlify 접속 암호는 현재 페이지 메모리에만 유지합니다. API 키는 Netlify 함수가 읽습니다. Gemini 추천 요청에는 중복을 제거한 가맹점명과 계정과목 후보만 포함됩니다.
