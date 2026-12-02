(function (g) {
  'use strict';
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const focus = {
    // Moves within a single row; returns -1 at the row edge so focus never jumps rows sideways.
    stepInRow(index, count, direction) {
      const next = index + (direction === 'right' ? 1 : direction === 'left' ? -1 : 0);
      return next < 0 || next >= count ? -1 : next;
    },
    // Picks the row above/below, or -1 when there is none.
    adjacentRow(rowIndex, rowCount, direction) {
      const next = rowIndex + (direction === 'down' ? 1 : direction === 'up' ? -1 : 0);
      return next < 0 || next >= rowCount ? -1 : next;
    },
    // Keeps the remembered column when entering a row, clamped to the row's length.
    columnIn(column, count) { return count ? clamp(column, 0, count - 1) : -1; },
    // Remote keys: colour buttons jump to views, media keys map to player actions.
    colourView(keyCode) { return ({ 403: 'search', 404: 'library', 405: 'settings', 406: 'home' })[keyCode] || null; },
    // Seek distance grows while the key is held or tapped repeatedly.
    seekStep(repeat) { return repeat < 3 ? 10 : repeat < 8 ? 30 : 60; },
    addRecent(list, query, max) {
      const value = String(query || '').trim();
      if (!value) return list.slice(0, max || 6);
      return [value].concat(list.filter(item => item.toLowerCase() !== value.toLowerCase())).slice(0, max || 6);
    },
    keyboardRows: ['abcdefghij', 'klmnopqrst', 'uvwxyz.,\'-', '1234567890'],
    mediaAction(keyCode) { return ({ 415: 'play', 19: 'pause', 413: 'stop', 417: 'forward', 412: 'rewind' })[keyCode] || null; }
  };
  if (typeof module !== 'undefined') module.exports = focus;
  g.SplayFocus = focus;
})(typeof window === 'undefined' ? globalThis : window);
