// Shared helpers used by every page

// Calls the backend and throws a readable error if the request fails
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// Fills a <tbody> from an array of objects. Uses textContent (not innerHTML) so data can't inject HTML.
// columns: [{ key: 'name' }, { key: 'pct', render: (row, td) => {...} }]
function fillTable(tbody, rows, columns, emptyText = 'No data yet') {
  tbody.replaceChildren();
  if (rows.length === 0) {
    const tr = tbody.insertRow();
    const td = tr.insertCell();
    td.colSpan = columns.length;
    td.className = 'text-center text-muted';
    td.textContent = emptyText;
    return;
  }
  for (const row of rows) {
    const tr = tbody.insertRow();
    for (const col of columns) {
      const td = tr.insertCell();
      if (col.render) col.render(row, td);
      else td.textContent = row[col.key] ?? '';
    }
  }
}

// Shows a Bootstrap alert (type: success | danger | warning | info)
function showAlert(el, type, message) {
  el.className = `alert alert-${type}`;
  el.textContent = message;
  el.classList.remove('d-none');
}

// Loads courses into a <select>
async function loadCourses(select) {
  const courses = await api('/api/courses');
  select.replaceChildren();
  for (const c of courses) {
    const opt = document.createElement('option');
    opt.value = c.course_id;
    opt.textContent = `${c.course_code} – ${c.course_name}`;
    select.appendChild(opt);
  }
}
