import { getDatabase } from '../database/database.js';
import {
  createId,
  optionalText,
  requireText,
  validateDateOnly,
  ValidationError,
} from './validation.js';
import { invalidateDailyBriefingCache } from './settings.js';

export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const TASK_STATUSES = ['pending', 'completed'];
export const TASK_SORTS = ['due', 'priority', 'newest', 'oldest'];

const priorityOrder =
  "CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END";

const sortOrder = {
  due: `CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date ASC, ${priorityOrder}, created_at DESC`,
  priority: `${priorityOrder}, CASE WHEN due_date IS NULL THEN 1 ELSE 0 END, due_date ASC, created_at DESC`,
  newest: 'created_at DESC, id DESC',
  oldest: 'created_at ASC, id ASC',
};

function validateId(id) {
  return requireText(id, 'Task ID', 80);
}

function normalizeTask(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Task details are required.');
  }

  const title = requireText(input.title, 'Title', 160);
  const description = optionalText(input.description, 'Description', 1000);
  const priority = input.priority ?? 'normal';

  if (!TASK_PRIORITIES.includes(priority)) {
    throw new ValidationError('Choose a valid task priority.');
  }

  const dueDate = validateDateOnly(input.due_date ?? null);
  return { title, description, priority, dueDate };
}

function rowsFrom(result) {
  return result.values ?? [];
}

async function getTaskRow(id) {
  const result = await getDatabase().query(
    'SELECT * FROM tasks WHERE id = ?',
    [validateId(id)],
  );
  return rowsFrom(result)[0] ?? null;
}

export async function listTasks({ status = 'pending', sort = 'due' } = {}) {
  if (!['all', ...TASK_STATUSES].includes(status)) {
    throw new ValidationError('Choose a valid task filter.');
  }
  if (!TASK_SORTS.includes(sort)) {
    throw new ValidationError('Choose a valid task sort order.');
  }

  const whereClause = status === 'all' ? '' : 'WHERE status = ?';
  const values = status === 'all' ? [] : [status];
  const result = await getDatabase().query(
    `SELECT * FROM tasks ${whereClause} ORDER BY ${sortOrder[sort]}`,
    values,
  );

  return rowsFrom(result);
}

export async function getTask(id) {
  const task = await getTaskRow(id);
  if (!task) {
    throw new Error('That task no longer exists.');
  }
  return task;
}

export async function createTask(input, { id } = {}) {
  const task = normalizeTask(input);
  const taskId = id === undefined ? createId() : requireText(id, 'Task ID', 80);
  const now = new Date().toISOString();

  await invalidateDailyBriefingCache();
  if (id !== undefined) {
    const existing = await getTaskRow(taskId);
    if (existing) {
      if (
        existing.title !== task.title ||
        existing.description !== task.description ||
        existing.priority !== task.priority ||
        existing.due_date !== task.dueDate
      ) {
        throw new Error('This task request conflicts with an existing task.');
      }
      return existing;
    }
  }

  await getDatabase().run(
    `INSERT INTO tasks (
      id, title, description, priority, status, due_date,
      created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, NULL)`,
    [
      taskId,
      task.title,
      task.description,
      task.priority,
      task.dueDate,
      now,
      now,
    ],
  );

  return getTask(taskId);
}

export async function updateTask(id, input) {
  const task = normalizeTask(input);
  await invalidateDailyBriefingCache();
  const result = await getDatabase().run(
    `UPDATE tasks
     SET title = ?, description = ?, priority = ?, due_date = ?, updated_at = ?
     WHERE id = ?`,
    [
      task.title,
      task.description,
      task.priority,
      task.dueDate,
      new Date().toISOString(),
      validateId(id),
    ],
  );

  if (result.changes?.changes !== 1) {
    throw new Error('Task could not be updated because it no longer exists.');
  }

  return getTask(id);
}

export async function setTaskStatus(id, status) {
  if (!TASK_STATUSES.includes(status)) {
    throw new ValidationError('Choose a valid task status.');
  }

  const now = new Date().toISOString();
  await invalidateDailyBriefingCache();
  const result = await getDatabase().run(
    `UPDATE tasks
     SET status = ?, completed_at = ?, updated_at = ?
     WHERE id = ?`,
    [
      status,
      status === 'completed' ? now : null,
      now,
      validateId(id),
    ],
  );

  if (result.changes?.changes !== 1) {
    throw new Error('Task could not be changed because it no longer exists.');
  }

  return getTask(id);
}

export async function deleteTask(id) {
  await invalidateDailyBriefingCache();
  const result = await getDatabase().run('DELETE FROM tasks WHERE id = ?', [
    validateId(id),
  ]);

  if (result.changes?.changes !== 1) {
    throw new Error('Task could not be deleted because it no longer exists.');
  }
}

export async function getDashboardSummary(today) {
  const date = validateDateOnly(today, 'Dashboard date');
  const db = getDatabase();

  const countResult = await db.query(
    `SELECT
      COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
      COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_count
     FROM tasks`,
  );
  const todayResult = await db.query(
    `SELECT * FROM tasks
     WHERE status = 'pending' AND due_date = ?
     ORDER BY ${priorityOrder}, created_at ASC`,
    [date],
  );
  const overdueResult = await db.query(
    `SELECT * FROM tasks
     WHERE status = 'pending' AND due_date < ?
     ORDER BY due_date ASC, ${priorityOrder}, created_at ASC`,
    [date],
  );
  const upcomingResult = await db.query(
    `SELECT * FROM tasks
     WHERE status = 'pending' AND due_date > ?
     ORDER BY due_date ASC, ${priorityOrder}, created_at ASC
     LIMIT 5`,
    [date],
  );

  const counts = rowsFrom(countResult)[0] ?? {
    pending_count: 0,
    completed_count: 0,
  };

  return {
    todayTasks: rowsFrom(todayResult),
    overdueTasks: rowsFrom(overdueResult),
    upcomingTasks: rowsFrom(upcomingResult),
    pendingCount: Number(counts.pending_count),
    completedCount: Number(counts.completed_count),
  };
}

export async function listTasksCompletedOn(dateValue) {
  const date = validateDateOnly(dateValue, 'Completion date');
  const [year, month, day] = date.split('-').map(Number);
  const start = new Date(year, month - 1, day).toISOString();
  const end = new Date(year, month - 1, day + 1).toISOString();
  const result = await getDatabase().query(
    `SELECT * FROM tasks
     WHERE status = 'completed' AND completed_at >= ? AND completed_at < ?
     ORDER BY completed_at ASC`,
    [start, end],
  );
  return rowsFrom(result);
}

export async function listTaskReminders(today, throughDate, limit = 100) {
  const start = validateDateOnly(today, 'Reminder start date');
  const end = validateDateOnly(throughDate, 'Reminder end date');
  if (end < start || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError('The reminder date range or result limit is invalid.');
  }
  const result = await getDatabase().query(
    `SELECT id, title, priority, due_date
     FROM tasks
    WHERE status = 'pending' AND due_date >= ? AND due_date <= ?
     ORDER BY due_date ASC, ${priorityOrder}, created_at ASC
     LIMIT ?`,
    [start, end, limit],
  );
  return rowsFrom(result);
}

export async function listWidgetTasks(today, limit = 3) {
  const date = validateDateOnly(today, 'Widget task date');
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new ValidationError('The widget task limit is invalid.');
  }
  const result = await getDatabase().query(
    `SELECT id, title, priority, due_date
     FROM tasks
     WHERE status = 'pending'
     ORDER BY CASE WHEN due_date IS NULL THEN 2 WHEN due_date < ? THEN 0 ELSE 1 END,
       due_date ASC, ${priorityOrder}, created_at ASC
     LIMIT ?`,
    [date, limit],
  );
  return rowsFrom(result);
}
