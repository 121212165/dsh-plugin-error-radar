function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isCount(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
export function parseRecordLine(line) {
    const text = line.trim();
    if (!text)
        return null;
    let value;
    try {
        value = JSON.parse(text);
    }
    catch {
        return null;
    }
    if (!isRecord(value))
        return null;
    if (value.v !== 1)
        return null;
    if (typeof value.sessionId !== 'string' || typeof value.at !== 'string' || typeof value.tool !== 'string')
        return null;
    if (Number.isNaN(Date.parse(value.at)))
        return null;
    if (!isCount(value.durationMs))
        return null;
    if (!isCount(value.argChars) || !isCount(value.resultChars))
        return null;
    if (typeof value.isError !== 'boolean')
        return null;
    if (value.turn !== undefined && !isCount(value.turn))
        return null;
    return value;
}
//# sourceMappingURL=trace-line.js.map