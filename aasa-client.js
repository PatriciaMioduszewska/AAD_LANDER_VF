// aasa-client.js — browser-side wrapper around the local HTTP bridge that
// fronts the MySQL `aasa` database. See server/aasa-bridge.js.
//
// Every call is best-effort: if the bridge isn't running, the UI still works
// (data lands in the on-page SQLite mirror and localStorage). The bridge is
// only the path to the *real* MySQL database.

import { logToConsole } from './ui.js';

const BRIDGE_URL = 'http://localhost:3001';

let bridgeReachable = false;
let lastLoggedReachable = null;
let postsSucceeded = 0;
const POST_CONFIRM_FRAMES = 3;

export function isBridgeReachable() {
    return bridgeReachable;
}

export function getPostsSucceeded() {
    return postsSucceeded;
}

export async function pingBridge() {
    let reachable = false;
    let httpStatus = null;
    let errorMsg = null;
    try {
        const res = await fetch(`${BRIDGE_URL}/health`, { method: 'GET' });
        reachable = res.ok;
        httpStatus = res.status;
    } catch (err) {
        errorMsg = err.message;
    }

    const stateChanged = reachable !== lastLoggedReachable;
    bridgeReachable = reachable;

    if (stateChanged) {
        if (reachable) {
            logToConsole(`AASA bridge bereikbaar op ${BRIDGE_URL} — schrijfacties gaan naar MySQL aasa.meting.`, 'info');
        } else if (httpStatus != null) {
            logToConsole(`AASA bridge antwoordde met status ${httpStatus}.`, 'error');
        } else {
            logToConsole(
                `AASA bridge niet bereikbaar (${errorMsg}). Start de bridge met "npm run start:bridge" om naar MySQL aasa@localhost te schrijven. App blijft werken zonder.`,
                'error'
            );
        }
        lastLoggedReachable = reachable;
    }
    return bridgeReachable;
}

export async function fetchMetingen() {
    if (!bridgeReachable) return null;
    try {
        const res = await fetch(`${BRIDGE_URL}/meting`);
        if (!res.ok) {
            logToConsole(`AASA bridge GET /meting faalde: ${res.status}`, 'error');
            return null;
        }
        return await res.json();
    } catch (err) {
        logToConsole(`AASA bridge GET /meting fout: ${err.message}`, 'error');
        return null;
    }
}

// Best-effort POST. We don't await success in callers — the row is already in
// the table and the in-page SQLite mirror; the bridge is the durable backend.
export async function postMeting(Tijdstip, Afstand) {
    if (!bridgeReachable) return null;
    try {
        const res = await fetch(`${BRIDGE_URL}/meting`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ Tijdstip, Afstand }),
        });
        if (!res.ok) {
            const body = await res.text();
            logToConsole(`AASA bridge POST /meting faalde: ${res.status} ${body}`, 'error');
            return null;
        }
        const json = await res.json();
        postsSucceeded += 1;
        if (postsSucceeded <= POST_CONFIRM_FRAMES) {
            logToConsole(
                `MySQL aasa.meting INSERT bevestigd (id=${json.id}, waarde=${json.waarde}). ` +
                (postsSucceeded === POST_CONFIRM_FRAMES ? 'Verdere INSERTs worden stil verwerkt.' : ''),
                'info'
            );
        }
        return json;
    } catch (err) {
        bridgeReachable = false;
        logToConsole(`AASA bridge POST /meting fout: ${err.message}`, 'error');
        return null;
    }
}
