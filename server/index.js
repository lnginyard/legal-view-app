import cors from 'cors'
import express from 'express'
import multer from 'multer'
import path from 'node:path'
import fs from 'node:fs'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import Database from 'better-sqlite3'

const app = express()
const PORT = process.env.PORT || 4000
const JWT_SECRET = process.env.JWT_SECRET || 'dev_legal_view_secret'

const dataDir = path.resolve('server', 'data')
const uploadDir = path.resolve('server', 'uploads')
fs.mkdirSync(dataDir, { recursive: true })
fs.mkdirSync(uploadDir, { recursive: true })

const db = new Database(path.join(dataDir, 'legalview.db'))

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('client', 'lawyer', 'admin')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS lawyers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  tracks TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  assigned_lawyer_id INTEGER,
  track TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(assigned_lawyer_id) REFERENCES lawyers(id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  sender_role TEXT NOT NULL CHECK(sender_role IN ('user', 'lawyer', 'system')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(thread_id) REFERENCES chat_threads(id)
);

CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
`)

const existingLawyerCount = db.prepare('SELECT COUNT(*) as count FROM lawyers').get().count
if (existingLawyerCount === 0) {
  const insertLawyer = db.prepare(
    'INSERT INTO lawyers (name, title, tracks) VALUES (?, ?, ?)',
  )
  insertLawyer.run(
    'Ava Thompson',
    'Family & Housing Attorney',
    JSON.stringify(['family', 'housing', 'general']),
  )
  insertLawyer.run(
    'Ethan Patel',
    'Employment & Business Attorney',
    JSON.stringify(['employment', 'business', 'general']),
  )
  insertLawyer.run('Mia Rodriguez', 'Immigration Attorney', JSON.stringify(['immigration', 'general']))
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')
    cb(null, `${Date.now()}-${safeName}`)
  },
})
const upload = multer({ storage })

app.use(cors())
app.use(express.json())

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email, role: user.role }, JWT_SECRET, {
    expiresIn: '7d',
  })
}

function auth(req, res, next) {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing bearer token' })
  }

  try {
    const token = header.slice(7)
    const payload = jwt.verify(token, JWT_SECRET)
    req.user = { id: Number(payload.sub), email: payload.email, role: payload.role }
    return next()
  } catch {
    return res.status(401).json({ error: 'Invalid token' })
  }
}

function chooseLawyer(track) {
  const allLawyers = db.prepare('SELECT * FROM lawyers').all()
  const exact = allLawyers.find((lawyer) => {
    const tracks = JSON.parse(lawyer.tracks)
    return tracks.includes(track)
  })
  return exact || allLawyers[0]
}

function inferTrackFromQuestion(question) {
  const lower = String(question || '').toLowerCase()
  if (/(divorce|custody|child|marriage|spouse)/.test(lower)) return 'family'
  if (/(job|workplace|fired|harassment|wage|salary|employer)/.test(lower)) return 'employment'
  if (/(visa|green card|immigration|deport|citizenship|asylum)/.test(lower)) return 'immigration'
  if (/(rent|landlord|tenant|evict|lease|housing)/.test(lower)) return 'housing'
  if (/(contract|llc|startup|incorporat|business|nda)/.test(lower)) return 'business'
  return 'general'
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    message: 'Legal View API is running',
    frontend: 'http://localhost:5173',
    health: '/api/health',
  })
})

app.post('/api/auth/register', (req, res) => {
  const { email, password, role } = req.body
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' })
  }

  const normalizedRole = role === 'lawyer' || role === 'admin' ? role : 'client'
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email)
  if (existing) {
    return res.status(409).json({ error: 'Email already registered' })
  }

  const hash = bcrypt.hashSync(password, 10)
  const insert = db.prepare('INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)')
  const result = insert.run(email, hash, normalizedRole)
  const user = { id: Number(result.lastInsertRowid), email, role: normalizedRole }
  const token = signToken(user)
  return res.status(201).json({ token, user })
})

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' })
  }

  const user = db
    .prepare('SELECT id, email, role, password_hash FROM users WHERE email = ?')
    .get(email)
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' })
  }

  const isMatch = bcrypt.compareSync(password, user.password_hash)
  if (!isMatch) {
    return res.status(401).json({ error: 'Invalid credentials' })
  }

  const token = signToken(user)
  return res.json({ token, user: { id: user.id, email: user.email, role: user.role } })
})

app.get('/api/auth/me', auth, (req, res) => {
  res.json({ user: req.user })
})

app.get('/api/lawyers', auth, (_req, res) => {
  const rows = db.prepare('SELECT * FROM lawyers').all()
  const lawyers = rows.map((item) => ({ ...item, tracks: JSON.parse(item.tracks) }))
  res.json({ lawyers })
})

app.get('/api/chats', auth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT t.id, t.track, t.created_at, l.name as lawyer_name, l.title as lawyer_title
       FROM chat_threads t
       LEFT JOIN lawyers l ON l.id = t.assigned_lawyer_id
       WHERE t.user_id = ?
       ORDER BY t.id DESC`,
    )
    .all(req.user.id)
  res.json({ threads: rows })
})

app.get('/api/chats/:threadId/messages', auth, (req, res) => {
  const threadId = Number(req.params.threadId)
  const thread = db
    .prepare('SELECT id, user_id FROM chat_threads WHERE id = ?')
    .get(threadId)
  if (!thread) {
    return res.status(404).json({ error: 'Thread not found' })
  }
  if (thread.user_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden' })
  }

  const messages = db
    .prepare(
      'SELECT id, sender_role as role, content as text, created_at FROM chat_messages WHERE thread_id = ? ORDER BY id ASC',
    )
    .all(threadId)
  return res.json({ messages })
})

app.post('/api/chats/message', auth, (req, res) => {
  const { track, question, threadId } = req.body
  if (!question) {
    return res.status(400).json({ error: 'Question is required' })
  }

  let targetThreadId = Number(threadId || 0)
  let assignedLawyer = null

  if (!targetThreadId) {
    const detectedTrack = track && track !== 'general' ? track : inferTrackFromQuestion(question)
    assignedLawyer = chooseLawyer(detectedTrack)
    const createThread = db.prepare(
      'INSERT INTO chat_threads (user_id, assigned_lawyer_id, track) VALUES (?, ?, ?)',
    )
    const threadResult = createThread.run(req.user.id, assignedLawyer.id, detectedTrack)
    targetThreadId = Number(threadResult.lastInsertRowid)
  } else {
    const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(targetThreadId)
    if (!thread || thread.user_id !== req.user.id) {
      return res.status(404).json({ error: 'Thread not found' })
    }
    assignedLawyer = db.prepare('SELECT * FROM lawyers WHERE id = ?').get(thread.assigned_lawyer_id)
  }

  db.prepare(
    'INSERT INTO chat_messages (thread_id, sender_role, content) VALUES (?, ?, ?)',
  ).run(targetThreadId, 'user', question)

  const lawyerReply = `${assignedLawyer.name} (${assignedLawyer.title})\n\nInitial guidance: organize timeline facts, preserve evidence, and prepare all related documents for attorney review.`
  db.prepare(
    'INSERT INTO chat_messages (thread_id, sender_role, content) VALUES (?, ?, ?)',
  ).run(targetThreadId, 'lawyer', lawyerReply)

  const messages = db
    .prepare(
      'SELECT id, sender_role as role, content as text, created_at FROM chat_messages WHERE thread_id = ? ORDER BY id ASC',
    )
    .all(targetThreadId)

  return res.status(201).json({ threadId: targetThreadId, messages })
})

app.post('/api/uploads', auth, upload.array('documents', 10), (req, res) => {
  const files = req.files || []
  if (!files.length) {
    return res.status(400).json({ error: 'No files uploaded' })
  }

  const stmt = db.prepare(
    'INSERT INTO uploads (user_id, original_name, stored_name, mime_type, size) VALUES (?, ?, ?, ?, ?)',
  )

  const created = files.map((file) => {
    const result = stmt.run(
      req.user.id,
      file.originalname,
      file.filename,
      file.mimetype || 'application/octet-stream',
      file.size,
    )
    return {
      id: Number(result.lastInsertRowid),
      originalName: file.originalname,
      storedName: file.filename,
      mimeType: file.mimetype,
      size: file.size,
    }
  })

  return res.status(201).json({ uploads: created })
})

app.get('/api/uploads', auth, (req, res) => {
  const rows = db
    .prepare(
      'SELECT id, original_name as originalName, stored_name as storedName, mime_type as mimeType, size, created_at as createdAt FROM uploads WHERE user_id = ? ORDER BY id DESC',
    )
    .all(req.user.id)
  res.json({ uploads: rows })
})

app.listen(PORT, () => {
  console.log(`Legal View API listening on http://localhost:${PORT}`)
})