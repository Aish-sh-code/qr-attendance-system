// Student page: opened by scanning the QR code (URL contains ?token=...)

const tokenInput = document.getElementById('token');
const rollInput = document.getElementById('roll');
const result = document.getElementById('result');
const info = document.getElementById('session-info');

// Read the token from the QR link
const token = new URLSearchParams(window.location.search).get('token');
if (token) {
  tokenInput.value = token;
  document.getElementById('token-group').classList.add('d-none');   // hide the field when scanned
  showSessionInfo(token);
}

// Remember the roll number on this phone so students don't retype it every lecture
try { rollInput.value = localStorage.getItem('rollNo') || ''; } catch { /* storage unavailable */ }

async function showSessionInfo(t) {
  try {
    const s = await api(`/api/sessions/by-token/${encodeURIComponent(t)}`);
    info.textContent = `${s.course_code} – ${s.course_name} · ${s.session_date}`;
    if (Number(s.expired)) showAlert(result, 'warning', 'This QR code has expired. Ask your teacher for a new one.');
  } catch (err) {
    showAlert(result, 'danger', err.message);
  }
}

document.getElementById('attendance-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = e.submitter;
  button.disabled = true;
  try {
    const data = await api('/api/attendance', {
      method: 'POST',
      body: JSON.stringify({ token: tokenInput.value.trim(), rollNo: rollInput.value.trim() }),
    });
    try { localStorage.setItem('rollNo', rollInput.value.trim()); } catch { /* ignore */ }
    showAlert(result, 'success', data.message);
  } catch (err) {
    // Messages come straight from the stored procedure: expired, duplicate, not enrolled, invalid
    showAlert(result, 'danger', err.message);
  } finally {
    button.disabled = false;
  }
});
