// aasa-bridge.js — HTTP bridge between the browser app and the MySQL database
// `aasa` on localhost (jdbc:mysql://localhost:3306/aasa). The canonical table
// is `meting (id, tijdstip, waarde)`; tijdstip is unix epoch seconds (INT),
// waarde is VARCHAR(255). On first run we attempt to upgrade an existing
// meting table (loose schema, no PK) and to migrate any rows from the legacy
// `metingen` table.

const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');

const CONFIG = {
    host: process.env.AASA_DB_HOST || 'localhost',
    port: Number(process.env.AASA_DB_PORT || 3306),
    user: process.env.AASA_DB_USER || 'p.mioduszewska',
    password: process.env.AASA_DB_PASSWORD || 'wPNycKkFQY6gVwDxVoce',
    database: process.env.AASA_DB_NAME || 'aasa',
    bridgePort: Number(process.env.AASA_BRIDGE_PORT || 3001),
    corsOrigin: process.env.AASA_CORS_ORIGIN || '*',
};

// "YYYY-MM-DD HH:MM:SS" (local time) → unix epoch seconds. Falls back to
// Date.parse for anything that doesn't match the canonical format.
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

async function upgradeMetingSchema(pool) {
    // Make sure the table exists at all.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS meting (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            tijdstip INT NULL,
            waarde VARCHAR(255) NULL
        )
    `);

    // The existing meting table in this DB was created with loose typing
    // (id INT NULL, no PK; waarde DECIMAL(10,0)). Try to upgrade it in place.
    // Each ALTER is wrapped because they're no-ops once the schema already matches.
    const tryAlter = async (sql, label) => {
        try { await pool.query(sql); console.log(`[aasa-bridge] ${label}`); }
        catch (err) { /* already in target shape — ignore */ }
    };
    await tryAlter(
        `ALTER TABLE meting MODIFY COLUMN waarde VARCHAR(255) NULL`,
        'Widened meting.waarde to VARCHAR(255).'
    );
    await tryAlter(
        `ALTER TABLE meting MODIFY COLUMN id INT NOT NULL AUTO_INCREMENT, ADD PRIMARY KEY (id)`,
        'Upgraded meting.id to AUTO_INCREMENT PRIMARY KEY.'
    );
    // If only the AUTO_INCREMENT half is missing but PK already exists:
    await tryAlter(
        `ALTER TABLE meting MODIFY COLUMN id INT NOT NULL AUTO_INCREMENT`,
        'Set meting.id AUTO_INCREMENT (PK already existed).'
    );
}

async function migrateLegacyMetingen(pool) {
    // Only migrate if the new meting is empty AND a legacy metingen exists with rows.
    const [metingRows] = await pool.query('SELECT COUNT(*) AS n FROM meting');
    if (metingRows[0].n > 0) return;

    const [hasLegacy] = await pool.query(`
        SELECT COUNT(*) AS n
        FROM information_schema.tables
        WHERE table_schema = ? AND table_name = 'metingen'
    `, [CONFIG.database]);
    if (hasLegacy[0].n === 0) return;

    const [legacyRows] = await pool.query('SELECT COUNT(*) AS n FROM metingen');
    if (legacyRows[0].n === 0) return;

    const [{ affectedRows }] = await pool.query(`
        INSERT INTO meting (tijdstip, waarde)
        SELECT
            UNIX_TIMESTAMP(STR_TO_DATE(Tijdstip, '%Y-%m-%d %H:%i:%s')) AS tijdstip,
            Afstand AS waarde
        FROM metingen
        ORDER BY ID
    `);
    console.log(`[aasa-bridge] Migrated ${affectedRows} rows from metingen → meting.`);
}

async function main() {
    if (!CONFIG.password) {
        console.warn('[aasa-bridge] AASA_DB_PASSWORD is empty — MySQL will probably reject the connection.');
    }

    const pool = mysql.createPool({
        host: CONFIG.host,
        port: CONFIG.port,
        user: CONFIG.user,
        password: CONFIG.password,
        database: CONFIG.database,
        waitForConnections: true,
        connectionLimit: 5,
    });

    try {
        const conn = await pool.getConnection();
        await conn.query('SELECT 1');
        conn.release();
        console.log(`[aasa-bridge] Connected to MySQL ${CONFIG.user}@${CONFIG.host}:${CONFIG.port}/${CONFIG.database}`);
    } catch (err) {
        console.error(`[aasa-bridge] MySQL connection failed: ${err.message}`);
        process.exit(1);
    }

    await upgradeMetingSchema(pool);
    await migrateLegacyMetingen(pool);

    const app = express();
    app.use(cors({ origin: CONFIG.corsOrigin }));
    app.use(express.json({ limit: '64kb' }));

    app.get('/health', (_req, res) => res.json({ ok: true }));

    app.get('/meting', async (_req, res) => {
        try {
            const [rows] = await pool.query('SELECT id, tijdstip, waarde FROM meting ORDER BY id');
            res.json(rows);
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    let insertCount = 0;
    app.post('/meting', async (req, res) => {
        // The client speaks the original "Tijdstip / Afstand" shape; we accept
        // either casing/spelling so the wire contract stays flexible.
        const Tijdstip = req.body?.Tijdstip ?? req.body?.tijdstip;
        const Afstand = req.body?.Afstand ?? req.body?.waarde;
        if (Tijdstip == null) return res.status(400).json({ error: 'Tijdstip is required' });

        const epoch = tijdstipToEpoch(Tijdstip);
        if (epoch == null) return res.status(400).json({ error: `Tijdstip not parseable: ${Tijdstip}` });

        const finalWaarde = Afstand == null || Afstand === '' ? null : String(Afstand);

        try {
            const [result] = await pool.query(
                'INSERT INTO meting (tijdstip, waarde) VALUES (?, ?)',
                [epoch, finalWaarde]
            );
            insertCount += 1;
            console.log(`[aasa-bridge] INSERT #${insertCount} → id=${result.insertId}, tijdstip=${epoch} (${Tijdstip}), waarde=${finalWaarde}`);
            res.json({ id: result.insertId, tijdstip: epoch, waarde: finalWaarde });
        } catch (err) {
            console.error(`[aasa-bridge] INSERT failed: ${err.message}`);
            res.status(500).json({ error: err.message });
        }
    });

    app.listen(CONFIG.bridgePort, () => {
        console.log(`[aasa-bridge] Listening on http://localhost:${CONFIG.bridgePort} (CORS origin: ${CONFIG.corsOrigin})`);
    });
}

main().catch((err) => {
    console.error('[aasa-bridge] Fatal:', err);
    process.exit(1);
});
