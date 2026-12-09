/* -*- coding: utf-8 -*-
 * 手机端中国象棋
 * ===============
 * 棋盘画在 canvas 上，用手指点选或拖动走子；
 * AI 放在 Web Worker 里算，界面不会卡；
 * 棋局存在浏览器本地（localStorage），换手机也能从同一账号…没有账号，存本机。
 */
(function () {
  'use strict';

  var RED = 'r', BLACK = 'b';
  var XQ = window.XQ;

  var SAVE_KEY = 'xq-web-saves-v1';
  var MAX_SAVES = 40;

  /* ---------------- 全局状态 ---------------- */
  var app = {
    state: null,          // 当前局面
    selected: null,       // 选中的格子 [r, c]
    targets: [],          // 可落子的格子
    lastMove: null,       // 上一步 [fr, fc, tr, tc]
    history: [],          // 每步的记谱 {notation, color, captured}
    moves: [],            // 每步的坐标
    snapshots: [],        // 每步之后的局面 {board, turn}
    mode: 'ai',           // ai 人机 / pvp 双人
    humanColor: RED,
    difficulty: 2,        // 1 简单 / 2 困难
    sound: true,
    result: null,         // {status, message}
    thinking: false,      // AI 是否正在算
    slow: false,          // AI 算了很久还没回话（多半是网络慢）
    slowTimer: null,      // 判断「想太久」的计时器
    aiAvoid: null,        // 悔棋后不想重复的那一手
    hintMove: null,       // 提示着法
    review: null,         // 棋谱回看到的步数，null 表示看当前局面
    reviewState: null,
    reviewIndex: -1,
    worker: null,
    reqSeq: 0,
    pending: {},
    epoch: 0              // 换局 / 读档后自增，用来丢弃过期的 AI 回信
  };

  var el = {};
  var canvas, ctx;
  var m = { cell: 0, ox: 0, oy: 0, dpr: 1 };
  var drag = null;        // 拖动中的棋子
  var audioCtx = null;

  /* ---------------- 小工具 ---------------- */
  function $(id) { return document.getElementById(id); }

  function showToast(text) {
    var t = el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  function nowText() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
           ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function modeLabel() { return app.mode === 'ai' ? '人机' : '双人'; }
  function levelLabel() { return app.difficulty === 2 ? '困难' : '简单'; }

  /* ---------------- 声音 ---------------- */
  function unlockAudio() {
    try {
      if (!audioCtx) {
        var C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        audioCtx = new C();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { /* 忽略 */ }
  }

  function beep(freq, dur, vol) {
    if (!app.sound) return;
    unlockAudio();
    if (!audioCtx) return;
    try {
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      var t = audioCtx.currentTime;
      o.type = 'triangle';
      o.frequency.value = freq;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start(t);
      o.stop(t + dur);
    } catch (e) { /* 忽略 */ }
  }

  function playSound(kind) {
    if (kind === 'capture') beep(260, 0.14, 0.22);
    else if (kind === 'check') beep(880, 0.18, 0.2);
    else if (kind === 'win') { beep(660, 0.16, 0.2); setTimeout(function () { beep(880, 0.22, 0.2); }, 140); }
    else beep(520, 0.09, 0.18);
  }

  /* ---------------- 棋盘绘制 ---------------- */
  function resize() {
    var wrap = el.boardWrap;
    var w = wrap.clientWidth;
    var h = wrap.clientHeight;
    var cell = Math.floor(Math.min((w - 10) / 9, (h - 10) / 10));
    if (cell < 14) cell = 14;
    if (cell === m.cell && canvas.width) { draw(); return; }   /* 尺寸没变就别重画 */
    var bw = cell * 9, bh = cell * 10;
    canvas.style.width = bw + 'px';
    canvas.style.height = bh + 'px';
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(bw * dpr);
    canvas.height = Math.round(bh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    m.cell = cell;
    m.ox = cell * 0.5;
    m.oy = cell * 0.5;
    draw();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function px(c) { return m.ox + c * m.cell; }
  function py(r) { return m.oy + r * m.cell; }

  function viewState() {
    if (app.review === null) return app.state;
    if (app.reviewIndex !== app.review || !app.reviewState) {
      var snap = app.snapshots[app.review];
      if (!snap) return app.state;
      app.reviewState = XQ.GameState.fromBoardString(snap.board, snap.turn);
      app.reviewIndex = app.review;
    }
    return app.reviewState;
  }

  var MARKERS = [[1, 2], [7, 2], [1, 7], [7, 7],
                 [0, 3], [2, 3], [4, 3], [6, 3], [8, 3],
                 [0, 6], [2, 6], [4, 6], [6, 6], [8, 6]];

  function draw() {
    if (!app.state || !m.cell) return;
    var cell = m.cell;
    var W = cell * 9, H = cell * 10;

    ctx.clearRect(0, 0, W, H);

    /* 底板 */
    roundRect(0, 0, W, H, cell * 0.22);
    ctx.fillStyle = '#967044';
    ctx.fill();
    roundRect(2.5, 2.5, W - 5, H - 5, cell * 0.2);
    ctx.fillStyle = '#deba84';
    ctx.fill();

    ctx.strokeStyle = '#4e341e';
    ctx.lineWidth = Math.max(1, cell / 26);
    ctx.lineCap = 'round';

    /* 横线 */
    for (var r = 0; r < 10; r++) {
      ctx.beginPath();
      ctx.moveTo(px(0), py(r));
      ctx.lineTo(px(8), py(r));
      ctx.stroke();
    }
    /* 纵线：中间 7 条在楚河汉界处断开 */
    for (var c = 0; c < 9; c++) {
      ctx.beginPath();
      if (c === 0 || c === 8) {
        ctx.moveTo(px(c), py(0));
        ctx.lineTo(px(c), py(9));
      } else {
        ctx.moveTo(px(c), py(0));
        ctx.lineTo(px(c), py(4));
        ctx.moveTo(px(c), py(5));
        ctx.lineTo(px(c), py(9));
      }
      ctx.stroke();
    }
    /* 九宫斜线 */
    ctx.beginPath();
    ctx.moveTo(px(3), py(0)); ctx.lineTo(px(5), py(2));
    ctx.moveTo(px(5), py(0)); ctx.lineTo(px(3), py(2));
    ctx.moveTo(px(3), py(7)); ctx.lineTo(px(5), py(9));
    ctx.moveTo(px(5), py(7)); ctx.lineTo(px(3), py(9));
    ctx.stroke();

    /* 炮位 / 兵位标记 */
    for (var i = 0; i < MARKERS.length; i++) {
      drawMarker(MARKERS[i][0], MARKERS[i][1]);
    }

    /* 楚河汉界 */
    ctx.fillStyle = '#92633a';
    ctx.font = 'bold ' + Math.round(cell * 0.36) + 'px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('楚 河', px(1.9), py(4.5));
    ctx.fillText('漢 界', px(6.1), py(4.5));

    var st = viewState();
    var board = st.board;

    /* 上一步的起止格 */
    var mark = app.review === null ? app.lastMove : (app.review > 0 ? app.moves[app.review - 1] : null);
    if (mark) {
      drawCorners(mark[0], mark[1], '#2e8ad0');
      drawCorners(mark[2], mark[3], '#2e8ad0');
    }
    /* 提示着法 */
    if (app.hintMove && app.review === null) {
      drawCorners(app.hintMove[0], app.hintMove[1], '#ffc020');
      drawCorners(app.hintMove[2], app.hintMove[3], '#ffc020');
    }

    /* 棋子 */
    for (var rr = 0; rr < 10; rr++) {
      for (var cc = 0; cc < 9; cc++) {
        var code = board[rr * 9 + cc];
        if (code) drawPiece(code, rr, cc);
      }
    }

    /* 可落子提示 */
    for (var t = 0; t < app.targets.length; t++) {
      var tr = app.targets[t][0], tc = app.targets[t][1];
      if (board[tr * 9 + tc]) {
        ctx.beginPath();
        ctx.arc(px(tc), py(tr), cell * 0.46, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffc020';
        ctx.lineWidth = 3;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(px(tc), py(tr), cell * 0.15, 0, Math.PI * 2);
        ctx.fillStyle = '#ffc020';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px(tc), py(tr), cell * 0.15, 0, Math.PI * 2);
        ctx.strokeStyle = '#b0800c';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    /* 选中的棋子 */
    if (app.selected && app.review === null) {
      ctx.beginPath();
      ctx.arc(px(app.selected[1]), py(app.selected[0]), cell * 0.47, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffc020';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }

    /* 被将军的将 / 帅 */
    if (app.review === null) {
      var colors = [RED, BLACK];
      for (var k = 0; k < 2; k++) {
        var kp = st.kingPos[colors[k]];
        if (kp && st.inCheck(colors[k])) {
          ctx.beginPath();
          ctx.arc(px(kp[1]), py(kp[0]), cell * 0.49, 0, Math.PI * 2);
          ctx.strokeStyle = '#de3026';
          ctx.lineWidth = 3.5;
          ctx.stroke();
        }
      }
    }

    /* 拖动中的棋子跟着手指 */
    if (drag) {
      var rect = canvas.getBoundingClientRect();
      drawPiece(drag.code, drag.r, drag.c, drag.x - rect.left, drag.y - rect.top);
    }
  }

  function drawMarker(c, r) {
    var cell = m.cell;
    var x = px(c), y = py(r);
    var d = cell * 0.11, len = cell * 0.19;
    ctx.strokeStyle = '#4e341e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var sx = -1; sx <= 1; sx += 2) {
      for (var sy = -1; sy <= 1; sy += 2) {
        if (c === 0 && sx < 0) continue;
        if (c === 8 && sx > 0) continue;
        if (r === 0 && sy < 0) continue;
        if (r === 9 && sy > 0) continue;
        var x0 = x + sx * d, y0 = y + sy * d;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + (sx < 0 ? len : -len), y0);
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0, y0 + (sy < 0 ? len : -len));
      }
    }
    ctx.stroke();
  }

  function drawCorners(r, c, color) {
    var cell = m.cell;
    var x = px(c), y = py(r);
    var R = cell * 0.42, len = cell * 0.2, t = Math.max(2, cell / 20);
    ctx.strokeStyle = color;
    ctx.lineWidth = t;
    ctx.beginPath();
    for (var sx = -1; sx <= 1; sx += 2) {
      for (var sy = -1; sy <= 1; sy += 2) {
        var x0 = x + sx * R, y0 = y + sy * R;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + (sx < 0 ? len : -len), y0);
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0, y0 + (sy < 0 ? len : -len));
      }
    }
    ctx.stroke();
  }

  function drawPiece(code, r, c, atX, atY) {
    var cell = m.cell;
    var x = (atX === undefined) ? px(c) : atX;
    var y = (atY === undefined) ? py(r) : atY;
    var R = cell * 0.44;
    var red = XQ.codeColor(code) === RED;
    var edge = red ? '#ac2628' : '#2c2c34';
    var text = red ? '#ac1c1e' : '#1e1e26';

    ctx.save();
    ctx.globalAlpha = (atX === undefined) ? 1 : 0.85;
    /* 影子 */
    ctx.beginPath();
    ctx.ellipse(x, y + R * 0.88, R * 0.9, R * 0.22, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fill();
    /* 底 */
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fillStyle = edge;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, R - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#f6e7c8';
    ctx.fill();
    /* 内圈 */
    ctx.beginPath();
    ctx.arc(x, y, Math.max(5, R - 7), 0, Math.PI * 2);
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    /* 字 */
    ctx.fillStyle = text;
    ctx.font = 'bold ' + Math.round(R * 1.25) + 'px system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(XQ.CHARS[red ? RED : BLACK][XQ.codeKind(code)], x, y + 1);
    ctx.restore();
  }

  /* ---------------- 触摸操作 ---------------- */
  function cellAt(clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var x = clientX - rect.left, y = clientY - rect.top;
    var c = Math.round((x - m.ox) / m.cell);
    var r = Math.round((y - m.oy) / m.cell);
    if (r < 0 || r > 9 || c < 0 || c > 8) return null;
    return [r, c];
  }

  function isTarget(r, c) {
    for (var i = 0; i < app.targets.length; i++) {
      if (app.targets[i][0] === r && app.targets[i][1] === c) return true;
    }
    return false;
  }

  function isHumanTurn() {
    if (app.mode === 'pvp') return true;
    return app.state.turn === app.humanColor;
  }

  function selectCell(r, c) {
    app.selected = [r, c];
    app.targets = [];
    var moves = XQ.legalMoves(app.state, app.state.turn);
    for (var i = 0; i < moves.length; i++) {
      if (moves[i][0] === r && moves[i][1] === c) app.targets.push([moves[i][2], moves[i][3]]);
    }
    draw();
  }

  function clearSelection() {
    app.selected = null;
    app.targets = [];
    draw();
  }

  function bindCanvas() {
    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      unlockAudio();
      if (app.review !== null || app.result || app.thinking) return;
      var cell = cellAt(ev.clientX, ev.clientY);
      if (!cell) { clearSelection(); return; }
      var r = cell[0], c = cell[1];

      /* 已经选好棋子，点目标就落子 */
      if (app.selected) {
        if (isTarget(r, c)) { doMove(app.selected[0], app.selected[1], r, c); return; }
        if (app.selected[0] === r && app.selected[1] === c) { clearSelection(); return; }
      }

      var code = app.state.board[r * 9 + c];
      if (code && XQ.codeColor(code) === app.state.turn && isHumanTurn()) {
        selectCell(r, c);
        drag = { r: r, c: c, code: code, x: ev.clientX, y: ev.clientY };
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
        return;
      }
      clearSelection();
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      ev.preventDefault();
      drag.x = ev.clientX;
      drag.y = ev.clientY;
      draw();
    });

    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', function () { drag = null; draw(); });
  }

  function endDrag(ev) {
    if (!drag) return;
    var d = drag;
    drag = null;
    var cell = cellAt(ev.clientX, ev.clientY);
    if (cell) {
      var r = cell[0], c = cell[1];
      if (isTarget(r, c)) { doMove(d.r, d.c, r, c); return; }
      if (r === d.r && c === d.c) { draw(); return; }   /* 原地不动，保持选中 */
      var code = app.state.board[r * 9 + c];
      if (code && XQ.codeColor(code) === app.state.turn && isHumanTurn()) {
        selectCell(r, c);
        return;
      }
    }
    draw();
  }

  /* ---------------- 走子 ---------------- */
  function doMove(fr, fc, tr, tc) {
    var legal = XQ.legalMoves(app.state, app.state.turn);
    var found = null;
    for (var i = 0; i < legal.length; i++) {
      if (legal[i][0] === fr && legal[i][1] === fc && legal[i][2] === tr && legal[i][3] === tc) {
        found = legal[i];
        break;
      }
    }
    if (!found) { clearSelection(); return; }
    applyMove(found, false);
  }

  function applyMove(mv, byAI) {
    var st = app.state;
    var mover = st.turn;
    var notation = XQ.moveNotation(st, mv);
    var captured = st.board[mv[2] * 9 + mv[3]];
    st.doMove(mv);

    app.moves.push([mv[0], mv[1], mv[2], mv[3]]);
    app.history.push({ notation: notation, color: mover, captured: captured });
    app.snapshots.push({ board: st.boardString(), turn: st.turn });
    app.lastMove = [mv[0], mv[1], mv[2], mv[3]];
    app.selected = null;
    app.targets = [];
    app.hintMove = null;

    playSound(captured ? 'capture' : 'move');

    var res = XQ.gameResult(st);
    if (res.status !== 'playing') {
      app.result = res;
      stopThinking();
      playSound('win');
      showResult(res);
      renderRecord();
      updateStatus();
      draw();
      return;
    }

    if (st.inCheck(st.turn)) playSound('check');

    renderRecord();
    updateStatus();
    draw();

    if (app.mode === 'ai' && st.turn !== app.humanColor && !byAI) startAI();
  }

  function undo() {
    if (app.result || !app.moves.length) return;
    app.epoch++;                    /* AI 还在想的话，旧回信作废，免得下到退回去的局面上 */
    var n = 1;
    if (app.mode === 'ai' && app.state.turn === app.humanColor && app.moves.length >= 2) {
      n = 2;
      app.aiAvoid = app.moves[app.moves.length - 2];   /* 让 AI 换个走法 */
    }
    for (var i = 0; i < n && app.moves.length; i++) {
      app.state.undoMove();
      app.moves.pop();
      app.history.pop();
      app.snapshots.pop();
    }
    app.lastMove = app.moves.length ? app.moves[app.moves.length - 1] : null;
    app.selected = null;
    app.targets = [];
    app.hintMove = null;
    app.result = null;
    stopThinking();
    app.review = null;
    app.reviewState = null;
    renderRecord();
    updateStatus();
    draw();
    showToast('已悔棋');
    if (app.mode === 'ai' && app.state.turn !== app.humanColor) startAI();
  }

  function newGame() {
    app.state = new XQ.GameState();
    app.selected = null;
    app.targets = [];
    app.lastMove = null;
    app.history = [];
    app.moves = [];
    app.snapshots = [{ board: app.state.boardString(), turn: app.state.turn }];
    app.result = null;
    stopThinking();
    app.aiAvoid = null;
    app.hintMove = null;
    app.review = null;
    app.reviewState = null;
    app.epoch++;
    renderRecord();
    updateStatus();
    draw();
  }

  /* ---------------- AI ---------------- */
  function initWorker() {
    if (app.worker) return;
    try {
      app.worker = new Worker('ai-worker.js');
      app.worker.onmessage = onWorkerMessage;
      app.worker.onerror = function () { app.worker = null; };
    } catch (e) {
      app.worker = null;
    }
  }

  function requestAI(kind, depth, timeLimit, forbid) {
    var board = app.state.boardString();
    var turn = app.state.turn;
    var id = ++app.reqSeq;
    app.pending[id] = { kind: kind, epoch: app.epoch };
    if (app.worker) {
      app.worker.postMessage({
        type: 'best', id: id, kind: kind, board: board, turn: turn,
        depth: depth, timeLimit: timeLimit, forbid: forbid || null
      });
      return;
    }
    /* 没有 Worker 就在主线程算（会短暂卡一下） */
    setTimeout(function () {
      var st = XQ.GameState.fromBoardString(board, turn);
      var mv = null, notation = '';
      try {
        mv = XQ.bestMove(st, depth, timeLimit, true, forbid || null);
        if (mv) notation = XQ.moveNotation(st, mv);
      } catch (e) { mv = null; }
      onWorkerMessage({ data: { id: id, kind: kind, move: mv, notation: notation } });
    }, 30);
  }

  function onWorkerMessage(ev) {
    var msg = ev.data || {};
    clearTimeout(app.slowTimer);
    app.slowTimer = null;
    app.slow = false;
    var req = app.pending[msg.id];
    delete app.pending[msg.id];
    if (!req) return;
    /* 换局或读档之后，旧回信作废 */
    if (req.epoch !== app.epoch) return;
    if (req.kind === 'hint') {
      showHintResult(msg);
      return;
    }
    app.thinking = false;
    app.slow = false;
    updateStatus();
    if (!msg.move) return;
    applyMove(msg.move, true);
  }

  function startAI() {
    if (app.mode !== 'ai' || app.result) return;
    if (app.state.turn === app.humanColor) return;
    if (app.thinking) return;
    app.thinking = true;
    updateStatus();
    draw();
    var depth = app.difficulty === 1 ? 2 : 4;
    var limit = app.difficulty === 1 ? 0.8 : 1.8;
    var forbid = app.aiAvoid;
    app.aiAvoid = null;
    initWorker();
    requestAI('best', depth, limit, forbid);
    /* 手机上网慢的时候，AI 的脚本还在下载，等一会儿还没回话就告诉用户 */
    clearTimeout(app.slowTimer);
    app.slowTimer = setTimeout(function () {
      if (app.thinking) { app.slow = true; updateStatus(); }
    }, 4000);
  }

  /* AI 停下来的时候，把「还在想」的提示收掉 */
  function stopThinking() {
    app.thinking = false;
    app.slow = false;
    clearTimeout(app.slowTimer);
    app.slowTimer = null;
  }

  /* ---------------- 提示 ---------------- */
  function requestHint() {
    if (app.result) return;
    if (app.mode === 'ai' && app.state.turn !== app.humanColor) {
      showToast('轮到黑方了，提示要等自己走');
      return;
    }
    el.hintText.textContent = '正在想…';
    el.hintSub.textContent = '稍等一下';
    openOverlay('hintOverlay');
    initWorker();
    requestAI('hint', 3, 1.2, null);
  }

  function showHintResult(msg) {
    if (!msg.move) {
      el.hintText.textContent = '想不出来';
      el.hintSub.textContent = '这步没什么好办法';
      return;
    }
    el.hintText.textContent = msg.notation;
    el.hintSub.textContent = (app.state.turn === RED ? '红方' : '黑方') + '可以这样走';
    app.hintMove = msg.move;
    draw();
  }

  /* ---------------- 状态 / 棋谱 ---------------- */
  function updateStatus() {
    var turn = app.state.turn;
    var html = '';
    if (app.result) {
      html = '<span>' + app.result.message + '</span>';
    } else if (app.thinking) {
      html = '<span class="turn-black">黑方思考中…' +
             (app.slow ? '（网络有点慢，请稍等）' : '') + '</span>';
    } else {
      var cls = turn === RED ? 'turn-red' : 'turn-black';
      html = '<span class="' + cls + '">' + (turn === RED ? '红方' : '黑方') + '走棋</span>';
    }
    html += '<span class="dim">第 ' + Math.ceil(app.moves.length / 2) + ' 回合 · ' +
            modeLabel() + ' · ' + levelLabel() + '</span>';
    el.status.innerHTML = html;
    el.btnLevel.textContent = levelLabel();
    el.btnMode.textContent = modeLabel();
    el.btnSound.textContent = app.sound ? '🔔' : '🔕';
    el.menuInfo.innerHTML = '难度：' + levelLabel() + ' · 对战：' + modeLabel() +
                            '<br>音效：' + (app.sound ? '开' : '关') +
                            ' · 已走 ' + app.moves.length + ' 手';
  }

  function renderRecord() {
    var body = el.recordBody;
    body.innerHTML = '';
    if (!app.history.length) {
      body.innerHTML = '<div class="empty">还没有落子</div>';
      return;
    }
    for (var i = 0; i < app.history.length; i += 2) {
      var row = document.createElement('div');
      row.className = 'rec-row';
      row.dataset.index = String(i);
      var no = document.createElement('span');
      no.className = 'rec-no';
      no.textContent = (i / 2 + 1) + '.';
      var red = document.createElement('span');
      red.className = 'rec-move red';
      red.textContent = app.history[i].notation;
      var blk = document.createElement('span');
      blk.className = 'rec-move black';
      blk.textContent = app.history[i + 1] ? app.history[i + 1].notation : '';
      row.appendChild(no);
      row.appendChild(red);
      row.appendChild(blk);
      body.appendChild(row);
    }
    body.scrollTop = body.scrollHeight;
  }

  function bindRecord() {
    el.recordBody.addEventListener('click', function (ev) {
      var row = ev.target.closest ? ev.target.closest('.rec-row') : null;
      if (!row) return;
      var idx = parseInt(row.dataset.index, 10);
      enterReview(idx);
    });

    el.btnPrev.addEventListener('click', function () {
      enterReview((app.review === null ? app.snapshots.length - 1 : app.review) - 1);
    });
    el.btnNext.addEventListener('click', function () {
      enterReview((app.review === null ? 0 : app.review) + 1);
    });
    el.btnExitReview.addEventListener('click', exitReview);
  }

  /* 棋谱回看：显示第 idx 步之前的局面 */
  function enterReview(idx) {
    if (idx < 0) idx = 0;
    if (idx >= app.snapshots.length) idx = app.snapshots.length - 1;
    app.review = idx;
    app.reviewState = null;
    app.reviewIndex = -1;
    el.reviewBar.hidden = false;
    el.reviewText.textContent = '第 ' + idx + ' 手之前';
    var rows = el.recordBody.querySelectorAll('.rec-row');
    for (var i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('on', parseInt(rows[i].dataset.index, 10) === idx);
    }
    draw();
  }

  function exitReview() {
    app.review = null;
    app.reviewState = null;
    el.reviewBar.hidden = true;
    var rows = el.recordBody.querySelectorAll('.rec-row');
    for (var i = 0; i < rows.length; i++) rows[i].classList.remove('on');
    draw();
  }

  /* ---------------- 弹窗 ---------------- */
  function openOverlay(id) { $(id).hidden = false; }
  function closeOverlay(id) { $(id).hidden = true; }

  function showResult(res) {
    var title = '对局结束';
    if (res.status === 'red_win') title = '红方胜';
    else if (res.status === 'black_win') title = '黑方胜';
    else if (res.status === 'draw') title = '和棋';
    el.resultTitle.textContent = title;
    el.resultText.textContent = res.message;
    openOverlay('resultOverlay');
  }

  /* ---------------- 存档 ---------------- */
  function readSaves() {
    try {
      var raw = window.localStorage.getItem(SAVE_KEY);
      if (!raw) return [];
      var list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function writeSaves(list) {
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(list));
      return true;
    } catch (e) {
      showToast('存不了，浏览器不让写本地存储');
      return false;
    }
  }

  function saveGame() {
    if (!app.moves.length) {
      showToast('还没落子，不用存');
      return;
    }
    var list = readSaves();
    list.unshift({
      id: 's' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      name: '棋局 ' + nowText(),
      time: nowText(),
      moves: app.moves,
      mode: app.mode,
      difficulty: app.difficulty
    });
    if (list.length > MAX_SAVES) list.length = MAX_SAVES;
    if (!writeSaves(list)) return;
    showToast('已保存，共 ' + list.length + ' 局');
    renderSaveList();
  }

  function renderSaveList() {
    var box = el.saveList;
    box.innerHTML = '';
    var list = readSaves();
    if (!list.length) {
      box.innerHTML = '<div class="empty">还没有保存的棋局</div>';
      return;
    }
    list.forEach(function (item, i) {
      var row = document.createElement('div');
      row.className = 'save-item' + (i === 0 ? ' newest' : '');
      var main = document.createElement('div');
      main.className = 'save-main';
      var name = document.createElement('div');
      name.className = 'save-name';
      name.textContent = item.name || ('棋局 ' + (item.time || ''));
      var sub = document.createElement('div');
      sub.className = 'save-sub';
      sub.textContent = (item.time || '') + ' · ' + ((item.moves || []).length) + ' 手 · ' +
                        (item.mode === 'pvp' ? '双人' : '人机');
      main.appendChild(name);
      main.appendChild(sub);
      row.appendChild(main);
      if (i === 0) {
        var badge = document.createElement('span');
        badge.className = 'badge new';
        badge.textContent = '最新';
        row.appendChild(badge);
      }
      var del = document.createElement('button');
      del.className = 'save-del';
      del.textContent = '删除';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var cur = readSaves();
        var next = cur.filter(function (x) { return x.id !== item.id; });
        writeSaves(next);
        renderSaveList();
      });
      row.appendChild(del);
      row.addEventListener('click', function () { loadSave(item); });
      box.appendChild(row);
    });
  }

  function loadSave(item) {
    if (!item || !item.moves) return;
    app.epoch++;
    app.state = new XQ.GameState();
    app.moves = [];
    app.history = [];
    app.snapshots = [{ board: app.state.boardString(), turn: app.state.turn }];
    app.selected = null;
    app.targets = [];
    app.lastMove = null;
    app.hintMove = null;
    app.result = null;
    stopThinking();
    app.review = null;
    app.reviewState = null;
    app.mode = item.mode || 'ai';
    app.difficulty = item.difficulty || 2;

    for (var i = 0; i < item.moves.length; i++) {
      var mv = item.moves[i];
      var legal = XQ.legalMoves(app.state, app.state.turn);
      var found = null;
      for (var j = 0; j < legal.length; j++) {
        if (legal[j][0] === mv[0] && legal[j][1] === mv[1] &&
            legal[j][2] === mv[2] && legal[j][3] === mv[3]) { found = legal[j]; break; }
      }
      if (!found) break;
      var mover = app.state.turn;
      var notation = XQ.moveNotation(app.state, found);
      var captured = app.state.board[found[2] * 9 + found[3]];
      app.state.doMove(found);
      app.moves.push([found[0], found[1], found[2], found[3]]);
      app.history.push({ notation: notation, color: mover, captured: captured });
      app.snapshots.push({ board: app.state.boardString(), turn: app.state.turn });
    }
    app.lastMove = app.moves.length ? app.moves[app.moves.length - 1] : null;

    closeOverlay('saveOverlay');
    closeOverlay('menuOverlay');
    renderRecord();
    updateStatus();
    draw();
    showToast('棋局已读取');
    if (app.mode === 'ai' && app.state.turn !== app.humanColor) startAI();
  }

  /* ---------------- 按钮 ---------------- */
  function act(name) {
    switch (name) {
      case 'new':
        if (app.moves.length && !window.confirm('开始新局？现在的棋会被清掉。')) return;
        closeOverlay('menuOverlay');
        closeOverlay('resultOverlay');
        newGame();
        break;
      case 'undo':
        closeOverlay('menuOverlay');
        undo();
        break;
      case 'hint':
        closeOverlay('menuOverlay');
        requestHint();
        break;
      case 'level':
        app.difficulty = app.difficulty === 2 ? 1 : 2;
        updateStatus();
        showToast('难度：' + levelLabel());
        break;
      case 'mode':
        app.mode = app.mode === 'ai' ? 'pvp' : 'ai';
        app.epoch++;                /* 换了对战方式，AI 旧的回信作废 */
        stopThinking();
        updateStatus();
        showToast('对战：' + modeLabel());
        break;
      case 'sound':
        app.sound = !app.sound;
        if (app.sound) { unlockAudio(); playSound('move'); }
        updateStatus();
        break;
      case 'save':
        saveGame();
        break;
      case 'load':
        renderSaveList();
        closeOverlay('menuOverlay');
        openOverlay('saveOverlay');
        break;
      case 'resume':
        closeOverlay('menuOverlay');
        break;
      case 'closeSave':
        closeOverlay('saveOverlay');
        break;
      case 'closeHint':
        closeOverlay('hintOverlay');
        break;
      case 'closeResult':
        closeOverlay('resultOverlay');
        break;
      default:
        break;
    }
  }

  function bindButtons() {
    document.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!btn) return;
      ev.preventDefault();
      act(btn.getAttribute('data-act'));
    });

    el.btnMenu.addEventListener('click', function () {
      updateStatus();
      openOverlay('menuOverlay');
    });
    el.btnSound.addEventListener('click', function () {
      app.sound = !app.sound;
      if (app.sound) { unlockAudio(); playSound('move'); }
      updateStatus();
    });
    el.btnToggleRecord.addEventListener('click', function () {
      var rec = $('record');
      rec.classList.toggle('collapsed');
      el.btnToggleRecord.textContent = rec.classList.contains('collapsed') ? '展开' : '收起';
      resize();
    });

    /* 点弹窗外的空白处关闭 */
    document.addEventListener('click', function (ev) {
      var overlays = document.querySelectorAll('.overlay');
      for (var i = 0; i < overlays.length; i++) {
        if (overlays[i].hidden) continue;
        if (ev.target === overlays[i]) overlays[i].hidden = true;
      }
    });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    window.addEventListener('error', function (ev) {
      var msg = (ev && ev.message) ? ev.message : '未知错误';
      if (window.console && console.error) console.error(ev.error || msg);
      var line = $('errLine');
      if (line) {
        line.hidden = false;
        line.textContent = '出错：' + msg;
      }
      var t = $('toast');
      if (t) {
        t.textContent = '出错：' + msg;
        t.classList.add('show');
        setTimeout(function () { t.classList.remove('show'); }, 2500);
      }
    });

    el.toast = $('toast');
    el.status = $('status');
    el.boardWrap = $('boardWrap');
    el.recordBody = $('recordBody');
    el.saveList = $('saveList');
    el.hintText = $('hintText');
    el.hintSub = $('hintSub');
    el.resultTitle = $('resultTitle');
    el.resultText = $('resultText');
    el.menuInfo = $('menuInfo');
    el.reviewBar = $('reviewBar');
    el.reviewText = $('reviewText');
    el.btnLevel = $('btnLevel');
    el.btnMode = $('btnMode');
    el.btnSound = $('btnSound');
    el.btnMenu = $('btnMenu');
    el.btnPrev = $('btnPrev');
    el.btnNext = $('btnNext');
    el.btnExitReview = $('btnExitReview');
    el.btnToggleRecord = $('btnToggleRecord');

    canvas = $('board');
    ctx = canvas.getContext('2d');

    bindCanvas();
    bindRecord();
    bindButtons();

    newGame();
    resize();
    initWorker();

    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 200); });
    if (window.ResizeObserver) {
      new ResizeObserver(resize).observe(el.boardWrap);
    }
    /* 防止双指缩放把页面撑坏 */
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  window.__CHESS_LOADED__ = true;
})();
