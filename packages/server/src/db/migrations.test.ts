import { describe, expect, it } from 'vitest';
import { migrations } from './migrations';
import { migrate, openDatabase, schemaVersion } from './database';

describe('migrations', () => {
  it('leave no STRICT table, so SQLite before 3.37 (Navicat 16) can open the file', () => {
    const db = openDatabase(':memory:');
    expect(schemaVersion(db)).toBe(migrations.length);
    const strict = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE '%STRICT%'").all();
    expect(strict).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    // The WITHOUT ROWID tables keep that.
    const withoutRowid = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE '%WITHOUT ROWID'").all();
    expect(withoutRowid.length).toBe(4);
    // The rules that STRICT didn't make still hold: checks, foreign keys and the insert-only triggers.
    expect(() => db.prepare("INSERT INTO currencies (code, name, symbol, decimals, created_at) VALUES ('usd', 'x', '$', 2, 'now')").run()).toThrow(/CHECK/);
    db.prepare("INSERT INTO audit_log (at, action) VALUES ('now', 'test')").run();
    expect(() => db.prepare('DELETE FROM audit_log').run()).toThrow(/cannot be changed/);
    // Defensive mode is back on afterwards.
    expect(() => db.pragma('writable_schema = ON') && db.prepare("UPDATE sqlite_schema SET sql = sql WHERE name = 'settings'").run()).toThrow();
  });

  it('correct currency symbols that read as another currency, unless the Admin typed another', () => {
    const db = openDatabase(':memory:', { migrate: false });
    // Up to migration 6, as a store set up before this change.
    for (const [index, migration] of migrations.slice(0, 6).entries()) {
      db.exec(migration as string);
      db.pragma(`user_version = ${index + 1}`);
    }
    const add = db.prepare('INSERT INTO currencies (code, name, symbol, decimals, is_home, created_at) VALUES (?, ?, ?, 2, ?, ?)');
    add.run('USD', 'US dollar', '$', 1, 'now');
    add.run('HKD', 'Hong Kong dollar', '$', 0, 'now');
    add.run('CNY', 'Chinese yuan', '¥', 0, 'now');
    add.run('JPY', 'Japanese yen', '¥', 0, 'now');
    add.run('CAD', 'Canadian dollar', 'C$', 0, 'now');
    migrate(db);
    const symbols = Object.fromEntries((db.prepare('SELECT code, symbol FROM currencies').all() as { code: string; symbol: string }[]).map((row) => [row.code, row.symbol]));
    expect(symbols).toEqual({ USD: '$', HKD: 'HK$', CNY: 'CN¥', JPY: '¥', CAD: 'C$' });
  });
});
