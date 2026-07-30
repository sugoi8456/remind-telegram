const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const telegram = require('../telegram');

const router = express.Router();

router.get('/', (req, res) => {
  const tasks = db.prepare('SELECT * FROM tasks ORDER BY due_at ASC').all();
  res.json(tasks.map(serialize));
});

router.post('/', async (req, res) => {
  const { title, category, priority, due } = req.body;
  if (!title || !category || !priority || !due) {
    return res.status(400).json({ error: 'ต้องระบุ title, category, priority, due' });
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO tasks (id, title, category, priority, due_at, done, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(id, title, category, priority, new Date(due).toISOString(), now);

  const cfg = db.prepare('SELECT * FROM config WHERE id = 1').get();
  if (cfg.assign_enabled && telegram.isConnected()) {
    const message = `📌 บันทึกภารกิจใหม่: "${title}"`;
    try {
      await telegram.sendMessage(message);
      db.prepare('INSERT INTO notification_log (task_id, type, message, sent_at) VALUES (?, ?, ?, ?)')
        .run(id, 'assign', message, new Date().toISOString());
    } catch (e) {
      console.error('[tasks] ส่งแจ้งเตือนมอบหมายงานล้มเหลว:', e.message);
    }
  }

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  res.status(201).json(serialize(task));
});

router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'ไม่พบภารกิจนี้' });

  const { title, category, priority, due, done } = req.body;
  db.prepare(`
    UPDATE tasks SET
      title = COALESCE(?, title),
      category = COALESCE(?, category),
      priority = COALESCE(?, priority),
      due_at = COALESCE(?, due_at),
      done = COALESCE(?, done)
    WHERE id = ?
  `).run(
    title ?? null,
    category ?? null,
    priority ?? null,
    due ? new Date(due).toISOString() : null,
    typeof done === 'boolean' ? (done ? 1 : 0) : null,
    req.params.id
  );

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id);
  res.json(serialize(task));
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

function serialize(t) {
  return {
    id: t.id,
    title: t.title,
    category: t.category,
    priority: t.priority,
    due: t.due_at,
    done: !!t.done,
  };
}

module.exports = router;
