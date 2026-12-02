// Teacher page: create a session, show its QR code, refresh the present list

const form = document.getElementById('session-form');
const courseSelect = document.getElementById('course');
const formAlert = document.getElementById('form-alert');
let pollTimer = null;
let countdownTimer = null;

loadCourses(courseSelect).catch(err => showAlert(formAlert, 'danger', err.message));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  formAlert.classList.add('d-none');
  try {
    const session = await api('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        courseId: courseSelect.value,
        minutes: document.getElementById('minutes').value,
      }),
    });
    showSession(session);
  } catch (err) {
    showAlert(formAlert, 'danger', err.message);
  }
});

function showSession({ sessionId, secondsLeft, scanUrl, qrImage }) {
  document.getElementById('empty-panel').classList.add('d-none');
  document.getElementById('session-panel').classList.remove('d-none');

  // The server sends the QR code as an image (data URL) that encodes scanUrl
  const img = document.createElement('img');
  img.src = qrImage;
  img.alt = 'Attendance QR code';
  img.width = 260;
  document.getElementById('qr-box').replaceChildren(img);

  const link = document.getElementById('scan-link');
  link.href = scanUrl;
  link.textContent = scanUrl;

  startCountdown(secondsLeft);
  clearInterval(pollTimer);
  refreshPresent(sessionId);
  pollTimer = setInterval(() => refreshPresent(sessionId), 5000);   // update every 5 seconds
}

// Shows mm:ss until the QR expires (seconds come from the database, so time zones don't matter)
function startCountdown(secondsLeft) {
  const el = document.getElementById('countdown');
  const end = Date.now() + secondsLeft * 1000;
  clearInterval(countdownTimer);
  const tick = () => {
    const secs = Math.max(0, Math.round((end - Date.now()) / 1000));
    if (secs === 0) {
      el.textContent = 'QR code expired';
      el.className = 'mt-2 fw-semibold text-danger';
      clearInterval(countdownTimer);
      return;
    }
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    el.textContent = `Expires in ${m}:${s}`;
    el.className = 'mt-2 fw-semibold';
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

async function refreshPresent(sessionId) {
  try {
    const rows = await api(`/api/sessions/${sessionId}/present`);
    document.getElementById('present-count').textContent = rows.length;
    fillTable(document.getElementById('present-body'), rows, [
      { key: 'roll_no' },
      { key: 'name' },
      { key: 'marked_at', render: (r, td) => { td.textContent = r.marked_at.slice(11, 16); } },
    ], 'Waiting for students…');
  } catch (err) {
    console.error(err);
  }
}
