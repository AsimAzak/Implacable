import initSqlJs from 'sql.js';
import { migrations, setDatabaseForTesting } from '../../src/database/database.js';

let SQL;

class TestDatabase {
  constructor(sqlDatabase) {
    this.sqlDatabase = sqlDatabase;
  }

  async query(sql, values = []) {
    const statement = this.sqlDatabase.prepare(sql);
    try {
      if (values.length) {
        statement.bind(values);
      }
      const rows = [];
      while (statement.step()) {
        rows.push(statement.getAsObject());
      }
      return { values: rows };
    } finally {
      statement.free();
    }
  }

  async run(sql, values = []) {
    this.sqlDatabase.run(sql, values);
    return { changes: { changes: this.sqlDatabase.getRowsModified() } };
  }

  async execute(sql) {
    this.sqlDatabase.exec(sql);
  }

  export() {
    return this.sqlDatabase.export();
  }
}

// The browser sql.js build has no FTS5, exactly like the app's web storage.
const withoutFts = (statements) =>
  statements.filter((statement) => !/memories_fts|CREATE TRIGGER memories_/.test(statement));

export function applyMigrations(connection, { from = 0, to = Infinity } = {}) {
  for (const migration of migrations) {
    if (migration.toVersion > from && migration.toVersion <= to) {
      for (const statement of withoutFts(migration.statements)) {
        connection.sqlDatabase.run(statement);
      }
    }
  }
}

export async function createTestDatabase({ upToVersion = Infinity, bytes } = {}) {
  SQL ??= await initSqlJs();
  const connection = new TestDatabase(bytes ? new SQL.Database(bytes) : new SQL.Database());
  connection.sqlDatabase.run('PRAGMA foreign_keys = ON');
  if (!bytes) {
    applyMigrations(connection, { to: upToVersion });
  }
  setDatabaseForTesting(connection);
  return connection;
}
