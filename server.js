// QR Code Attendance System - Express server
// Serves the front end (public/) and a small REST API that calls the MySQL stored procedures.

require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const os = require('os');
const QRCode = require('qrcode');

const app = express();
app.use(express.json());
app.use(express.static('public'));
// Bootstrap is served from node_modules so the app works without internet
app.use('/vendor/bootstrap', express.static('node_modules/bootstrap/dist'));

// Connection pool: reuses DB connections instead of opening one per request
const DB_HOST = process.env.DB_HOST || 'localhost';
const db = mysql.createPool({
  host: DB_HOST,
  // MySQL 8's default login method needs the server's public key. Fetching it is safe
  // only when the database runs on this same machine, so it's allowed for localhost only.
  allowPublicKeyRetrieval: ['localhost', '127.0.0.1'].includes(DB_HOST),
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'qr_attendance',
  dateStrings: true,
});

// Errors raised with SIGNAL SQLSTATE '45000' in the procedures are business errors -> 400
function handleError(res, err) {
  if (err.sqlState === '45000') {
    return res.status(400).json({ error: err.sqlMessage });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
}

// ---------- Courses ----------
app.get('/api/courses', async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT course_id, course_code, course_name FROM courses ORDER BY course_code'
    );
    res.json(rows);
  } catch (err) { handleError(res, err); }
});

// ---------- Sessions ----------
// Teacher starts a lecture: calls create_session, returns the QR token
app.post('/api/sessions', async (req, res) => {
  const courseId = Number(req.body.courseId);
  const minutes = Number(req.body.minutes || 10);
  if (!courseId || minutes < 1 || minutes > 120) {
    return res.status(400).json({ error: 'Choose a course and a validity between 1 and 120 minutes' });
  }
  try {
    const [results] = await db.query('CALL create_session(?, ?)', [courseId, minutes]);
    const { session_id, qr_token } = results[0][0];     // first result set, first row
    // Seconds left is worked out by MySQL itself, so the countdown is right whatever the browser's time zone
    const [[session]] = await db.query(
      'SELECT expires_at, TIMESTAMPDIFF(SECOND, NOW(), expires_at) AS seconds_left FROM sessions WHERE session_id = ?',
      [session_id]
    );
    // The QR code holds a link to the scan page. Using the Host header means that if the teacher
    // opens the app via the laptop's Wi-Fi address, phones on the same Wi-Fi can open the link.
    const scanUrl = `${req.protocol}://${req.get('host')}/scan.html?token=${encodeURIComponent(qr_token)}`;
    const qrImage = await QRCode.toDataURL(scanUrl, { width: 260, margin: 1 });
    res.status(201).json({
      sessionId: session_id, token: qr_token, expiresAt: session.expires_at,
      secondsLeft: session.seconds_left, scanUrl, qrImage,
    });
  } catch (err) { handleError(res, err); }
});

// Scan page looks up the session behind a token (to show course name and expiry)
app.get('/api/sessions/by-token/:token', async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT se.session_id, se.session_date, se.expires_at, c.course_code, c.course_name,
              (NOW() > se.expires_at) AS expired
       FROM sessions se JOIN courses c ON c.course_id = se.course_id
       WHERE se.qr_token = ?`,
      [req.params.token]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Invalid QR code' });
    res.json(rows[0]);
  } catch (err) { handleError(res, err); }
});

// Live list of students who have marked attendance for a session (teacher screen)
app.get('/api/sessions/:id/present', async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT s.roll_no, s.name, a.marked_at
       FROM attendance a JOIN students s ON s.student_id = a.student_id
       WHERE a.session_id = ?
       ORDER BY a.marked_at`,
      [Number(req.params.id)]
    );
    res.json(rows);
  } catch (err) { handleError(res, err); }
});

// ---------- Attendance ----------
// Student submits roll number after scanning: calls mark_attendance
app.post('/api/attendance', async (req, res) => {
  const token = String(req.body.token || '').trim();
  const rollNo = String(req.body.rollNo || '').trim().toUpperCase();
  if (!token || !rollNo) {
    return res.status(400).json({ error: 'QR token and roll number are required' });
  }
  try {
    const [students] = await db.query(
      'SELECT student_id, name FROM students WHERE roll_no = ?', [rollNo]
    );
    if (students.length === 0) {
      return res.status(404).json({ error: 'Roll number not found' });
    }
    await db.query('CALL mark_attendance(?, ?)', [token, students[0].student_id]);
    res.status(201).json({ message: `Attendance marked for ${students[0].name}` });
  } catch (err) { handleError(res, err); }
});

// ---------- Reports ----------
// Attendance % per student for one course (calls attendance_report)
app.get('/api/reports/course/:id', async (req, res) => {
  try {
    const [results] = await db.query('CALL attendance_report(?)', [Number(req.params.id)]);
    res.json(results[0]);
  } catch (err) { handleError(res, err); }
});

// Present count per session
app.get('/api/reports/daily', async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT se.session_id, se.session_date, c.course_name,
              COUNT(a.attendance_id) AS present
       FROM sessions se
       JOIN courses c         ON c.course_id  = se.course_id
       LEFT JOIN attendance a ON a.session_id = se.session_id
       GROUP BY se.session_id, se.session_date, c.course_name
       ORDER BY se.session_date DESC, se.session_id DESC`
    );
    res.json(rows);
  } catch (err) { handleError(res, err); }
});

// Students below 75%, ranked lowest first within each course
app.get('/api/reports/low-attendance', async (req, res) => {
  try {
    const [rows] = await db.query(
      `WITH pct AS (
         SELECT e.course_id, e.student_id,
                COUNT(se.session_id)   AS total_sessions,
                COUNT(a.attendance_id) AS attended
         FROM enrollments e
         LEFT JOIN sessions   se ON se.course_id = e.course_id
         LEFT JOIN attendance a  ON a.session_id = se.session_id
                                AND a.student_id = e.student_id
         GROUP BY e.course_id, e.student_id
       )
       SELECT c.course_name, s.roll_no, s.name, p.attended, p.total_sessions,
              ROUND(100 * p.attended / p.total_sessions, 2) AS attendance_pct,
              RANK() OVER (PARTITION BY p.course_id ORDER BY p.attended / p.total_sessions) AS rank_lowest
       FROM pct p
       JOIN students s ON s.student_id = p.student_id
       JOIN courses  c ON c.course_id  = p.course_id
       WHERE p.total_sessions > 0 AND p.attended / p.total_sessions < 0.75
       ORDER BY c.course_name, rank_lowest`
    );
    res.json(rows);
  } catch (err) { handleError(res, err); }
});

// ---------- Start ----------
const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, '0.0.0.0', () => {
  console.log(`QR Attendance running on http://localhost:${PORT}`);
  // Phones must reach the laptop over Wi-Fi, so print the local network address(es)
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) {
        console.log(`On the same Wi-Fi, open: http://${a.address}:${PORT}`);
      }
    }
  }
});
