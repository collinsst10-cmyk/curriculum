import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, applyActionCode, verifyPasswordResetCode, confirmPasswordReset } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

const params = new URLSearchParams(location.search);
const mode = params.get('mode');
const code = params.get('oobCode');
history.replaceState(null, '', location.pathname);

const status = document.getElementById('actionStatus');
const title = document.getElementById('actionTitle');
const form = document.getElementById('resetForm');
const requirements = document.getElementById('resetRequirements');
const submit = form.querySelector('[type="submit"]');
let saving = false;

function validate() {
  const password = form.elements.newPassword.value;
  const confirmation = form.elements.confirmation.value;
  const enough = Array.from(password).length >= 15;
  const matches = !!confirmation && password === confirmation;
  requirements.textContent = (enough ? '15자 이상 충족' : '비밀번호는 15자 이상이어야 합니다.') + ' · '
    + (matches ? '비밀번호 일치' : confirmation ? '비밀번호 불일치' : '비밀번호를 다시 입력해 주세요.');
  submit.disabled = saving || !enough || !matches;
  return enough && matches;
}

async function verifyLink() {
  if (location.hostname.endsWith('.github.io') || !code || !['verifyEmail', 'resetPassword'].includes(mode)) {
    status.textContent = '유효한 이메일 확인 링크가 아닙니다.';
    return;
  }
  const auth = getAuth(initializeApp(window.FIREBASE_CONFIG, 'email-actions'));
  try {
    if (mode === 'verifyEmail') {
      await applyActionCode(auth, code);
      title.textContent = '이메일 인증 완료';
      status.textContent = '로그인 화면으로 돌아가 인증을 확인해 주세요.';
      return;
    }
    await verifyPasswordResetCode(auth, code);
    title.textContent = '비밀번호 설정';
    status.textContent = '새 비밀번호를 입력해 주세요.';
    form.hidden = false;
    form.addEventListener('input', validate);
    form.elements.show.onchange = () => {
      form.elements.newPassword.type = form.elements.confirmation.type = form.elements.show.checked ? 'text' : 'password';
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !validate()) return;
      saving = submit.disabled = true;
      try {
        await confirmPasswordReset(auth, code, form.elements.newPassword.value);
        form.reset();
        form.hidden = true;
        title.textContent = '비밀번호 설정 완료';
        status.textContent = '새 비밀번호로 다시 로그인해 주세요.';
      } catch (error) {
        status.textContent = error.code === 'auth/weak-password'
          ? '비밀번호가 설정 조건을 충족하지 않습니다.'
          : '링크가 만료되었거나 이미 사용되었을 수 있습니다. 다시 요청해 주세요.';
      } finally { saving = false; if (!form.hidden) validate(); }
    };
  } catch {
    status.textContent = '링크가 만료되었거나 이미 사용되었을 수 있습니다. 로그인 화면에서 다시 요청해 주세요.';
  }
}
void verifyLink();
