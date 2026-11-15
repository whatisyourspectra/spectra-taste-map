/**
 * Keep the first ranked item in each crowded area without changing positions
 * or rank order. Pinned items always survive and still keep later items away.
 * Only neighbouring cells can contain a point less than `spacing` away, so
 * ordinary map distributions avoid comparing every item with the full result.
 */
export function selectSpacedItems(ranked, spacing, isPinned = () => false) {
    // Preserve the original strict-distance rule for degenerate spacing too.
    if (!(spacing > 0)) return ranked.slice();
    if (!Number.isFinite(spacing)) {
        const occupied = [];
        return ranked.filter(item => {
            if (!isPinned(item) && occupied.some(other => Math.hypot(item.xPx - other.xPx, item.yPx - other.yPx) < spacing)) return false;
            occupied.push(item);
            return true;
        });
    }

    const cells = new Map();
    const selected = [];
    for (const item of ranked) {
        const x = item.xPx, y = item.yPx;
        // Non-finite coordinates never pass the original finite-distance test.
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
            selected.push(item);
            continue;
        }
        const column = Math.floor(x / spacing), row = Math.floor(y / spacing);
        let crowded = false;
        if (!isPinned(item)) {
            for (let dx = -1; dx <= 1 && !crowded; dx += 1) {
                for (let dy = -1; dy <= 1 && !crowded; dy += 1) {
                    const neighbours = cells.get(`${column + dx}:${row + dy}`);
                    crowded = neighbours?.some(other => Math.hypot(x - other.x, y - other.y) < spacing) || false;
                }
            }
        }
        if (crowded) continue;
        selected.push(item);
        const key = `${column}:${row}`;
        let cell = cells.get(key);
        if (!cell) { cell = []; cells.set(key, cell); }
        cell.push({ x, y });
    }
    return selected;
}

/**
 * Project the already painted viewport into a newer camera without rebuilding
 * every track position. Apply translate(x, y) scale(scale), with origin 0 0.
 */
export function getViewportTransform(base, target) {
    return {
        scale: target.zoom / base.zoom,
        x: (base.camera.x - target.camera.x) * target.zoom,
        y: (base.camera.y - target.camera.y) * target.zoom,
    };
}

/**
 * Refresh the projected tracks before previewing would exhaust the mounted
 * overscan, change their size too far, or leave React stale for over 100 ms.
 * The bounds are checked in the painted viewport's pixels, not world units.
 */
export function needsViewportCommit(base, target, { w, h }, lastCommitElapsed) {
    const { scale, x, y } = getViewportTransform(base, target);
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return true;
    if (scale === 1 && x === 0 && y === 0) return false;
    if (lastCommitElapsed >= 100 || scale < 0.9 || scale > 1.1) return true;
    const overscan = 180;
    return -x / scale < -overscan
        || (w - x) / scale > w + overscan
        || -y / scale < -overscan
        || (h - y) / scale > h + overscan;
}
