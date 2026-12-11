import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
} from '@capacitor-community/sqlite';
import { openWebDatabase } from './webDatabase.js';

const DATABASE_NAME = 'shipfu';
export const DATABASE_VERSION = 3;

export const migrations = [
  {
    toVersion: 1,
    statements: [
      `CREATE TABLE tasks (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
        description TEXT NOT NULL DEFAULT '',
        priority TEXT NOT NULL DEFAULT 'normal'
          CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'completed')),
        due_date TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        CHECK (
          (status = 'pending' AND completed_at IS NULL) OR
          (status = 'completed' AND completed_at IS NOT NULL)
        )
      )`,
      'CREATE INDEX tasks_status_due_date_idx ON tasks (status, due_date)',
      'CREATE INDEX tasks_status_priority_idx ON tasks (status, priority)',
      `CREATE TABLE conversations (
        id TEXT PRIMARY KEY NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 4000),
        created_at TEXT NOT NULL
      )`,
      'CREATE INDEX conversations_created_at_idx ON conversations (created_at, id)',
      `CREATE TABLE memories (
        id TEXT PRIMARY KEY NOT NULL,
        category TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 80),
        content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 5000),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      'CREATE INDEX memories_category_updated_at_idx ON memories (category, updated_at)',
      `CREATE TABLE settings (
        key TEXT PRIMARY KEY NOT NULL CHECK (length(trim(key)) BETWEEN 1 AND 100),
        value TEXT NOT NULL
      )`,
    ],
  },
  {
    toVersion: 2,
    statements: [
      `CREATE TABLE conversation_context (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        summary TEXT NOT NULL DEFAULT '',
        covered_through TEXT,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE api_usage (
        id TEXT PRIMARY KEY NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        cached_input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        request_type TEXT NOT NULL,
        tool_usage TEXT NOT NULL DEFAULT '',
        estimated_cost REAL,
        created_at TEXT NOT NULL
      )`,
      'CREATE INDEX api_usage_created_at_idx ON api_usage (created_at)',
      'CREATE INDEX api_usage_model_idx ON api_usage (model)',
      `CREATE VIRTUAL TABLE memories_fts USING fts5(
        category, content, content='memories', content_rowid='rowid',
        tokenize='porter unicode61'
      )`,
      `INSERT INTO memories_fts(rowid, category, content)
       SELECT rowid, category, content FROM memories`,
      `CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, category, content) VALUES (new.rowid, new.category, new.content);
      END`,
      `CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, category, content) VALUES ('delete', old.rowid, old.category, old.content);
      END`,
      `CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, category, content) VALUES ('delete', old.rowid, old.category, old.content);
        INSERT INTO memories_fts(rowid, category, content) VALUES (new.rowid, new.category, new.content);
      END`,
    ],
  },
  {
    // Additive only: one new nullable column and six new tables.
    toVersion: 3,
    statements: [
      'ALTER TABLE conversations ADD COLUMN expression TEXT',
      `CREATE TABLE notebook_entries (
        id TEXT PRIMARY KEY NOT NULL,
        entry_type TEXT NOT NULL DEFAULT 'note'
          CHECK (entry_type IN ('note', 'idea', 'task', 'reminder', 'reference', 'observation')),
        title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
        content TEXT NOT NULL DEFAULT '' CHECK (length(content) <= 5000),
        category TEXT NOT NULL DEFAULT 'General' CHECK (length(trim(category)) BETWEEN 1 AND 60),
        tags TEXT NOT NULL DEFAULT '' CHECK (length(tags) <= 300),
        due_date TEXT,
        pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
        completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
        completed_at TEXT,
        source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'chat')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (completed = 0 OR entry_type IN ('task', 'reminder'))
      )`,
      'CREATE INDEX notebook_entries_pinned_updated_idx ON notebook_entries (pinned, updated_at)',
      'CREATE INDEX notebook_entries_category_idx ON notebook_entries (category)',
      'CREATE INDEX notebook_entries_type_idx ON notebook_entries (entry_type, completed)',
      'CREATE INDEX notebook_entries_due_date_idx ON notebook_entries (due_date)',
      `CREATE TABLE habits (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
        description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
        frequency TEXT NOT NULL DEFAULT 'daily'
          CHECK (frequency IN ('daily', 'selected_days', 'weekly')),
        weekdays TEXT NOT NULL DEFAULT '',
        weekly_target INTEGER CHECK (weekly_target IS NULL OR weekly_target BETWEEN 1 AND 7),
        target TEXT NOT NULL DEFAULT '' CHECK (length(target) <= 80),
        reminder_time TEXT,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        start_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      'CREATE INDEX habits_active_idx ON habits (active, name)',
      `CREATE TABLE habit_completions (
        id TEXT PRIMARY KEY NOT NULL,
        habit_id TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
        completed_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (habit_id, completed_date)
      )`,
      'CREATE INDEX habit_completions_date_idx ON habit_completions (completed_date)',
      `CREATE TABLE focus_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        phase TEXT NOT NULL DEFAULT 'focus'
          CHECK (phase IN ('focus', 'short_break', 'long_break')),
        label TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 100),
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        project TEXT NOT NULL DEFAULT '' CHECK (length(project) <= 100),
        planned_seconds INTEGER NOT NULL CHECK (planned_seconds BETWEEN 60 AND 28800),
        state TEXT NOT NULL CHECK (state IN ('running', 'paused', 'completed', 'ended')),
        started_at TEXT NOT NULL,
        segment_started_at TEXT,
        accumulated_ms INTEGER NOT NULL DEFAULT 0 CHECK (accumulated_ms >= 0),
        ended_at TEXT,
        actual_seconds INTEGER CHECK (actual_seconds IS NULL OR actual_seconds >= 0),
        local_date TEXT NOT NULL
      )`,
      'CREATE INDEX focus_sessions_state_idx ON focus_sessions (state)',
      'CREATE INDEX focus_sessions_local_date_idx ON focus_sessions (local_date, phase, state)',
      'CREATE INDEX focus_sessions_task_idx ON focus_sessions (task_id)',
      `CREATE TABLE briefing_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        morning_enabled INTEGER NOT NULL DEFAULT 0 CHECK (morning_enabled IN (0, 1)),
        morning_time TEXT NOT NULL DEFAULT '08:00',
        evening_enabled INTEGER NOT NULL DEFAULT 0 CHECK (evening_enabled IN (0, 1)),
        evening_time TEXT NOT NULL DEFAULT '20:30',
        reschedule_policy TEXT NOT NULL DEFAULT 'ask' CHECK (reschedule_policy IN ('ask', 'never')),
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE daily_reviews (
        id TEXT PRIMARY KEY NOT NULL,
        review_date TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('morning', 'evening')),
        ai_commentary TEXT NOT NULL DEFAULT '',
        fingerprint TEXT NOT NULL DEFAULT '',
        reschedule_decision TEXT NOT NULL DEFAULT 'none'
          CHECK (reschedule_decision IN ('none', 'rescheduled', 'kept')),
        rescheduled_count INTEGER NOT NULL DEFAULT 0,
        acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (review_date, kind)
      )`,
    ],
  },
];

const sqlite = new SQLiteConnection(CapacitorSQLite);
let database;
let initialization;

async function openNativeDatabase() {
  const { result: connectionExists } = await sqlite.isConnection(
    DATABASE_NAME,
    false,
  );
  let connection;

  if (connectionExists) {
    connection = await sqlite.retrieveConnection(DATABASE_NAME, false);
    const { result: isOpen } = await connection.isDBOpen();
    if (!isOpen) {
      await connection.open();
    }
  } else {
    await sqlite.addUpgradeStatement(DATABASE_NAME, migrations);
    connection = await sqlite.createConnection(
      DATABASE_NAME,
      false,
      'no-encryption',
      DATABASE_VERSION,
      false,
    );
    await connection.open();
  }

  const { version } = await connection.getVersion();
  if (version !== DATABASE_VERSION) {
    throw new Error(
      `Database migration stopped at version ${version ?? 'unknown'}; expected ${DATABASE_VERSION}.`,
    );
  }

  await connection.execute('PRAGMA foreign_keys = ON');

  return connection;
}

export async function initializeDatabase() {
  if (database) {
    return database;
  }

  if (!initialization) {
    initialization =
      Capacitor.getPlatform() === 'web'
        ? openWebDatabase(migrations, DATABASE_VERSION)
        : openNativeDatabase();
  }

  try {
    database = await initialization;
    return database;
  } catch (error) {
    initialization = undefined;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to initialize local SQLite storage: ${reason}`, {
      cause: error,
    });
  }
}

export function getDatabase() {
  if (!database) {
    throw new Error('SQLite storage has not been initialized.');
  }

  return database;
}

/** Test seam: lets unit tests run the real services against an in-memory SQLite. */
export function setDatabaseForTesting(connection) {
  database = connection;
}
