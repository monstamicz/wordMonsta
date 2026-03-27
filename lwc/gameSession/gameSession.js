// Shared singleton — holds the logged-in player data between components.
// Backed by sessionStorage so the session survives page reloads within
// the same browser tab. Clears automatically when the tab is closed.

const SESSION_KEY = 'mGame_session';

function _read() {
    try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        return raw ? JSON.parse(raw) : { playerName: '', playerId: '' };
    } catch (e) {
        return { playerName: '', playerId: '' };
    }
}

function _write(data) {
    try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    } catch (e) {
        // sessionStorage unavailable — silently degrade to memory-only
    }
}

export function setSession(playerName, playerId) {
    const data = { playerName: playerName || '', playerId: playerId || '' };
    _write(data);
}

export function getSession() {
    return _read();
}

export function hasSession() {
    const s = _read();
    return !!(s.playerName && s.playerId);
}

export function clearSession() {
    try {
        sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {
        // ignore
    }
}
