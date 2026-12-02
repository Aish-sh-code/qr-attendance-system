# QR Code Attendance System

A web app for taking class attendance with a QR code. The teacher starts a lecture and a QR code appears on screen. Students scan it with their phone camera, type their roll number, and they're marked present. The database blocks duplicate check-ins, expired codes and students who aren't enrolled.

**Tech stack:** MySQL 8 (stored procedures, CTEs, window functions) · Node.js + Express (REST API) · JavaScript (ES6) · HTML · CSS · Bootstrap 5

| Teacher screen | Student phone | Reports |
|---|---|---|
| ![Teacher](docs/teacher.png) | ![Scan](docs/scan.png) | ![Reports](docs/reports.png) |

---

## Features

- The teacher picks a course and generates a **time-limited QR code**, valid for 1–120 minutes, with a live countdown.
- Students scan the code, which opens the attendance page with the session already filled in. They enter their roll number, and the phone remembers it for next time.
- A **live present list** on the teacher screen refreshes every 5 seconds.
- Each case gets a clear error message: *already marked*, *QR code expired*, *invalid QR code*, *not enrolled in this course*, *roll number not found*.
- **Reports:** attendance % per student, students **below 75%** ranked lowest first, and the number present per session.

---

## Project structure

```
qr-attendance-system/
├── database/
│   └── qr_attendance_mysql.sql   # tables, indexes, stored procedures, sample data, report queries
├── public/                       # front end (served by Express)
│   ├── index.html                # teacher: start session + QR code + live list
│   ├── scan.html                 # student: mark attendance
│   ├── reports.html              # attendance reports
│   ├── css/style.css
│   └── js/
│       ├── api.js                # shared helpers: fetch wrapper, table filler, alerts
│       ├── teacher.js
│       ├── scan.js
│       └── reports.js
├── server.js                     # Express REST API that calls the stored procedures
├── package.json
└── .env.example                  # database settings template
```

---

## How to run it

**You need:** MySQL 8.0 or later (with MySQL Workbench) and Node.js 18 or later.

1. **Create the database.** Open `database/qr_attendance_mysql.sql` in MySQL Workbench and run the whole script (the ⚡ button). It creates the `qr_attendance` database with sample students and courses.
2. **Set your database password.** Copy `.env.example` to a new file named `.env` and put your MySQL password in `DB_PASSWORD`.
3. **Install and start:**
   ```bash
   npm install
   npm start
   ```
4. **Open** http://localhost:3000 on the laptop.

**To scan with a real phone:** connect the phone to the same Wi-Fi as the laptop. When the server starts, it prints a line like `On the same Wi-Fi, open: http://192.168.1.5:3000`. Open **that** address on the laptop, generate the QR code and scan it with the phone. If you use `localhost`, the QR link only works on the laptop itself.

Sample roll numbers: `MCA01`, `MCA02`, `MCA03`. MCA03 isn't enrolled in JS201, so you can test that error.

---

## How it works

### 1. Database design (`database/qr_attendance_mysql.sql`)

| Table | Purpose |
|---|---|
| `students` | One row per student; `roll_no` is UNIQUE |
| `courses` | One row per course |
| `enrollments` | Which student takes which course (many-to-many); composite primary key `(student_id, course_id)` |
| `sessions` | One row per lecture; `qr_token` (UUID) is what the QR code points to; `expires_at` sets how long it's valid |
| `attendance` | One row per student per session present |

**Preventing duplicates:** `attendance` has `UNIQUE KEY (session_id, student_id)`, so the database itself refuses a second check-in for the same session. That holds even if two requests arrive at the same moment.

**Indexes:** `idx_sessions_course_date` speeds up "sessions for this course" lookups, and `idx_attendance_student` speeds up per-student reports.

### 2. Stored procedures

**`create_session(course_id, valid_minutes)`**
- Checks that the course exists, otherwise `SIGNAL SQLSTATE '45000'` with *Course not found*.
- Generates a random token with `UUID()`, so codes can't be guessed.
- Inserts the session with `expires_at = NOW() + INTERVAL n MINUTE` and returns `session_id` and `qr_token`.

**`mark_attendance(token, student_id)`** runs four checks in order:
1. Token exists, otherwise *Invalid QR code*
2. `NOW()` is before `expires_at`, otherwise *QR code has expired*
3. Student is enrolled in that course (`NOT EXISTS` on `enrollments`), otherwise *Student is not enrolled in this course*
4. `INSERT` into `attendance`. If the unique key rejects it (MySQL error **1062**), an `EXIT HANDLER` catches it and returns *Attendance already marked for this session*.

`SIGNAL SQLSTATE '45000'` is MySQL's way of raising a custom error. The Node server recognises SQLSTATE 45000 and sends the message to the browser as a normal error (HTTP 400).

**`attendance_report(course_id)`** uses a **CTE** (`WITH pct AS (...)`) to count total sessions and attended sessions per student:
- `LEFT JOIN sessions` and `LEFT JOIN attendance` keep students with **zero** attendance in the result. An inner join would drop them.
- `COUNT(a.attendance_id)` counts only real attendance rows, because `COUNT(column)` ignores NULLs.
- `NULLIF(total, 0)` avoids dividing by zero when a course has no sessions yet.

### 3. Report queries

- **Present per session:** `GROUP BY` session with `COUNT(attendance_id)`.
- **Below 75%:** the same CTE, then `RANK() OVER (PARTITION BY course_id ORDER BY attended/total)`. This ranks students from lowest attendance **within each course**, and unlike GROUP BY it keeps every row. Students with equal attendance get the same rank.

### 4. Backend API (`server.js`)

| Method & path | What it does |
|---|---|
| `GET /api/courses` | List courses for the dropdowns |
| `POST /api/sessions` | `CALL create_session`, builds the scan link and returns it as a QR image |
| `GET /api/sessions/by-token/:token` | Course name and date for the student page |
| `GET /api/sessions/:id/present` | Live present list |
| `POST /api/attendance` | Looks up the roll number, then `CALL mark_attendance` |
| `GET /api/reports/course/:id` | `CALL attendance_report` |
| `GET /api/reports/low-attendance` | Below-75% query with `RANK()` |
| `GET /api/reports/daily` | Present per session |

Points worth knowing:
- **Connection pool** (`mysql.createPool`) reuses database connections instead of opening a new one for every request.
- **Parameterised queries** (`?` placeholders) keep user input separate from the SQL, which prevents **SQL injection**.
- **The QR image is made on the server** with the `qrcode` package (`QRCode.toDataURL`). The link inside uses the address the teacher opened, so phones on the same Wi-Fi can reach it.
- **The countdown uses MySQL's own clock** (`TIMESTAMPDIFF(SECOND, NOW(), expires_at)`), so it's correct even if the laptop and phone are set to different time zones.
- **Bootstrap is served from `node_modules`**, so the app also works on a classroom network without internet.

### 5. Front end (`public/`)

- **`api.js`** has shared helpers. `api()` wraps `fetch` and throws the server's error message. `fillTable()` builds table rows with `textContent` instead of `innerHTML`, so data from the database can't inject HTML (protection against XSS).
- **`teacher.js`** posts the form, shows the QR image, runs the countdown with `setInterval`, and polls the present list every 5 seconds.
- **`scan.js`** reads `?token=` from the URL with `URLSearchParams`, hides the token field when it was scanned, remembers the roll number in `localStorage`, and shows the procedure's message as a green or red alert.
- **`reports.js`** loads the three reports in parallel with `Promise.all` and colours the percentage badges red below 75%.

---

## Possible improvements

- Teacher login, so only staff can start sessions
- Store a phone/device ID to stop one student marking attendance for a friend
- Export reports to Excel/CSV
