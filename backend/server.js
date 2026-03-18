const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3001;
const DB_PATH = path.join(__dirname, 'database.sqlite');

app.use(cors());
app.use(express.json());

let db;

async function initDB() {
  const SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
    const cols = db.exec("PRAGMA table_info(students)");
    const hasSchool = cols[0]?.values.some(c => c[1] === 'school');
    if (!hasSchool) {
      db.run("ALTER TABLE students ADD COLUMN school TEXT");
      saveDB();
    }
  } else {
    db = new SQL.Database();
    db.run("CREATE TABLE IF NOT EXISTS students (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, school TEXT, grade TEXT, phone TEXT, price_per_hour REAL DEFAULT 0, total_paid REAL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)");
    db.run("CREATE TABLE IF NOT EXISTS consumptions (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, date DATE NOT NULL, time TIME, type TEXT DEFAULT '一对一', hours REAL DEFAULT 2, amount REAL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE)");
    saveDB();
  }
}

function saveDB() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function getStudents() {
  const r = db.exec("SELECT id, name, COALESCE(school,'') as school, grade, phone, price_per_hour, total_paid, created_at FROM students ORDER BY created_at DESC");
  return r[0]?.values.map(row => ({id: row[0], name: row[1], school: row[2], grade: row[3], phone: row[4], price_per_hour: row[5], total_paid: row[6], created_at: row[7]})) || [];
}

function getStats(sid) {
  const c = db.exec("SELECT SUM(amount) FROM consumptions WHERE student_id = " + sid);
  const p = db.exec("SELECT total_paid FROM students WHERE id = " + sid);
  const totalConsumed = c[0]?.values[0]?.[0] || 0;
  const totalPaid = p[0]?.values[0]?.[0] || 0;
  return {totalConsumed, remaining: totalPaid - totalConsumed};
}

app.get('/api/students', (req, res) => {
  try { res.json(getStudents().map(s => ({...s, ...getStats(s.id)}))); }
  catch (e) { res.status(500).json({error: e.message}); }
});

app.get('/api/students/:id', (req, res) => {
  try {
    const r = db.exec("SELECT id, name, COALESCE(school,'') as school, grade, phone, price_per_hour, total_paid, created_at FROM students WHERE id = " + req.params.id);
    if (!r[0]) return res.status(404).json({error: '学生不存在'});
    const row = r[0].values[0];
    const s = {id: row[0], name: row[1], school: row[2], grade: row[3], phone: row[4], price_per_hour: row[5], total_paid: row[6], created_at: row[7]};
    res.json({...s, ...getStats(s.id)});
  } catch (e) { res.status(500).json({error: e.message}); }
});

app.get('/api/students/search/:name', (req, res) => {
  try {
    const r = db.exec("SELECT id, name, COALESCE(school,'') as school, grade, phone, price_per_hour, total_paid, created_at FROM students WHERE name LIKE '%" + req.params.name + "%'");
    const students = r[0]?.values.map(row => ({id: row[0], name: row[1], school: row[2], grade: row[3], phone: row[4], price_per_hour: row[5], total_paid: row[6], created_at: row[7]})) || [];
    res.json(students.map(s => ({...s, ...getStats(s.id)})));
  } catch (e) { res.status(500).json({error: e.message}); }
});

app.post('/api/students', (req, res) => {
  try {
    const {name, school, grade, phone, price_per_hour, total_paid} = req.body;
    db.run("INSERT INTO students (name, school, grade, phone, price_per_hour, total_paid) VALUES (?, ?, ?, ?, ?, ?)", [name, school || '', grade, phone, price_per_hour || 0, total_paid || 0]);
    const id = db.exec("SELECT last_insert_rowid()")[0].values[0][0];
    saveDB();
    res.json({id, name, school: school || '', grade, phone, price_per_hour: price_per_hour || 0, total_paid: total_paid || 0, totalConsumed: 0, remaining: total_paid || 0});
  } catch (e) { res.status(500).json({error: e.message}); }
});

app.put('/api/students/:id', (req, res) => {
  try {
    const {name, school, grade, phone, price_per_hour, total_paid} = req.body;
    db.run("UPDATE students SET name=?, school=?, grade=?, phone=?, price_per_hour=?, total_paid=? WHERE id=?", [name, school || '', grade, phone, price_per_hour, total_paid, req.params.id]);
    saveDB();
    const r = db.exec("SELECT id, name, COALESCE(school,'') as school, grade, phone, price_per_hour, total_paid, created_at FROM students WHERE id = " + req.params.id);
    const row = r[0].values[0];
    const s = {id: row[0], name: row[1], school: row[2], grade: row[3], phone: row[4], price_per_hour: row[5], total_paid: row[6], created_at: row[7]};
    res.json({...s, ...getStats(s.id)});
  } catch (e) { res.status(500).json({error: e.message}); }
});

app.delete('/api/students/:id', (req, res) => {
  try { db.run("DELETE FROM consumptions WHERE student_id = " + req.params.id); db.run("DELETE FROM students WHERE id = " + req.params.id); saveDB(); res.json({success: true}); }
  catch (e) { res.status(500).json({error: e.message}); }
});

app.get('/api/students/:id/consumptions', (req, res) => {
  try {
    const r = db.exec("SELECT * FROM consumptions WHERE student_id = " + req.params.id + " ORDER BY date DESC, time DESC");
    const list = r[0]?.values.map(row => ({id: row[0], student_id: row[1], date: row[2], time: row[3], type: row[4], hours: row[5], amount: row[6], created_at: row[7]})) || [];
    res.json(list);
  } catch (e) { res.status(500).json({error: e.message}); }
});

app.post('/api/consumptions', (req, res) => {
  try {
    const {student_id, date, time, type, hours} = req.body;
    const student = db.exec("SELECT price_per_hour FROM students WHERE id = " + student_id);
    if (!student[0]) return res.status(404).json({error: '学生不存在'});
    const price = student[0].values[0][0];
    const hoursNum = hours || 2;
    const amount = price * hoursNum;
    db.run("INSERT INTO consumptions (student_id, date, time, type, hours, amount) VALUES (?, ?, ?, ?, ?, ?)", [student_id, date, time, type || '一对一', hoursNum, amount]);
    const id = db.exec("SELECT last_insert_rowid()")[0].values[0][0];
    saveDB();
    const r = db.exec("SELECT * FROM consumptions WHERE id = " + id);
    const row = r[0].values[0];
    res.json({id: row[0], student_id: row[1], date: row[2], time: row[3], type: row[4], hours: row[5], amount: row[6], created_at: row[7]});
  } catch (e) { res.status(500).json({error: e.message}); }
});

app.delete('/api/consumptions/:id', (req, res) => {
  try { db.run("DELETE FROM consumptions WHERE id = " + req.params.id); saveDB(); res.json({success: true}); }
  catch (e) { res.status(500).json({error: e.message}); }
});

app.listen(PORT, () => console.log(`服务器运行在 http://localhost:${PORT}`));

initDB();
