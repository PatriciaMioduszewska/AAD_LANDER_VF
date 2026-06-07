// ui.js - Handles all DOM manipulation and UI rendering

const consoleEl = document.getElementById('console');
const distanceEl = document.getElementById('distance-value');
const dbTbody = document.getElementById('db-tbody');
const measurementsContainer = document.getElementById('measurements-container');
const statusIndicatorEl = document.getElementById('status-indicator');
const statusTextEl = document.getElementById('status-text');

export function setConnectionStatus(connected) {
    if (!statusIndicatorEl || !statusTextEl) return;
    statusIndicatorEl.classList.toggle('offline', !connected);
    statusTextEl.textContent = connected ? 'Online' : 'Offline';
}

let currentDistance = null;
const measurementBuffer = [];

// --- Helpers ---
function pad(n) { return n.toString().padStart(2, '0'); }

export function timestamp() {
    const d = new Date();
    return `[${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}]`;
}

export function formatTimestamp(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// Normalize a Tijdstip value (string | number | Date) into "YYYY-MM-DD HH:MM:SS".
// Numbers are treated as unix seconds or millis (heuristic on magnitude).
// Strings cover the canonical form, numeric epochs, and any other Date.parse-able shape.
export function formatTijdstip(t) {
    if (t == null || t === '') return '--';
    if (t instanceof Date) {
        return isNaN(t.getTime()) ? '--' : formatTimestamp(t);
    }
    if (typeof t === 'number') {
        const ms = t > 1e12 ? t : t * 1000;
        const d = new Date(ms);
        if (!isNaN(d.getTime()) && d.getFullYear() > 1990) return formatTimestamp(d);
        return String(t);
    }
    const s = String(t).trim();
    if (s === '' || s === '--') return '--';
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(s)) {
        return s.replace('T', ' ');
    }
    if (/^-?\d+(\.\d+)?$/.test(s)) {
        const n = parseFloat(s);
        const ms = n > 1e12 ? n : n * 1000;
        const d = new Date(ms);
        if (!isNaN(d.getTime()) && d.getFullYear() > 1990) return formatTimestamp(d);
    }
    const parsed = Date.parse(s);
    if (!Number.isNaN(parsed)) {
        const d = new Date(parsed);
        if (d.getFullYear() > 1990) return formatTimestamp(d);
    }
    return s;
}

export function escapeHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// --- Console UI ---
export function logToConsole(message, type = 'info') {
    const line = document.createElement('div');
    line.className = `console-line ${type}`;
    line.textContent = `${timestamp()} ${message}`;
    consoleEl.appendChild(line);
    consoleEl.scrollTop = consoleEl.scrollHeight;
}

// --- Measurements UI ---
// measurementBuffer[0] is the newest (shown in the big ACTUELE AFSTAND box);
// indices 1..5 are the previous five values (shown in the M1..M5 grid).
export function renderMeasurements() {
    measurementsContainer.innerHTML = '';
    const fragment = document.createDocumentFragment();

    for (let i = 1; i <= 5; i++) {
        const v = measurementBuffer[i];
        const div = document.createElement('div');

        if (v == null) {
            div.className = 'measurement empty';
            div.innerHTML = `<span class="m-label">M${i}</span><span class="m-value">--</span>`;
        } else {
            div.className = 'measurement';
            const valText = typeof v === 'number' ? v.toFixed(1) : String(v);
            div.innerHTML = `<span class="m-label">M${i}</span><span class="m-value">${valText}</span>`;
        }
        fragment.appendChild(div);
    }

    measurementsContainer.appendChild(fragment);
}

export function pushMeasurement(value) {
    const num = typeof value === 'number' ? value : parseFloat(value);
    if (isNaN(num)) return;

    measurementBuffer.unshift(num);
    if (measurementBuffer.length > 6) measurementBuffer.length = 6;

    currentDistance = num;
    distanceEl.textContent = num.toFixed(1);

    renderMeasurements();
}

export function getCurrentDistance() {
    return currentDistance;
}

// --- Database UI ---
// Newest first: each new row is prepended, so live WS messages appear at the
// top and seeded rows (SQLite ID asc, localStorage oldest-first) end up
// reversed in the DOM — highest ID / most recent at the top of the table.
export function addDbRow(id, time, value) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td>${escapeHtml(id)}</td>
        <td>${escapeHtml(time)}</td>
        <td>${escapeHtml(value)}</td>
    `;
    dbTbody.prepend(tr);
}

// --- Tab Navigation ---
export function setupTabs() {
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.tab;

            tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            tabContents.forEach(c => c.classList.remove('active'));
            document.getElementById(`tab-${target}`).classList.add('active');
        });
    });
}
