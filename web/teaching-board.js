'use strict';

window.TeachingBoard = (() => {
  const columns = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';
  // These pigments compensate for the warm wood underneath the translucent field.
  const blue = [0, 165, 255];
  const red = [157, 15, 46];
  let cells, position, board, field, skyLight;
  let groups = new Map();
  let numbered = new Set();
  let ownership = null;
  let isChange = false;
  let showLiberties = true;
  let hover = '', keyboard = '', pinned = '';
  let highlighted = null;

  function readout(move, group) {
    const line = document.getElementById('liberty-readout');
    if (!line) return;
    let message = '数字是整块棋的气数。点棋子看气点，黑棋天蓝色，白棋深红。';
    if (group) {
      const {stones, liberties} = group;
      const color = board.dataset.libertyColor === 'black' ? '黑棋' : '白棋';
      const where = liberties.slice(0, 8).join('、');
      message = move + ' ' + color + '，' + stones.length + ' 子共 ' + liberties.length + ' 口气。';
      if (where) message += (liberties.length === 1 ? '这块棋已被打吃，最后一口气在 ' : '气在 ') + where + (liberties.length > 8 ? ' 等处' : '') + '。';
    }
    line.hidden = !showLiberties;
    if (line.textContent !== message) line.textContent = message;
  }

  function markGroup(group, on) {
    if (!group) return;
    for (const move of group.stones) cells.get(move)?.classList.toggle('reading-stone', on);
    for (const move of group.liberties) cells.get(move)?.classList.toggle('reading-liberty', on);
  }

  function inspect() {
    const move = [hover, keyboard, pinned].find(key => groups.has(key));
    const group = showLiberties && groups.get(move);
    if (highlighted !== group) {
      markGroup(highlighted, false);
      if (group) board.dataset.libertyColor = cells.get(move).querySelector('.stone.black') ? 'black' : 'white';
      else delete board.dataset.libertyColor;
      markGroup(group, true);
      highlighted = group;
    }
    readout(move, group);
  }

  function bindBoard() {
    board = document.getElementById('board');
    const moveAt = event => event.target.closest('.point')?.dataset.move || '';
    board.addEventListener('pointerover', event => {
      if (event.pointerType === 'touch' || !showLiberties) return;
      hover = moveAt(event);
      inspect();
    });
    board.addEventListener('pointerleave', () => { hover = ''; inspect(); });
    board.addEventListener('focusin', event => {
      if (!showLiberties || !event.target.matches(':focus-visible')) return;
      hover = '';
      keyboard = moveAt(event);
      inspect();
    });
    board.addEventListener('focusout', () => { keyboard = ''; inspect(); });
    board.addEventListener('click', event => {
      const move = moveAt(event);
      if (!showLiberties || !groups.has(move)) return;
      // Only occupied intersections enter the inspector. Empty points keep their normal move handling.
      event.stopPropagation();
      pinned = groups.get(pinned) === groups.get(move) ? '' : move;
      hover = keyboard = '';
      inspect();
    }, true);
    board.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      hover = keyboard = pinned = '';
      inspect();
    });
    field = document.createElement('canvas');
    field.id = 'ownership-field';
    field.setAttribute('aria-hidden', 'true');
    field.hidden = true;
    skyLight = field.cloneNode();
    skyLight.id = 'sky-light';
    document.getElementById('goban').prepend(field, skyLight);
  }

  // Feather the display into neighbouring points on the same side. Where opposing
  // signs meet, all corners of that grid square retain their original estimates.
  function featherField(values, size) {
    const display = Float32Array.from(values);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        let low = 0, high = 0;
        for (let dy = -1; dy <= 1; dy++) {
          if (y + dy < 0 || y + dy >= size) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (x + dx < 0 || x + dx >= size) continue;
            const distance = Math.abs(dx) + Math.abs(dy);
            const weight = distance === 0 ? 1 : distance === 1 ? .52 : .31;
            const sample = values[(y + dy) * size + x + dx] * weight;
            low = Math.min(low, sample);
            high = Math.max(high, sample);
          }
        }
        if (low === 0 || high === 0) display[i] = high + low;
      }
    }
    return display;
  }

  // Sample the signed field before choosing a colour, so the boundary stays wood.
  function paintField(values, size) {
    const step = 12;
    const display = featherField(values, size);
    field.width = field.height = size * step;
    skyLight.width = skyLight.height = field.width;
    const lightContext = skyLight.getContext('2d');
    const light = lightContext.createImageData(field.width, field.height);
    const context = field.getContext('2d');
    const image = context.createImageData(field.width, field.height);
    const data = image.data;
    const last = size - 1;
    let index = 0;
    for (let py = 0; py < field.height; py++) {
      const y = Math.max(0, Math.min(last, (py + .5) / step - .5));
      const y0 = Math.floor(y), fy = y - y0;
      const row = y0 * size, nextRow = Math.min(last, y0 + 1) * size;
      for (let px = 0; px < field.width; px++, index += 4) {
        const x = Math.max(0, Math.min(last, (px + .5) / step - .5));
        const x0 = Math.floor(x), x1 = Math.min(last, x0 + 1), fx = x - x0;
        const top = display[row + x0] * (1 - fx) + display[row + x1] * fx;
        const bottom = display[nextRow + x0] * (1 - fx) + display[nextRow + x1] * fx;
        const value = top * (1 - fy) + bottom * fy;
        const color = value >= 0 ? blue : red;
        data[index] = color[0];
        data[index + 1] = color[1];
        data[index + 2] = color[2];
        const strength = Math.max(0, Math.abs(value) - .12);
        data[index + 3] = 110 * (1 - Math.exp(-2.8 * strength));
        // Add cool light over warm wood without increasing the pigment opacity.
        if (value > 0) {
          light.data[index + 1] = 38;
          light.data[index + 2] = 142;
          light.data[index + 3] = data[index + 3];
        }
      }
    }
    context.putImageData(image, 0, 0);
    lightContext.putImageData(light, 0, 0);
  }

  function describePoints() {
    if (!cells || !position) return;
    for (const [move, cell] of cells) {
      const parts = [];
      const group = groups.get(move);
      if (showLiberties && group) parts.push('这块棋共 ' + group.liberties.length + ' 口气，点选显示气点');
      if (ownership) {
        const x = columns.indexOf(move[0]), y = position.size - Number(move.slice(1));
        const estimate = ownership[y * position.size + x];
        const side = estimate > 0 ? '黑' : '白';
        if (isChange) parts.push(Math.abs(estimate) <= .12 ? '与落子前相比变化很小' : '与落子前相比更偏' + side);
        else parts.push(Math.abs(estimate) < .2 ? '双方势力未明' : '势力估计偏' + side);
      }
      if (parts.length) cell.setAttribute('aria-description', parts.join('。'));
      else cell.removeAttribute('aria-description');
      const label = cell.getAttribute('aria-label') || move;
      cell.title = [label, ...parts].join(' · ');
    }
  }

  function updateOwnership(values, show, change) {
    const valid = show && values && position && values.length === position.size * position.size;
    const next = valid ? values : null;
    if (next === ownership && change === isChange) return;
    ownership = next;
    isChange = change;
    field.hidden = skyLight.hidden = !ownership;
    if (ownership) paintField(ownership, position.size);
  }

  // Number one stone near the centre of a connected string.
  function centreStone(stones) {
    let x = 0, y = 0;
    for (const move of stones) { x += columns.indexOf(move[0]); y += Number(move.slice(1)); }
    x /= stones.length;
    y /= stones.length;
    let best = stones[0], distance = Infinity;
    for (const move of stones) {
      const d = (columns.indexOf(move[0]) - x) ** 2 + (Number(move.slice(1)) - y) ** 2;
      if (d < distance) { best = move; distance = d; }
    }
    return best;
  }

  function render(options) {
    if (!board) bindBoard();
    cells = options.cells;
    // The caller can rebuild the base cells at any render, including a hint request.
    markGroup(highlighted, false);
    highlighted = null;
    if (position !== options.position) {
      hover = keyboard = pinned = '';
      position = options.position;
      groups = new Map();
      numbered = new Set();
      for (const group of position?.groups || []) {
        for (const move of group.stones) groups.set(move, group);
        numbered.add(centreStone(group.stones));
      }
    }
    showLiberties = options.showLiberties !== false;
    if (!showLiberties) hover = keyboard = pinned = '';
    for (const [move, group] of groups) {
      const cell = cells.get(move);
      if (!cell) continue;
      cell.setAttribute('aria-disabled', String(!showLiberties));
      if (!numbered.has(move)) continue;
      const stone = cell.querySelector('.stone');
      if (stone) {
        if (showLiberties) stone.dataset.liberties = group.liberties.length;
        else delete stone.dataset.liberties;
      }
    }
    updateOwnership(options.ownership, options.showInfluence !== false, Boolean(options.isChange));
    describePoints();
    inspect();
  }

  function setOwnership(values, showInfluence = true, change = false) {
    if (!board) return;
    updateOwnership(values, showInfluence, change);
    describePoints();
  }

  function selectGroup(move) {
    if (!groups.has(move)) return;
    pinned = move;
    hover = keyboard = '';
    inspect();
  }
  return {render, setOwnership, selectGroup};
})();
