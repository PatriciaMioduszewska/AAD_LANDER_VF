// network.js - Handles API calls and WebSocket connections

import { logToConsole, pushMeasurement, addDbRow, formatTimestamp, formatTijdstip, setConnectionStatus } from './ui.js';
import { insertMeting } from './db.js';
import { postMeting } from './aasa-client.js';

const WS_URL = 'ws://145.49.127.249:1880/ws/groep10';
const REST_COMMAND_URL = 'http://145.49.127.249:1880/groep10';
const STORAGE_KEY = 'aaadlander.records';
const MAX_STORED_RECORDS = 1000;

let dbCounter = 0;
let activeSocket = null;
let messagesReceived = 0;
const PAYLOAD_PREVIEW_FRAMES = 3;

export function getMessagesReceived() {
    return messagesReceived;
}

// --- REST API Commands met WebSocket Fallback ---
export async function sendCommand(action) {
    logToConsole(`Actie uitgevoerd: Stuur command [${action}] naar API...`, 'action');

    let actionInt = 0;

    // Matched exactly to the switch cases in your C++ code
    if (action === "Sensor_uitklappen") {
        actionInt = 1;
    } else if (action === "Afstand_meten") {
        actionInt = 2;
    } else if (action === "Sensor_inklappen") {
        actionInt = 3;
    } else if (action === "Vlag_uitschuiven") {
        actionInt = 4;
    } else if (action === "Vlag_planten") {
        actionInt = 5;
    } else if (action === "Systeem_inschuiven") {
        actionInt = 6;
    }

    const payloadObj = {
        type: 'command',
        action: action,
        command: action,
        timestamp: formatTimestamp(new Date())
    };

    try {
        const response = await fetch(REST_COMMAND_URL + "?digital_output_1=" + actionInt, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payloadObj)
        });

        if (response.ok) {
            logToConsole(`API Bevestiging: Commando [${action}] succesvol verzonden.`, 'system');
            
            // Log action to local database and UI
            const time = payloadObj.timestamp;
            addDbRow('ACTIE', time, action);
            insertMeting(time, action);
            postMeting(time, action);
            
            return true;
        } else {
            logToConsole(`API Fout: Server reageerde met status ${response.status}`, 'error');
            return fallbackToWebSocketCommand(action, payloadObj);
        }
    } catch (error) {
        logToConsole(`API Netwerkfout: Kan [${action}] niet verzenden. Node-RED offline?`, 'error');
        return fallbackToWebSocketCommand(action, payloadObj);
    }
}

function fallbackToWebSocketCommand(action, payloadObj) {
    if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) {
        logToConsole(`WS fallback faalde: niet verbonden. Command '${action}' niet verzonden.`, 'error');
        return false;
    }

    logToConsole(`Probeer command [${action}] via WebSocket fallback...`, 'action');
    try {
        activeSocket.send(JSON.stringify(payloadObj));
        
        // Log action to local database and UI
        const time = payloadObj.timestamp;
        addDbRow('ACTIE', time, action);
        insertMeting(time, action);
        postMeting(time, action);
        
        return true;
    } catch (err) {
        logToConsole(`WS fallback mislukt: ${err.message}`, 'error');
        return false;
    }
}

// --- Local Persistence (localStorage) ---
function readStoredRecords() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        return [];
    }
}

export function persistRecord(entry) {
    try {
        const stored = readStoredRecords();
        stored.push(entry);
        if (stored.length > MAX_STORED_RECORDS) {
            stored.splice(0, stored.length - MAX_STORED_RECORDS);
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch (err) {
        logToConsole(`Lokaal opslaan mislukt: ${err.message}`, 'error');
    }
}

// Field names this app recognizes as the distance/sensor reading.
const SENSOR_FIELDS = [
    'Afstand',
    'afstand',
    'Distance',
    'distance',
    'analog_sensor_2',
    'sensor_value',
    'value',
    'waarde',
    'payload',
    'data',
    'msg',
    'cm',
    'mm',
    'reading',
    'meting',
];

// Field names this app recognizes as the measurement timestamp.
const TIME_FIELDS = ['Tijdstip', 'tijdstip', 'timestamp', 'time', 'received_at', 'ts'];

// Field names this app recognizes as the record identifier.
const ID_FIELDS = ['ID', 'id'];

// Keys that are obviously not the sensor reading; excluded from the numeric-fallback scan.
const NON_SENSOR_KEYS = new Set([
    'id', 'ID', 'timestamp', 'Tijdstip', 'tijdstip', 'time', 'ts', 'received_at',
    'type', 'topic', 'source', 'action', 'status', 'unit', 'unixtime_1',
]);

function pickField(obj, fields) {
    if (obj == null || typeof obj !== 'object') return null;
    for (const key of fields) {
        const v = obj[key];
        if (v != null && v !== '' && v !== '--') return v;
    }
    return null;
}

function pickWithRawFallback(entry, fields) {
    if (entry == null) return null;
    const direct = pickField(entry, fields);
    if (direct != null) return direct;
    if (entry.raw && typeof entry.raw === 'object') {
        const nested = pickField(entry.raw, fields);
        if (nested != null) return nested;
    }
    return null;
}

// Last-resort scan: when none of the recognized field names match.
function firstNumericValue(obj) {
    if (obj == null || typeof obj !== 'object') return null;
    for (const [key, v] of Object.entries(obj)) {
        if (NON_SENSOR_KEYS.has(key)) continue;
        if (typeof v === 'number' && !isNaN(v)) return v;
        if (typeof v === 'string' && v !== '' && v !== '--') {
            const n = parseFloat(v);
            if (!isNaN(n)) return n;
        }
    }
    return null;
}

function extractSensorValue(entry) {
    const named = pickWithRawFallback(entry, SENSOR_FIELDS);
    if (named != null) return named;
    if (entry && typeof entry === 'object') {
        const fallback = firstNumericValue(entry);
        if (fallback != null) return fallback;
        if (entry.raw && typeof entry.raw === 'object') {
            return firstNumericValue(entry.raw);
        }
    }
    return null;
}

function extractTimestamp(entry) {
    return pickWithRawFallback(entry, TIME_FIELDS);
}

function extractId(entry) {
    return pickWithRawFallback(entry, ID_FIELDS);
}

// Coerce a sensor value to a number when possible; otherwise keep the original.
function coerceNumeric(v) {
    if (v == null) return null;
    if (typeof v === 'number') return v;
    const n = parseFloat(v);
    return isNaN(n) ? v : n;
}

export function seedFromStoredRecords() {
    const records = readStoredRecords();
    if (records.length === 0) {
        logToConsole('Lokale opslag leeg - wachten op live data.', 'system');
        return;
    }

    records.forEach(entry => {
        dbCounter += 1;
        const rawId = extractId(entry);
        const id = rawId != null ? rawId : `#${String(dbCounter).padStart(4, '0')}`;
        const time = formatTijdstip(extractTimestamp(entry));
        const value = coerceNumeric(extractSensorValue(entry));

        addDbRow(id, time, value != null ? value : '--');
    });

    for (let i = records.length - 1; i >= 0 && i > records.length - 6; i--) {
        const v = extractSensorValue(records[i]);
        const num = typeof v === 'number' ? v : parseFloat(v);
        if (!isNaN(num)) pushMeasurement(num);
    }

    logToConsole(`${records.length} DB-records geladen uit lokale opslag.`, 'system');
}

// --- WebSocket Logic ---
export function addDbRecord(record) {
    dbCounter += 1;
    const rawId = extractId(record);
    const id = rawId != null ? rawId : `#${String(dbCounter).padStart(4, '0')}`;

    const rawTime = extractTimestamp(record);
    const time = rawTime != null ? formatTijdstip(rawTime) : formatTimestamp(new Date());

    const extracted = coerceNumeric(extractSensorValue(record));
    const value = extracted != null ? extracted : '--';

    addDbRow(id, time, value);

    if (value !== '--') {
        pushMeasurement(value);
        insertMeting(time, value);
        postMeting(time, value);
    } else {
        const keys = Object.keys(record || {}).join(', ') || '(none)';
        logToConsole(`WS record zonder herkenbare sensorwaarde. Velden: ${keys}`, 'error');
    }

    persistRecord({
        ID: id,
        Tijdstip: time,
        Afstand: value,
        source: 'websocket',
        raw: record
    });
}

export function addRawDbRecord(text) {
    dbCounter += 1;
    const id = `#${String(dbCounter).padStart(4, '0')}`;
    const time = formatTimestamp(new Date());

    const num = parseFloat(text);
    const value = isNaN(num) ? text : num;

    addDbRow(id, time, value);

    if (!isNaN(num)) {
        pushMeasurement(num);
        insertMeting(time, num);
        postMeting(time, num);
    }

    persistRecord({
        ID: id,
        Tijdstip: time,
        Afstand: value,
        source: 'websocket-raw',
        raw: text
    });
}

export function connectWebSocket() {
    logToConsole(`WebSocket verbinden met ${WS_URL}`, 'system');
    setConnectionStatus(false);
    let ws;

    try {
        ws = new WebSocket(WS_URL);
    } catch (e) {
        logToConsole(`WebSocket fout: ${e.message}`, 'error');
        setConnectionStatus(false);
        setTimeout(connectWebSocket, 5000);
        return;
    }

    activeSocket = ws;

    ws.addEventListener('open', () => {
        logToConsole(`WebSocket verbonden met ${WS_URL}`, 'info');
        setConnectionStatus(true);
    });

    ws.addEventListener('message', (event) => {
        messagesReceived += 1;
        const data = event.data;

        if (messagesReceived <= PAYLOAD_PREVIEW_FRAMES) {
            const preview = typeof data === 'string'
                ? (data.length > 200 ? data.slice(0, 200) + '…' : data)
                : `[${typeof data}]`;
            logToConsole(`WS frame #${messagesReceived}: ${preview}`, 'system');
        }

        let parsed = null;
        try { parsed = JSON.parse(data); } catch (e) { parsed = null; }

        if (parsed && typeof parsed === 'object') {
            if (Array.isArray(parsed)) {
                parsed.forEach(item => {
                    if (item && typeof item === 'object') addDbRecord(item);
                    else addRawDbRecord(String(item));
                });
            } else {
                addDbRecord(parsed);
            }
        } else {
            addRawDbRecord(String(data));
        }
    });

    ws.addEventListener('error', () => {
        logToConsole(`WebSocket error (readyState=${ws.readyState}, url=${WS_URL})`, 'error');
    });

    ws.addEventListener('close', (event) => {
        if (activeSocket === ws) activeSocket = null;
        setConnectionStatus(false);
        const code = event && event.code != null ? event.code : '?';
        const reason = event && event.reason ? ` "${event.reason}"` : '';
        logToConsole(`WebSocket gesloten (code=${code}${reason}), opnieuw verbinden over 5s...`, 'error');
        setTimeout(connectWebSocket, 5000);
    });
}
