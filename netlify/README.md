# 지출결의서 Gemini 연결

Netlify의 Production에 등록된 `GEMINI_API_KEY`를 사용합니다. 직원은 기존 단가계산기에서 **Gemini 계정 추천**을 누릅니다. 현재 페이지에서 회사 단가표를 이미 잠금 해제했으면 그 상태를 재사용합니다. 처음 사용할 때에는 기존 회사 단가표의 공용 PIN 입력 화면이 열립니다.

배포 순서

1. 회사 Apps Script 프로젝트에 이 변경의 `cloud-google/Code.gs` 및 `cloud-google/Index.html`을 반영합니다. 기존 웹 앱 배포를 새 버전으로 업데이트해 주소를 유지합니다. `setupCompanyDrive`를 실행할 필요는 없습니다.
2. 이 변경을 병합하고 Netlify 함수와 GitHub Pages 배포가 완료될 때까지 기다립니다.
3. 단가표를 잠금 해제한 브라우저와 새 브라우저에서 각각 가상 거래로 추천을 확인합니다.
4. 기존 페이지 버전의 이용을 끝냈으면 Netlify에서 `DANGA_EXPENSE_TOKEN`을 삭제하고 재배포할 수 있습니다.

회사 단가표의 로그인 토큰은 Apps Script 창에서 사용합니다. 앱은 Gemini 추천용으로만 발급한 별도 권한을 사용합니다. Netlify는 추천을 실행하기 전에 Apps Script에 권한과 로그인 상태를 확인합니다.
