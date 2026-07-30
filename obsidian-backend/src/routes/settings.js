const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/', (req, res) => {
  const cfg = db.prepare('SELECT * FROM config WHERE id = 1').get();
  res.json(serialize(cfg));
});

router.put('/', (req, res) => {
  const {
    reminder_enabled,
    reminder_offset_minutes,
    overdue_enabled,
    digest_enabled,
    digest_hour_local,
    assign_enabled,
  } = req.body;

  db.prepare(`
    UPDATE config SET
      reminder_enabled = COALESCE(?, reminder_enabled),
      reminder_offset_minutes = COALESCE(?, reminder_offset_minutes),
      overdue_enabled = COALESCE(?, overdue_enabled),
      digest_enabled = COALESCE(?, digest_enabled),
      digest_hour_local = COALESCE(?, digest_hour_local),
      assign_enabled = COALESCE(?, assign_enabled)
    WHERE id = 1
  `).run(
    boolToInt(reminder_enabled),
    reminder_offset_minutes ?? null,
    boolToInt(overdue_enabled),
    boolToInt(digest_enabled),
    digest_hour_local ?? null,
    boolToInt(assign_enabled)
  );

  const cfg = db.prepare('SELECT * FROM config WHERE id = 1').get();
  res.json(serialize(cfg));
});

function boolToInt(v) {
  return typeof v === 'boolean' ? (v ? 1 : 0) : null;
}

function serialize(cfg) {
  return {
    reminder_enabled: !!cfg.reminder_enabled,
    reminder_offset_minutes: cfg.reminder_offset_minutes,
    overdue_enabled: !!cfg.overdue_enabled,
    digest_enabled: !!cfg.digest_enabled,
    digest_hour_local: cfg.digest_hour_local,
    assign_enabled: !!cfg.assign_enabled,
  };
}

module.exports = router;
