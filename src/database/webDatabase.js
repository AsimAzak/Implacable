import initSqlJs from 'sql.js';

const STORAGE_DATABASE = 'shipfu-web';
const STORAGE_VERSION = 1;
const STORAGE_TABLE = 'databases';

function openStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(STORAGE_DATABASE, STORAGE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORAGE_TABLE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB could not be opened.'));
    request.onblocked = () => reject(new Error('IndexedDB is blocked by another database operation.'));
  });
}

function readStoredDatabase(storage) {
  return new Promise((resolve, reject) => {
    const transaction = storage.transaction(STORAGE_TABLE, 'readonly');
    const request = transaction.objectStore(STORAGE_TABLE).get('shipfu');
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error ?? new Error('The saved database could not be read.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Reading the saved database was aborted.'));
  });
}

export class WebDatabase {
  constructor(sqlDatabase, storage) {
    this.sqlDatabase = sqlDatabase;
    this.storage = storage;
  }

  async persist() {
    const bytes = this.sqlDatabase.export();
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );

    await new Promise((resolve, reject) => {
      const transaction = this.storage.transaction(STORAGE_TABLE, 'readwrite');
      transaction.objectStore(STORAGE_TABLE).put(buffer, 'shipfu');
      transaction.oncomplete = resolve;
      transaction.onerror = () =>
        reject(transaction.error ?? new Error('The database could not be saved.'));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('Saving the database was aborted.'));
    });
  }

  async query(sql, values = []) {
    const statement = this.sqlDatabase.prepare(sql);
    try {
      if (values.length > 0) {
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
    const changes = this.sqlDatabase.getRowsModified();
    await this.persist();
    return { changes: { changes } };
  }

  async execute(sql) {
    this.sqlDatabase.exec(sql);
    await this.persist();
    return { changes: { changes: this.sqlDatabase.getRowsModified() } };
  }

  async getVersion() {
    const result = await this.query('PRAGMA user_version');
    return { version: Number(result.values[0]?.user_version ?? 0) };
  }

}

export async function openWebDatabase(migrations, databaseVersion) {
  const SQL = await initSqlJs({
    locateFile: (file) => `${import.meta.env.BASE_URL}assets/${file}`,
  });
  const storage = await openStorage();
  const storedDatabase = await readStoredDatabase(storage);
  const sourceBytes =
    storedDatabase instanceof ArrayBuffer
      ? new Uint8Array(storedDatabase)
      : storedDatabase
        ? new Uint8Array(storedDatabase.buffer, storedDatabase.byteOffset, storedDatabase.byteLength)
        : undefined;
  const sqlDatabase = sourceBytes
    ? new SQL.Database(sourceBytes)
    : new SQL.Database();
  const connection = new WebDatabase(sqlDatabase, storage);
  sqlDatabase.run('PRAGMA foreign_keys = ON');
  const { version } = await connection.getVersion();

  if (version > databaseVersion) {
    sqlDatabase.close();
    storage.close();
    throw new Error(
      `Database version ${version} is newer than the supported version ${databaseVersion}.`,
    );
  }

  try {
    if (version < databaseVersion) {
      sqlDatabase.run('BEGIN IMMEDIATE');
      try {
        for (const migration of migrations) {
          if (migration.toVersion <= version) {
            continue;
          }

          // The browser sql.js distribution used by Shipfu does not bundle
          // the optional FTS5 extension. Android SQLite gets the FTS5 index;
          // browser search uses the same complete archive with its fallback.
          const statements = migration.statements.filter((statement) =>
            !/memories_fts|CREATE TRIGGER memories_/.test(statement),
          );
          for (const statement of statements) {
            sqlDatabase.run(statement);
          }
          sqlDatabase.run(`PRAGMA user_version = ${migration.toVersion}`);
        }
        sqlDatabase.run('COMMIT');
      } catch (error) {
        sqlDatabase.run('ROLLBACK');
        throw error;
      }
    }

    await connection.persist();
    return connection;
  } catch (error) {
    sqlDatabase.close();
    storage.close();
    throw error;
  }
}
