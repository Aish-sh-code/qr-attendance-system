-- =====================================================================
-- QR Code Attendance System — MySQL 8 database layer
-- Run in MySQL Workbench or the mysql command line (MySQL 8.0+ needed
-- for CTEs and window functions).
-- =====================================================================

DROP DATABASE IF EXISTS qr_attendance;
CREATE DATABASE qr_attendance;
USE qr_attendance;

-- ---------- 1. Tables ----------
CREATE TABLE students (
  student_id  INT AUTO_INCREMENT PRIMARY KEY,
  roll_no     VARCHAR(20)  NOT NULL UNIQUE,
  name        VARCHAR(100) NOT NULL,
  email       VARCHAR(100) UNIQUE
);

CREATE TABLE courses (
  course_id    INT AUTO_INCREMENT PRIMARY KEY,
  course_code  VARCHAR(20)  NOT NULL UNIQUE,
  course_name  VARCHAR(100) NOT NULL
);

-- Which student is in which course (many-to-many)
CREATE TABLE enrollments (
  student_id  INT NOT NULL,
  course_id   INT NOT NULL,
  PRIMARY KEY (student_id, course_id),
  FOREIGN KEY (student_id) REFERENCES students(student_id),
  FOREIGN KEY (course_id)  REFERENCES courses(course_id)
);

-- One row per lecture; qr_token is what the QR code contains
CREATE TABLE sessions (
  session_id    INT AUTO_INCREMENT PRIMARY KEY,
  course_id     INT      NOT NULL,
  session_date  DATE     NOT NULL,
  qr_token      CHAR(36) NOT NULL UNIQUE,
  expires_at    DATETIME NOT NULL,
  FOREIGN KEY (course_id) REFERENCES courses(course_id)
);

CREATE TABLE attendance (
  attendance_id  INT AUTO_INCREMENT PRIMARY KEY,
  session_id     INT      NOT NULL,
  student_id     INT      NOT NULL,
  marked_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_session_student (session_id, student_id),   -- blocks duplicate check-ins
  FOREIGN KEY (session_id) REFERENCES sessions(session_id),
  FOREIGN KEY (student_id) REFERENCES students(student_id)
);

-- ---------- 2. Indexes for frequent filters ----------
CREATE INDEX idx_sessions_course_date ON sessions(course_id, session_date);
CREATE INDEX idx_attendance_student   ON attendance(student_id);

-- ---------- 3. Stored procedures ----------
DELIMITER //

-- Creates a lecture session with a unique, time-limited QR token
CREATE PROCEDURE create_session(IN p_course_id INT, IN p_valid_minutes INT)
BEGIN
  DECLARE v_token CHAR(36) DEFAULT UUID();

  IF NOT EXISTS (SELECT 1 FROM courses WHERE course_id = p_course_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Course not found';
  END IF;

  INSERT INTO sessions (course_id, session_date, qr_token, expires_at)
  VALUES (p_course_id, CURDATE(), v_token, NOW() + INTERVAL p_valid_minutes MINUTE);

  SELECT LAST_INSERT_ID() AS session_id, v_token AS qr_token;   -- front end turns qr_token into the QR image
END //

-- Called when a student scans the QR code
CREATE PROCEDURE mark_attendance(IN p_token CHAR(36), IN p_student_id INT)
BEGIN
  DECLARE v_session_id INT DEFAULT NULL;
  DECLARE v_course_id  INT DEFAULT NULL;
  DECLARE v_expires    DATETIME DEFAULT NULL;

  -- 1062 = duplicate key: the unique constraint caught a second scan
  DECLARE EXIT HANDLER FOR 1062
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Attendance already marked for this session';

  SELECT session_id, course_id, expires_at
    INTO v_session_id, v_course_id, v_expires
  FROM sessions
  WHERE qr_token = p_token;

  IF v_session_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid QR code';
  END IF;

  IF NOW() > v_expires THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'QR code has expired';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM enrollments
                 WHERE student_id = p_student_id AND course_id = v_course_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Student is not enrolled in this course';
  END IF;

  INSERT INTO attendance (session_id, student_id) VALUES (v_session_id, p_student_id);
  SELECT 'Attendance marked' AS message;
END //

-- Attendance % per student for one course
CREATE PROCEDURE attendance_report(IN p_course_id INT)
BEGIN
  WITH pct AS (
    SELECT e.student_id,
           COUNT(se.session_id)   AS total_sessions,
           COUNT(a.attendance_id) AS attended
    FROM enrollments e
    LEFT JOIN sessions   se ON se.course_id = e.course_id
    LEFT JOIN attendance a  ON a.session_id = se.session_id
                           AND a.student_id = e.student_id
    WHERE e.course_id = p_course_id
    GROUP BY e.student_id
  )
  SELECT s.roll_no, s.name, p.attended, p.total_sessions,
         ROUND(100 * p.attended / NULLIF(p.total_sessions, 0), 2) AS attendance_pct
  FROM pct p
  JOIN students s ON s.student_id = p.student_id
  ORDER BY attendance_pct;
END //

DELIMITER ;

-- ---------- 4. Sample data ----------
INSERT INTO students (roll_no, name, email) VALUES
  ('MCA01', 'Amit Joshi',   'amit@example.com'),
  ('MCA02', 'Priya Shinde', 'priya@example.com'),
  ('MCA03', 'Rohan More',   'rohan@example.com');

INSERT INTO courses (course_code, course_name) VALUES
  ('DBMS101', 'Database Management'),
  ('JS201',   'JavaScript Programming');

INSERT INTO enrollments VALUES (1,1),(2,1),(3,1),(1,2),(2,2);

-- Past sessions with fixed tokens so the reports have data
INSERT INTO sessions (course_id, session_date, qr_token, expires_at) VALUES
  (1, CURDATE() - INTERVAL 3 DAY, UUID(), NOW() - INTERVAL 3 DAY),
  (1, CURDATE() - INTERVAL 2 DAY, UUID(), NOW() - INTERVAL 2 DAY),
  (1, CURDATE() - INTERVAL 1 DAY, UUID(), NOW() - INTERVAL 1 DAY),
  (2, CURDATE() - INTERVAL 1 DAY, UUID(), NOW() - INTERVAL 1 DAY);

INSERT INTO attendance (session_id, student_id) VALUES
  (1,1),(1,2),(1,3),
  (2,1),(2,2),
  (3,1),
  (4,1),(4,2);

-- ---------- 5. Try the procedures ----------
CALL create_session(1, 10);   -- copy the qr_token it returns

-- Mark attendance using the newest session's token
SET @tok = (SELECT qr_token FROM sessions ORDER BY session_id DESC LIMIT 1);
CALL mark_attendance(@tok, 2);       -- works
-- CALL mark_attendance(@tok, 2);    -- run again: 'Attendance already marked for this session'
-- CALL mark_attendance('bad-token', 1);  -- 'Invalid QR code'

CALL attendance_report(1);

-- ---------- 6. Report queries ----------
-- Daily: how many students were present in each session
SELECT se.session_id, se.session_date, c.course_name,
       COUNT(a.attendance_id) AS present
FROM sessions se
JOIN courses c        ON c.course_id  = se.course_id
LEFT JOIN attendance a ON a.session_id = se.session_id
GROUP BY se.session_id, se.session_date, c.course_name
ORDER BY se.session_date, se.session_id;

-- Monthly: present count per course per month
SELECT c.course_name,
       DATE_FORMAT(se.session_date, '%Y-%m') AS month,
       COUNT(a.attendance_id)               AS total_present
FROM sessions se
JOIN courses c         ON c.course_id  = se.course_id
LEFT JOIN attendance a ON a.session_id = se.session_id
GROUP BY c.course_name, DATE_FORMAT(se.session_date, '%Y-%m')
ORDER BY month, c.course_name;

-- Low attendance (< 75%), ranked lowest first within each course (CTE + window function)
WITH pct AS (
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
WHERE p.total_sessions > 0
  AND p.attended / p.total_sessions < 0.75
ORDER BY c.course_name, rank_lowest;
