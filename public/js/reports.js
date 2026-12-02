// Reports page: attendance % per course, students below 75%, present per session

const courseSelect = document.getElementById('course');
const alertBox = document.getElementById('report-alert');

// Coloured badge: red below 75%, green otherwise
function pctBadge(value, td) {
  const span = document.createElement('span');
  const pct = value === null ? 0 : Number(value);
  span.className = `badge ${pct < 75 ? 'bg-danger' : 'bg-success'}`;
  span.textContent = value === null ? 'No sessions' : `${pct.toFixed(2)}%`;
  td.appendChild(span);
}

async function loadCourseReport() {
  const rows = await api(`/api/reports/course/${courseSelect.value}`);
  fillTable(document.getElementById('course-body'), rows, [
    { key: 'roll_no' },
    { key: 'name' },
    { key: 'attended' },
    { key: 'total_sessions' },
    { key: 'attendance_pct', render: (r, td) => pctBadge(r.attendance_pct, td) },
  ], 'No students enrolled');
}

async function init() {
  try {
    await loadCourses(courseSelect);
    courseSelect.addEventListener('change', () =>
      loadCourseReport().catch(err => showAlert(alertBox, 'danger', err.message)));

    const [low, daily] = await Promise.all([
      api('/api/reports/low-attendance'),
      api('/api/reports/daily'),
      loadCourseReport(),
    ]);

    fillTable(document.getElementById('low-body'), low, [
      { key: 'rank_lowest' },
      { key: 'course_name' },
      { key: 'roll_no' },
      { key: 'name' },
      { key: 'attendance_pct', render: (r, td) => pctBadge(r.attendance_pct, td) },
    ], 'Everyone is at 75% or above');

    fillTable(document.getElementById('daily-body'), daily, [
      { key: 'session_date' },
      { key: 'course_name' },
      { key: 'present' },
    ], 'No sessions yet');
  } catch (err) {
    showAlert(alertBox, 'danger', err.message);
  }
}

init();
