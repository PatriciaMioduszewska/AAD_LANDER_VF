// main.js - The application entry point and orchestrator

import { setupTabs, logToConsole, renderMeasurements, getCurrentDistance, addDbRow, formatTijdstip } from './ui.js';
import { connectWebSocket, seedFromStoredRecords, sendCommand, getMessagesReceived } from './network.js';
import { loadSqliteDatabase, exportDatabase, getMetingenCount } from './db.js';
import { pingBridge, fetchMetingen } from './aasa-client.js';

// Application initialization
async function init() {
    logToConsole('Systeem geinitialiseerd.', 'system');
    
    // Set up UI components
    setupTabs();
    renderMeasurements();
    setupActionButtons();
    setupKeyboardSteering();
    setupDbDownload();

    // Start network & data processes
    await loadSqliteDatabase();
    await seedFromAasa();          // try MySQL aasa@localhost via the bridge first
    await seedFromStoredRecords(); // falls back to localStorage if bridge unreachable
    connectWebSocket();

    // postMeting() latches bridgeReachable=false after a POST failure, and the
    // bridge may not have been up at page load. Re-ping every 20s so WS rows
    // start landing in MySQL as soon as the bridge is back. pingBridge() only
    // logs on state transitions, so this stays quiet when nothing changes.
    setInterval(pingBridge, 20000);

    // Startup health check: if no WS frames arrived within 15s, point the user
    // at the most common causes instead of letting them stare at "--".
    setTimeout(() => {
        if (getMessagesReceived() === 0) {
            logToConsole(
                'Geen WS data ontvangen na 15s. Controleer: (1) DevTools > Network > WS — opent socket status 101? (2) pagina via http:// geserveerd, niet file:// of https:// met ws://? (3) is een actie nodig (Uitklappen / Activeren) om data te starten?',
                'error'
            );
        }
    }, 15000);

    // Heartbeat log
    setInterval(() => {
        const currentDistance = getCurrentDistance();
        if (currentDistance != null) {
            logToConsole(`Sensor heartbeat: ${currentDistance.toFixed(1)} cm`, 'system');
        }
    }, 8000);
}

// --- Sequential mission stages ---

const STAGE_ENABLED_ACTIONS = [
    ['Sensor_uitklappen'],
    ['Afstand_meten'],
    ['Vlag_uitschuiven', 'VLAG'],
    ['MANUAL_UP', 'MANUAL_DOWN', 'Vlag_planten'],
    ['Sensor_inklappen'],
    ['Systeem_inschuiven'],
];

const STAGE_ADVANCE_TRIGGER = {
    'Sensor_uitklappen': 1,         // Gaat naar Stage 1
    'Afstand_meten': 2,  // Gaat naar Stage 2
    'Vlag_uitschuiven': 3,          // <-- Nu gaat hij correct naar Stage 3!
    'MANUAL_UP': 3,                 // Blijft in Stage 3 (optionele besturing)
    'MANUAL_DOWN': 3,               // Blijft in Stage 3 (optionele besturing)
    'Vlag_planten': 4,              // <-- Gaat naar Stage 4
    'Sensor_inklappen': 5,  // <-- Gaat naar Stage 5
    'Systeem_inschuiven': 6         // (Optioneel: Gaat naar een denkbeeldige Stage 6 om alles af te ronden)
};

let currentStage = 0;

function applyStage() {
    const enabled = new Set(STAGE_ENABLED_ACTIONS[currentStage] || []);
    document.querySelectorAll('[data-action]').forEach(btn => {
        btn.disabled = !enabled.has(btn.dataset.action);
    });
}

// --- Event Listeners Setup ---
function setupActionButtons() {
    applyStage();

    document.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
            if (btn.disabled) return;

            const action = btn.dataset.action;
            const sent = await sendCommand(action);
            if (!sent) return;

            logToConsole(`API commando bevestigd: ${action}`, 'action');

            const nextStage = STAGE_ADVANCE_TRIGGER[action];
            if (nextStage != null && nextStage > currentStage) {
                currentStage = nextStage;
                applyStage();
            }
        });
    });
}

function setupKeyboardSteering() {
    const KEY_TO_ACTION = {
        'ArrowUp':    'MANUAL_UP',
        'ArrowDown':  'MANUAL_DOWN',
        'w': 'MANUAL_UP',    'W': 'MANUAL_UP',
        's': 'MANUAL_DOWN',  'S': 'MANUAL_DOWN',
    };

    function isTypingTarget(target) {
        if (!target) return false;
        const tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
    }

    document.addEventListener('keydown', (e) => {
        const action = KEY_TO_ACTION[e.key];
        if (!action) return;
        if (isTypingTarget(e.target)) return;

        e.preventDefault();

        const btn = document.querySelector(`.dpad-btn[data-action="${action}"]`);
        if (!btn || btn.disabled) return;
        btn.classList.add('is-pressed');

        if (e.repeat) return;
        btn.click();
    });

    document.addEventListener('keyup', (e) => {
        const action = KEY_TO_ACTION[e.key];
        if (!action) return;
        const btn = document.querySelector(`.dpad-btn[data-action="${action}"]`);
        if (btn) btn.classList.remove('is-pressed');
    });

    window.addEventListener('blur', () => {
        document.querySelectorAll('.dpad-btn.is-pressed').forEach(b => b.classList.remove('is-pressed'));
    });
}

// --- AASA MySQL seed ---
// Pings the local bridge; on success, fetches Metingen from MySQL and renders
// them in the Database tab. Live WS rows continue to land via network.js'
// postMeting() call into the same MySQL table.
async function seedFromAasa() {
    const ok = await pingBridge();
    if (!ok) return;
    const rows = await fetchMetingen();
    if (!rows || rows.length === 0) {
        logToConsole('AASA meting leeg of niet bereikbaar.', 'system');
        return;
    }
    rows.forEach(({ id, tijdstip, waarde }) => {
        const idStr = id != null ? `#${String(id).padStart(4, '0')}` : '--';
        addDbRow(idStr, formatTijdstip(tijdstip), waarde != null ? waarde : '--');
    });
    logToConsole(`${rows.length} records uit MySQL aasa.meting geladen.`, 'system');
}

// --- DB Download ---
// The browser cannot overwrite the on-disk DB_AASA/identifier.sqlite file, so
// this button hands the user the in-memory DB (original rows + live WS inserts)
// as a downloadable .sqlite blob. They can replace the file on disk themselves.
function setupDbDownload() {
    const btn = document.getElementById('db-download-btn');
    if (!btn) return;

    btn.addEventListener('click', () => {
        const bytes = exportDatabase();
        if (!bytes) {
            logToConsole('Database niet beschikbaar voor export.', 'error');
            return;
        }
        const count = getMetingenCount();
        const blob = new Blob([bytes], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'identifier.sqlite';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        logToConsole(`Metingen-database geexporteerd (${count} rijen).`, 'system');
    });
}

// Start the app when the DOM is ready
document.addEventListener('DOMContentLoaded', init);
