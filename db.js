// db.js - In-browser SQLite mirror of the canonical MySQL table aasa.meting.
// The real source of truth is MySQL (via server/aasa-bridge.js); this mirror
// exists so the page works offline and so the Download button can hand the
// user a portable .sqlite snapshot. The mirror does NOT load a file from disk
// anymore — schema is `meting(id, tijdstip, waarde)` with tijdstip as unix
// epoch seconds, matching the MySQL canonical shape.

import { logToConsole } from './ui.js';

const SQLJS_CDN = 'https://sql.js.org/dist/';

let db = null;

function ensureMetingTable() {
    if (!db) return;
    db.run(`
        CREATE TABLE IF NOT EXISTS meting (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tijdstip INTEGER,
            waarde TEXT
        )
    `);
}

// "YYYY-MM-DD HH:MM:SS" (local time) → unix epoch seconds. Mirrors the same
// helper on the bridge so both layers agree on the encoding.
function tijdstipToEpoch(s) {
    if (s == null) return null;
    if (typeof s === 'number') return s > 1e12 ? Math.floor(s / 1000) : Math.floor(s);
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(s));
    if (m) {
        const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
        return Math.floor(d.getTime() / 1000);
    }
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : Math.floor(t / 1000);
}

export async function loadSqliteDatabase() {
    if (typeof initSqlJs !== 'function') {
        logToConsole('sql.js niet geladen - in-browser mirror overslaan.', 'error');
        return 0;
    }

    let SQL;
    try {
        SQL = await initSqlJs({ locateFile: file => `${SQLJS_CDN}${file}` });
    } catch (err) {
        logToConsole(`sql.js initialiseren mislukt: ${err.message}`, 'error');
        return 0;
    }

    try {
        db = new SQL.Database();
        ensureMetingTable();
        logToConsole('In-browser meting mirror geinitialiseerd.', 'system');
        return 0;
    } catch (err) {
        logToConsole(`SQLite openen mislukt: ${err.message}`, 'error');
        db = null;
        return 0;
    }
}

// Insert one live measurement into the in-browser meting table. Returns the
// rowid assigned by SQLite, or null if the mirror isn't available.
export function insertMeting(tijdstip, waarde) {
    if (!db) return null;
    const epoch = tijdstipToEpoch(tijdstip);
    const value = waarde == null || waarde === '' ? null : String(waarde);
    try {
        db.run('INSERT INTO meting (tijdstip, waarde) VALUES (?, ?)', [epoch, value]);
        const res = db.exec('SELECT last_insert_rowid()');
        return res.length && res[0].values.length ? res[0].values[0][0] : null;
    } catch (err) {
        logToConsole(`SQLite insert mislukt: ${err.message}`, 'error');
        return null;
    }
}

// Snapshot the current in-browser DB as a Uint8Array. Used by the Download
// button so the user can save a portable copy of the live meting mirror.
export function exportDatabase() {
    if (!db) return null;
    try {
        return db.export();
    } catch (err) {
        logToConsole(`SQLite export mislukt: ${err.message}`, 'error');
        return null;
    }
}

export function getMetingenCount() {
    if (!db) return 0;
    try {
        const res = db.exec('SELECT COUNT(*) FROM meting');
        return res.length && res[0].values.length ? res[0].values[0][0] : 0;
    } catch (err) {
        return 0;
    }
}
