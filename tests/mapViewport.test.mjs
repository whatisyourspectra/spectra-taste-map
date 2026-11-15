import assert from 'node:assert/strict';
import test from 'node:test';
import { getViewportTransform, needsViewportCommit, selectSpacedItems } from '../src/taste/mapViewport.js';

function bruteForce(ranked, spacing, isPinned = item => item.pinned) {
    const occupied = [];
    return ranked.filter(item => {
        if (!isPinned(item) && occupied.some(other => Math.hypot(item.xPx - other.xPx, item.yPx - other.yPx) < spacing)) return false;
        occupied.push(item);
        return true;
    });
}

test('compact map spacing preserves ranked choices across mixed densities and negative coordinates', () => {
    let state = 0x1234abcd;
    const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
    for (const spacing of [46, 54, 62]) {
        const tracks = Array.from({ length: 5000 }, (_, id) => {
            const range = id % 3 ? 2400 : 160;
            return { id, xPx: (random() - 0.5) * range, yPx: (random() - 0.5) * range, pinned: random() < 0.025 };
        });
        const original = tracks.slice();
        const selected = selectSpacedItems(tracks, spacing, item => item.pinned);
        assert.deepEqual(selected, bruteForce(tracks, spacing));
        assert.deepEqual(tracks, original, 'Filtering must not reorder the priority list');
        assert.ok(tracks.filter(item => item.pinned).every(item => selected.includes(item)));
    }
});

test('pinned tracks survive overlap and block later neighbours across cell boundaries', () => {
    const tracks = [
        { id: 'first', xPx: -0.25, yPx: -0.25 },
        { id: 'pinned', xPx: 0.25, yPx: 0.25, pinned: true },
        { id: 'near-pinned', xPx: 5.2, yPx: 0.25 },
        { id: 'at-distance', xPx: 5.25, yPx: 0.25 },
        { id: 'duplicate', xPx: 5.25, yPx: 0.25 },
    ];
    assert.deepEqual(selectSpacedItems(tracks, 5, item => item.pinned).map(item => item.id), ['first', 'pinned', 'at-distance']);
    assert.deepEqual(selectSpacedItems(tracks, 5, item => item.pinned), bruteForce(tracks, 5));
});

test('strict boundaries and degenerate coordinates retain the original distance semantics', () => {
    const tracks = [
        { xPx: 0, yPx: 0 }, { xPx: 3, yPx: 4 }, { xPx: -3, yPx: -4 },
        { xPx: NaN, yPx: 1 }, { xPx: Infinity, yPx: 1 }, { xPx: -Infinity, yPx: 1 },
        { xPx: 100, yPx: 100, pinned: true }, { xPx: 101, yPx: 101 },
    ];
    for (const spacing of [0, -1, NaN, Infinity, 5, 5.000001]) {
        assert.deepEqual(selectSpacedItems(tracks, spacing, item => item.pinned), bruteForce(tracks, spacing));
    }
    assert.deepEqual(selectSpacedItems([], 5), []);
});

test('widely spread libraries do not repeatedly read coordinates from all retained tracks', () => {
    let reads = 0;
    const tracks = Array.from({ length: 10000 }, (_, id) => ({
        id,
        get xPx() { reads += 1; return (id % 100) * 62; },
        get yPx() { reads += 1; return Math.floor(id / 100) * 62; },
    }));
    const selected = selectSpacedItems(tracks, 62);
    assert.equal(selected.length, tracks.length);
    assert.ok(selected.every((item, index) => item === tracks[index]));
    assert.equal(reads, 2 * tracks.length, 'Snapshot coordinates once instead of rescanning retained track objects');
});

test('viewport preview projects world points exactly like the target camera and retains pointer anchors', () => {
    for (const base of [
        { zoom: 0.15, camera: { x: -5000, y: -2000 } },
        { zoom: 1.2, camera: { x: 200, y: -300 } },
    ]) for (const zoom of [0.13, 0.27, 1.5, 2.4]) {
        const pointer = { x: 1320, y: 730 };
        const anchor = { x: base.camera.x + pointer.x / base.zoom, y: base.camera.y + pointer.y / base.zoom };
        const target = { zoom, camera: { x: anchor.x - pointer.x / zoom, y: anchor.y - pointer.y / zoom } };
        const transform = getViewportTransform(base, target);
        for (const world of [anchor, { x: -1000, y: 2500 }, { x: 7000, y: -9000 }]) {
            for (const axis of ['x', 'y']) {
                const painted = (world[axis] - base.camera[axis]) * base.zoom;
                const preview = painted * transform.scale + transform[axis];
                const direct = (world[axis] - target.camera[axis]) * target.zoom;
                assert.ok(Math.abs(preview - direct) < 1e-8);
                if (world === anchor) assert.ok(Math.abs(preview - pointer[axis]) < 1e-8);
            }
        }
    }
});

test('preview commits at time, size and overscan limits, including negative camera origins', () => {
    const base = { zoom: 0.5, camera: { x: -600, y: -900 } };
    const size = { w: 1920, h: 1080 };
    const shift = (x, y) => ({ zoom: 0.5, camera: { x: base.camera.x + x / 0.5, y: base.camera.y + y / 0.5 } });
    assert.equal(needsViewportCommit(base, shift(10, 10), size, 99), false);
    assert.equal(needsViewportCommit(base, shift(10, 10), size, 100), true);
    for (const [x, y] of [[180, 0], [-180, 0], [0, 180], [0, -180]]) {
        assert.equal(needsViewportCommit(base, shift(x, y), size, 0), false, 'The overscan boundary itself is still covered');
        assert.equal(needsViewportCommit(base, shift(x * 1.001, y * 1.001), size, 0), true, 'Crossing any boundary refreshes tracks');
    }
    const centreZoom = ratio => ({ zoom: base.zoom * ratio, camera: {
        x: base.camera.x + size.w / (2 * base.zoom) - size.w / (2 * base.zoom * ratio),
        y: base.camera.y + size.h / (2 * base.zoom) - size.h / (2 * base.zoom * ratio),
    } });
    assert.equal(needsViewportCommit(base, centreZoom(1.1), size, 0), false);
    assert.equal(needsViewportCommit(base, centreZoom(1.101), size, 0), true);
    assert.equal(needsViewportCommit(base, centreZoom(0.9), size, 0), false);
    assert.equal(needsViewportCommit(base, centreZoom(0.899), size, 0), true);
});

test('4K previews refresh when a modest zoom would reveal tracks outside the mounted overscan', () => {
    const base = { zoom: 1, camera: { x: -600, y: 250 } };
    const zoomAroundCentre = ({ w, h }, zoom) => ({ zoom, camera: {
        x: base.camera.x + w / 2 - w / (2 * zoom),
        y: base.camera.y + h / 2 - h / (2 * zoom),
    } });
    const fullHd = { w: 1920, h: 1080 }, fourK = { w: 3840, h: 2160 };
    assert.equal(needsViewportCommit(base, zoomAroundCentre(fullHd, 0.91), fullHd, 10), false);
    assert.equal(needsViewportCommit(base, zoomAroundCentre(fourK, 0.91), fourK, 10), true);
    assert.equal(needsViewportCommit(base, zoomAroundCentre(fourK, 0.95), fourK, 10), false);
});

test('settling at the target camera resets the preview to identity without redundant commits', () => {
    const target = { zoom: 0.27, camera: { x: -123.4, y: 567.8 } };
    assert.deepEqual(getViewportTransform(target, target), { scale: 1, x: 0, y: 0 });
    assert.equal(needsViewportCommit(target, target, { w: 5120, h: 2880 }, 1000), false);
});
