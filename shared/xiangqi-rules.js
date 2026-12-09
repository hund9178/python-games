/* -*- coding: utf-8 -*-
 * 中国象棋规则引擎（JavaScript 版）
 * ========================================
 * 由 Python 版 xiangqi_rules.py 移植而来，行为保持一致：
 *   · 全部棋子走法：车马炮相仕帅兵 / 将士象卒
 *   · 特殊限制：蹩马腿、塞象眼、炮需炮架、象士不可过河、兵过河可横走且不可后退
 *   · 将帅限九宫，飞将（照面）判定
 *   · 将军 / 将死 / 困毙（无棋可走同样判负）
 *   · 三次重复局面、60 回合无吃子判和
 *   · 中文着法记谱（前 / 后 / 中 + 进 / 退 / 平）
 *   · Alpha-Beta 搜索 AI（迭代加深 + 时间控制 + 静态评估）
 *
 * 浏览器里用 <script src="xiangqi-rules.js"></script> 引入，
 * 之后通过 window.XQ 使用；Web Worker 里用 importScripts 引入。
 */
(function (global) {
  'use strict';

  var ROWS = 10, COLS = 9;
  var RED = 'r', BLACK = 'b';

  var ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  var DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  var HORSE = [[-2, -1], [-2, 1], [2, -1], [2, 1],
               [-1, -2], [-1, 2], [1, -2], [1, 2]];

  /* 棋子字母 -> 中文 */
  var CHARS = {
    r: { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵' },
    b: { K: '将', A: '士', B: '象', N: '马', R: '车', C: '炮', P: '卒' }
  };

  /* 基础子力价值 */
  var VALUE = { R: 900, C: 460, N: 420, B: 220, A: 220, P: 100, K: 10000 };
  var CN_NUM = '一二三四五六七八九';
  var MATE = 100000;
  var INF = 1000000;
  var REP_PENALTY = 60;   /* 重复局面的扣分（越小越不喜欢重复） */

  /* ------------------------------------------------------------------
   * 棋子编码
   *   0        = 空
   *   1..7     = 红方 K A B N R C P
   *   9..15    = 黑方 K A B N R C P
   * 低 3 位是棋种，第 4 位（值 8）表示黑方。
   * ------------------------------------------------------------------ */
  var KIND_INDEX = { K: 0, A: 1, B: 2, N: 3, R: 4, C: 5, P: 6 };
  var KIND_LETTER = ['K', 'A', 'B', 'N', 'R', 'C', 'P'];

  function pieceCode(kind, color) {
    return KIND_INDEX[kind] + 1 + (color === BLACK ? 8 : 0);
  }
  function codeKind(code) { return KIND_LETTER[(code & 7) - 1]; }
  function codeColor(code) { return (code & 8) ? BLACK : RED; }

  /* ------------------------------------------------------------------
   * Zobrist 哈希键
   * ------------------------------------------------------------------ */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var ZLO = new Uint32Array(90 * 14 + 1);
  var ZHI = new Uint32Array(90 * 14 + 1);
  (function initZobrist() {
    var rnd = mulberry32(20261123);
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        for (var k = 0; k < 7; k++) {
          for (var col = 0; col < 2; col++) {
            var i = (r * COLS + c) * 14 + k * 2 + col;
            ZLO[i] = (rnd() * 4294967296) >>> 0;
            ZHI[i] = (rnd() * 4294967296) >>> 0;
          }
        }
      }
    }
    ZLO[90 * 14] = (rnd() * 4294967296) >>> 0;
    ZHI[90 * 14] = (rnd() * 4294967296) >>> 0;
  })();
  var SIDE_IDX = 90 * 14;

  function zIdx(r, c, code) {
    return (r * COLS + c) * 14 + ((code & 7) - 1) * 2 + ((code & 8) ? 1 : 0);
  }

  /* ------------------------------------------------------------------
   * 基础工具
   * ------------------------------------------------------------------ */
  function opposite(color) { return color === RED ? BLACK : RED; }
  function inBoard(r, c) { return r >= 0 && r < ROWS && c >= 0 && c < COLS; }
  function inPalace(r, c, color) {
    if (c < 3 || c > 5) return false;
    return color === RED ? (r >= 7 && r <= 9) : (r >= 0 && r <= 2);
  }
  function ownHalf(r, color) { return color === RED ? r >= 5 : r <= 4; }
  function crossedRiver(r, color) { return color === RED ? r <= 4 : r >= 5; }

  function moveKey(mv) {
    return ((mv[0] * COLS + mv[1]) * ROWS + mv[2]) * COLS + mv[3];
  }

  /* ==================================================================
   * 局面
   * ================================================================== */
  function GameState() {
    this.board = new Int8Array(ROWS * COLS);
    this.turn = RED;
    this.halfmoves = 0;
    this.kingPos = { r: [9, 4], b: [0, 4] };
    this.history = [];
    this.hashLo = 0;
    this.hashHi = 0;
    this.posCounts = new Map();
    this.setup();
  }

  GameState.prototype.setup = function () {
    var b = this.board;
    b.fill(0);
    var back = 'RNBAKABNR';
    for (var i = 0; i < 9; i++) {
      b[0 * COLS + i] = pieceCode(back[i], BLACK);
      b[9 * COLS + i] = pieceCode(back[i], RED);
    }
    b[2 * COLS + 1] = pieceCode('C', BLACK);
    b[2 * COLS + 7] = pieceCode('C', BLACK);
    b[7 * COLS + 1] = pieceCode('C', RED);
    b[7 * COLS + 7] = pieceCode('C', RED);
    for (var j = 0; j < COLS; j += 2) {
      b[3 * COLS + j] = pieceCode('P', BLACK);
      b[6 * COLS + j] = pieceCode('P', RED);
    }
    this.turn = RED;
    this.history = [];
    this.halfmoves = 0;
    this.kingPos = { r: [9, 4], b: [0, 4] };
    this.recomputeHash();
    this.posCounts = new Map();
    this.posCounts.set(this.hashKey(), 1);
  };

  GameState.prototype.copy = function () {
    var s = Object.create(GameState.prototype);
    s.board = new Int8Array(this.board);
    s.turn = this.turn;
    s.kingPos = { r: this.kingPos.r.slice(), b: this.kingPos.b.slice() };
    s.hashLo = this.hashLo;
    s.hashHi = this.hashHi;
    s.history = [];
    s.halfmoves = this.halfmoves;
    s.posCounts = new Map(this.posCounts);
    return s;
  };

  GameState.prototype.recomputeHash = function () {
    var lo = 0, hi = 0;
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var code = this.board[r * COLS + c];
        if (!code) continue;
        var idx = zIdx(r, c, code);
        lo ^= ZLO[idx]; hi ^= ZHI[idx];
      }
    }
    if (this.turn === BLACK) { lo ^= ZLO[SIDE_IDX]; hi ^= ZHI[SIDE_IDX]; }
    this.hashLo = lo >>> 0;
    this.hashHi = hi >>> 0;
  };

  GameState.prototype.hashKey = function () {
    return this.hashHi.toString(36) + ':' + this.hashLo.toString(36);
  };

  /* 执行一步棋，返回被吃掉的棋子编码（没有则 0）。 */
  GameState.prototype.doMove = function (mv) {
    var fr = mv[0], fc = mv[1], tr = mv[2], tc = mv[3];
    var b = this.board;
    var piece = b[fr * COLS + fc];
    var captured = b[tr * COLS + tc];
    var turnBefore = this.turn;
    var loBefore = this.hashLo, hiBefore = this.hashHi;
    var halfBefore = this.halfmoves;

    if (captured) {
      var ci = zIdx(tr, tc, captured);
      this.hashLo = (this.hashLo ^ ZLO[ci]) >>> 0;
      this.hashHi = (this.hashHi ^ ZHI[ci]) >>> 0;
    }
    var pi = zIdx(fr, fc, piece);
    var ti = zIdx(tr, tc, piece);
    this.hashLo = (this.hashLo ^ ZLO[pi] ^ ZLO[ti]) >>> 0;
    this.hashHi = (this.hashHi ^ ZHI[pi] ^ ZHI[ti]) >>> 0;

    b[fr * COLS + fc] = 0;
    b[tr * COLS + tc] = piece;
    if (codeKind(piece) === 'K') {
      this.kingPos[codeColor(piece)] = [tr, tc];
    }

    this.turn = opposite(this.turn);
    this.hashLo = (this.hashLo ^ ZLO[SIDE_IDX]) >>> 0;
    this.hashHi = (this.hashHi ^ ZHI[SIDE_IDX]) >>> 0;
    this.halfmoves = captured ? 0 : this.halfmoves + 1;

    this.history.push({
      move: mv, captured: captured, turnBefore: turnBefore,
      hashLo: loBefore, hashHi: hiBefore, halfmoves: halfBefore
    });
    var key = this.hashKey();
    this.posCounts.set(key, (this.posCounts.get(key) || 0) + 1);
    return captured;
  };

  /* 撤销一步棋，返回被撤销的走法。 */
  GameState.prototype.undoMove = function () {
    if (!this.history.length) return null;
    var h = this.history.pop();
    var mv = h.move;
    var fr = mv[0], fc = mv[1], tr = mv[2], tc = mv[3];
    var b = this.board;
    var piece = b[tr * COLS + tc];
    b[fr * COLS + fc] = piece;
    b[tr * COLS + tc] = h.captured;
    if (codeKind(piece) === 'K') {
      this.kingPos[codeColor(piece)] = [fr, fc];
    }

    var key = this.hashKey();
    var cnt = (this.posCounts.get(key) || 0) - 1;
    if (cnt <= 0) this.posCounts.delete(key);
    else this.posCounts.set(key, cnt);

    this.turn = h.turnBefore;
    this.hashLo = h.hashLo;
    this.hashHi = h.hashHi;
    this.halfmoves = h.halfmoves;
    return mv;
  };

  GameState.prototype.inCheck = function (color) {
    var kp = this.kingPos[color];
    if (!kp) return true;
    return isAttacked(this, kp[0], kp[1], opposite(color));
  };

  GameState.prototype.repetitionCount = function () {
    return this.posCounts.get(this.hashKey()) || 0;
  };

  /* 三次重复局面 或 60 回合（120 半步）无吃子 判和。 */
  GameState.prototype.isDraw = function () {
    if (this.repetitionCount() >= 3) return true;
    if (this.halfmoves >= 120) return true;
    return false;
  };

  /* 棋盘字符串，方便存盘和调试：按行从 0 到 9，用 '.' 表示空。 */
  GameState.prototype.boardString = function () {
    var out = [];
    for (var r = 0; r < ROWS; r++) {
      var row = '';
      for (var c = 0; c < COLS; c++) {
        var code = this.board[r * COLS + c];
        if (!code) { row += '.'; continue; }
        var kind = codeKind(code);
        row += (codeColor(code) === RED ? kind : kind.toLowerCase());
      }
      out.push(row);
    }
    return out.join('/');
  };

  /* 从棋盘字符串还原（配合 boardString 使用）。 */
  GameState.fromBoardString = function (text, turn) {
    var s = new GameState();
    s.board.fill(0);
    var rows = text.split('/');
    for (var r = 0; r < ROWS && r < rows.length; r++) {
      var row = rows[r];
      for (var c = 0; c < COLS && c < row.length; c++) {
        var ch = row[c];
        if (ch === '.' || ch === ' ') continue;
        var color = ch === ch.toUpperCase() ? RED : BLACK;
        var kind = ch.toUpperCase();
        s.board[r * COLS + c] = pieceCode(kind, color);
      }
    }
    s.turn = turn || RED;
    s.kingPos = { r: [9, 4], b: [0, 4] };
    for (var rr = 0; rr < ROWS; rr++) {
      for (var cc = 0; cc < COLS; cc++) {
        var code = s.board[rr * COLS + cc];
        if (code && codeKind(code) === 'K') {
          s.kingPos[codeColor(code)] = [rr, cc];
        }
      }
    }
    s.recomputeHash();
    s.posCounts = new Map();
    s.posCounts.set(s.hashKey(), 1);
    s.history = [];
    s.halfmoves = 0;
    return s;
  };

  /* ==================================================================
   * 走法生成
   * ================================================================== */
  function canLand(state, tr, tc, color) {
    var t = state.board[tr * COLS + tc];
    if (!t) return true;
    if (codeColor(t) === color) return false;
    if (codeKind(t) === 'K') return false;   /* 不直接吃将，胜负由将死判定 */
    return true;
  }

  /* 生成单枚棋子的走法（不含自陷将军检查）。 */
  function pieceMoves(state, r, c) {
    var code = state.board[r * COLS + c];
    if (!code) return [];
    var kind = codeKind(code), color = codeColor(code);
    var out = [];
    var i, dr, dc, tr, tc;

    if (kind === 'K') {
      for (i = 0; i < 4; i++) {
        dr = ORTHO[i][0]; dc = ORTHO[i][1];
        tr = r + dr; tc = c + dc;
        if (inPalace(tr, tc, color) && canLand(state, tr, tc, color)) {
          out.push([r, c, tr, tc]);
        }
      }
    } else if (kind === 'A') {
      for (i = 0; i < 4; i++) {
        dr = DIAG[i][0]; dc = DIAG[i][1];
        tr = r + dr; tc = c + dc;
        if (inPalace(tr, tc, color) && canLand(state, tr, tc, color)) {
          out.push([r, c, tr, tc]);
        }
      }
    } else if (kind === 'B') {
      for (i = 0; i < 4; i++) {
        dr = DIAG[i][0]; dc = DIAG[i][1];
        tr = r + 2 * dr; tc = c + 2 * dc;
        if (!inBoard(tr, tc)) continue;
        if (!ownHalf(tr, color)) continue;                 /* 象不可过河 */
        if (state.board[(r + dr) * COLS + (c + dc)] !== 0) continue;  /* 塞象眼 */
        if (canLand(state, tr, tc, color)) out.push([r, c, tr, tc]);
      }
    } else if (kind === 'N') {
      for (i = 0; i < 8; i++) {
        dr = HORSE[i][0]; dc = HORSE[i][1];
        tr = r + dr; tc = c + dc;
        if (!inBoard(tr, tc)) continue;
        var lr, lc;
        if (Math.abs(dr) === 2) { lr = r + Math.trunc(dr / 2); lc = c; }
        else { lr = r; lc = c + Math.trunc(dc / 2); }
        if (state.board[lr * COLS + lc] !== 0) continue;    /* 蹩马腿 */
        if (canLand(state, tr, tc, color)) out.push([r, c, tr, tc]);
      }
    } else if (kind === 'R') {
      for (i = 0; i < 4; i++) {
        dr = ORTHO[i][0]; dc = ORTHO[i][1];
        tr = r + dr; tc = c + dc;
        while (inBoard(tr, tc)) {
          if (state.board[tr * COLS + tc] === 0) {
            out.push([r, c, tr, tc]);
          } else {
            if (canLand(state, tr, tc, color)) out.push([r, c, tr, tc]);
            break;
          }
          tr += dr; tc += dc;
        }
      }
    } else if (kind === 'C') {
      for (i = 0; i < 4; i++) {
        dr = ORTHO[i][0]; dc = ORTHO[i][1];
        tr = r + dr; tc = c + dc;
        /* 第一段：空位，可任意移动（不吃子） */
        while (inBoard(tr, tc) && state.board[tr * COLS + tc] === 0) {
          out.push([r, c, tr, tc]);
          tr += dr; tc += dc;
        }
        if (!inBoard(tr, tc)) continue;
        /* 跳过炮架 */
        tr += dr; tc += dc;
        while (inBoard(tr, tc) && state.board[tr * COLS + tc] === 0) {
          tr += dr; tc += dc;
        }
        /* 第二段：越过炮架后的第一个棋子 */
        if (inBoard(tr, tc) && canLand(state, tr, tc, color)) {
          out.push([r, c, tr, tc]);
        }
      }
    } else if (kind === 'P') {
      var step = color === RED ? -1 : 1;
      tr = r + step; tc = c;
      if (inBoard(tr, tc) && canLand(state, tr, tc, color)) {
        out.push([r, c, tr, tc]);
      }
      if (crossedRiver(r, color)) {          /* 过河后可横走，仍不可后退 */
        for (i = -1; i <= 1; i += 2) {
          tc = c + i;
          if (inBoard(r, tc) && canLand(state, r, tc, color)) {
            out.push([r, c, r, tc]);
          }
        }
      }
    }
    return out;
  }

  /* 全部伪合法走法。 */
  function pseudoMoves(state, color) {
    var out = [];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var code = state.board[r * COLS + c];
        if (code && codeColor(code) === color) {
          var mv = pieceMoves(state, r, c);
          for (var i = 0; i < mv.length; i++) out.push(mv[i]);
        }
      }
    }
    return out;
  }

  /* 全部合法走法（走后己方不被将军）。 */
  function legalMoves(state, color) {
    color = color || state.turn;
    var out = [];
    var all = pseudoMoves(state, color);
    for (var i = 0; i < all.length; i++) {
      state.doMove(all[i]);
      var ok = !state.inCheck(color);
      state.undoMove();
      if (ok) out.push(all[i]);
    }
    return out;
  }

  /* 仅生成吃子走法（用于静态搜索）。 */
  function captureMoves(state, color) {
    var out = [];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var code = state.board[r * COLS + c];
        if (code && codeColor(code) === color) {
          var mv = pieceMoves(state, r, c);
          for (var i = 0; i < mv.length; i++) {
            if (state.board[mv[i][2] * COLS + mv[i][3]] !== 0) out.push(mv[i]);
          }
        }
      }
    }
    return out;
  }

  /* ==================================================================
   * 攻击判定
   * ================================================================== */
  function isAttacked(state, r, c, byColor) {
    var board = state.board;
    var i, dr, dc, rr, cc, code;

    /* 1. 兵 / 卒 */
    if (byColor === RED) {
      if (r + 1 < ROWS) {
        code = board[(r + 1) * COLS + c];
        if (code && codeColor(code) === RED && codeKind(code) === 'P') return true;
      }
      if (r <= 4) {
        for (i = -1; i <= 1; i += 2) {
          cc = c + i;
          if (cc < 0 || cc >= COLS) continue;
          code = board[r * COLS + cc];
          if (code && codeColor(code) === RED && codeKind(code) === 'P') return true;
        }
      }
    } else {
      if (r - 1 >= 0) {
        code = board[(r - 1) * COLS + c];
        if (code && codeColor(code) === BLACK && codeKind(code) === 'P') return true;
      }
      if (r >= 5) {
        for (i = -1; i <= 1; i += 2) {
          cc = c + i;
          if (cc < 0 || cc >= COLS) continue;
          code = board[r * COLS + cc];
          if (code && codeColor(code) === BLACK && codeKind(code) === 'P') return true;
        }
      }
    }

    /* 2. 将 / 帅（相邻） */
    for (i = 0; i < 4; i++) {
      dr = ORTHO[i][0]; dc = ORTHO[i][1];
      rr = r + dr; cc = c + dc;
      if (!inBoard(rr, cc)) continue;
      code = board[rr * COLS + cc];
      if (code && codeColor(code) === byColor && codeKind(code) === 'K') return true;
    }

    /* 3. 仕 / 士（斜邻） */
    for (i = 0; i < 4; i++) {
      dr = DIAG[i][0]; dc = DIAG[i][1];
      rr = r + dr; cc = c + dc;
      if (!inBoard(rr, cc)) continue;
      code = board[rr * COLS + cc];
      if (code && codeColor(code) === byColor && codeKind(code) === 'A') return true;
    }

    /* 4. 相 / 象（2 步斜，需无塞象眼） */
    for (i = -2; i <= 2; i += 4) {
      for (var j = -2; j <= 2; j += 4) {
        rr = r + i; cc = c + j;
        if (!inBoard(rr, cc)) continue;
        code = board[rr * COLS + cc];
        if (!code || codeColor(code) !== byColor || codeKind(code) !== 'B') continue;
        if (board[(r + Math.trunc(i / 2)) * COLS + (c + Math.trunc(j / 2))] === 0) return true;
      }
    }

    /* 5. 马（需无蹩马腿） */
    for (i = 0; i < 8; i++) {
      dr = HORSE[i][0]; dc = HORSE[i][1];
      rr = r + dr; cc = c + dc;
      if (!inBoard(rr, cc)) continue;
      code = board[rr * COLS + cc];
      if (!code || codeColor(code) !== byColor || codeKind(code) !== 'N') continue;
      var lr, lc;
      if (Math.abs(dr) === 2) { lr = rr + Math.trunc(dr / 2); lc = cc; }
      else { lr = rr; lc = cc + Math.trunc(dc / 2); }
      if (board[lr * COLS + lc] === 0) return true;
    }

    /* 6. 车 / 炮 / 飞将（四方向扫描） */
    for (i = 0; i < 4; i++) {
      dr = ORTHO[i][0]; dc = ORTHO[i][1];
      rr = r + dr; cc = c + dc;
      var first = 0;
      while (inBoard(rr, cc)) {
        code = board[rr * COLS + cc];
        if (code) { first = code; break; }
        rr += dr; cc += dc;
      }
      if (!first) continue;
      if (codeColor(first) === byColor) {
        if (codeKind(first) === 'R') return true;
        if (codeKind(first) === 'K' && dc === 0) return true;   /* 飞将 */
      }
      /* 炮：需要恰好一个炮架 */
      var rr2 = rr + dr, cc2 = cc + dc;
      var second = 0;
      while (inBoard(rr2, cc2)) {
        code = board[rr2 * COLS + cc2];
        if (code) { second = code; break; }
        rr2 += dr; cc2 += dc;
      }
      if (second && codeColor(second) === byColor && codeKind(second) === 'C') return true;
    }
    return false;
  }

  /* ==================================================================
   * 中文着法记谱
   * ================================================================== */
  function fileLabel(col, color) {
    if (color === RED) return CN_NUM[COLS - 1 - col];
    return String(col + 1);
  }

  /* 同列存在多个同类棋子时，用 前 / 中 / 后 区分。 */
  function piecePrefix(state, fr, fc, color, kind) {
    var same = [];
    for (var r = 0; r < ROWS; r++) {
      var code = state.board[r * COLS + fc];
      if (code && codeColor(code) === color && codeKind(code) === kind) same.push(r);
    }
    if (same.length <= 1) return '';
    same.sort(function (a, b) { return color === BLACK ? b - a : a - b; });
    var idx = same.indexOf(fr);
    if (same.length === 2) return idx === 0 ? '前' : '后';
    if (same.length === 3) return ['前', '中', '后'][idx];
    if (idx === 0) return '前';
    if (idx === same.length - 1) return '后';
    return '中';
  }

  function moveNotation(state, mv) {
    var fr = mv[0], fc = mv[1], tr = mv[2], tc = mv[3];
    var code = state.board[fr * COLS + fc];
    if (!code) return '';
    var kind = codeKind(code), color = codeColor(code);
    var name = CHARS[color][kind];

    var prefix = piecePrefix(state, fr, fc, color, kind);
    /* 有 前 / 后 / 中 修饰时省略起始纵线，否则写明 */
    var head = prefix ? (prefix + name) : (name + fileLabel(fc, color));

    if (fr === tr) return head + '平' + fileLabel(tc, color);

    var forward = color === RED ? -1 : 1;
    var word = (tr - fr) * forward > 0 ? '进' : '退';
    var target;
    if (kind === 'N' || kind === 'B' || kind === 'A') {
      target = fileLabel(tc, color);          /* 马 / 象 / 仕：写目标纵线 */
    } else {
      var steps = Math.abs(tr - fr);         /* 车 / 炮 / 兵 / 将：写移动行数 */
      target = color === RED ? CN_NUM[steps - 1] : String(steps);
    }
    return head + word + target;
  }

  /* ==================================================================
   * 静态评估
   * ================================================================== */
  function pieceAttacks(state, r, c, tr, tc) {
    var code = state.board[r * COLS + c];
    if (!code) return false;
    var kind = codeKind(code), color = codeColor(code);
    var dr = tc - r, dc = tc - c;
    var rr, cc, stepR, stepC, screen;

    if (kind === 'R') {
      if (dr !== 0 && dc !== 0) return false;
      stepR = dr > 0 ? 1 : (dr < 0 ? -1 : 0);
      stepC = dc > 0 ? 1 : (dc < 0 ? -1 : 0);
      rr = r + stepR; cc = c + stepC;
      while (!(rr === tr && cc === tc)) {
        if (!inBoard(rr, cc) || state.board[rr * COLS + cc] !== 0) return false;
        rr += stepR; cc += stepC;
      }
      return true;
    }

    if (kind === 'C') {
      if (dr !== 0 && dc !== 0) return false;
      stepR = dr > 0 ? 1 : (dr < 0 ? -1 : 0);
      stepC = dc > 0 ? 1 : (dc < 0 ? -1 : 0);
      rr = r + stepR; cc = c + stepC;
      screen = false;
      while (!(rr === tr && cc === tc)) {
        if (!inBoard(rr, cc)) return false;
        if (state.board[rr * COLS + cc] !== 0) {
          if (screen) return false;
          screen = true;
        }
        rr += stepR; cc += stepC;
      }
      return screen;
    }

    if (kind === 'N') {
      if (Math.abs(dr) === 2 && Math.abs(dc) === 1) {
        return state.board[(r + Math.trunc(dr / 2)) * COLS + c] === 0;
      }
      if (Math.abs(dr) === 1 && Math.abs(dc) === 2) {
        return state.board[r * COLS + (c + Math.trunc(dc / 2))] === 0;
      }
      return false;
    }

    if (kind === 'B') {
      if (Math.abs(dr) !== 2 || Math.abs(dc) !== 2) return false;
      return state.board[(r + Math.trunc(dr / 2)) * COLS + (c + Math.trunc(dc / 2))] === 0;
    }

    if (kind === 'A') {
      return Math.abs(dr) === 1 && Math.abs(dc) === 1;
    }

    if (kind === 'K') {
      if (Math.abs(dr) + Math.abs(dc) !== 1) return false;
      if (dc === 0) {                       /* 飞将 */
        var step = dr > 0 ? 1 : -1;
        rr = r + step;
        while (rr !== tr) {
          if (state.board[rr * COLS + c] !== 0) return false;
          rr += step;
        }
      }
      return true;
    }

    if (kind === 'P') {
      var pstep = color === RED ? -1 : 1;
      if (dr === pstep && dc === 0) return true;
      if (crossedRiver(r, color) && dr === 0 && Math.abs(dc) === 1) return true;
      return false;
    }
    return false;
  }

  function kingAttackers(state, color) {
    var kp = state.kingPos[opposite(color)];
    if (!kp) return 0;
    var n = 0;
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var code = state.board[r * COLS + c];
        if (code && codeColor(code) === color && pieceAttacks(state, r, c, kp[0], kp[1])) n++;
      }
    }
    return n;
  }

  function pieceValue(code, r, c) {
    var kind = codeKind(code), color = codeColor(code);
    var v = VALUE[kind];
    if (kind === 'P') {
      if (crossedRiver(r, color)) {
        v = 180;
        if ((color === RED && r <= 2) || (color === BLACK && r >= 7)) v += 20;
      } else {
        v = 100;
      }
    } else if (kind === 'N') {
      v += (4 - Math.abs(c - 4)) * 10;
    } else if (kind === 'C') {
      v += (4 - Math.abs(c - 4)) * 6;
    } else if (kind === 'R') {
      v += (4 - Math.abs(c - 4)) * 5;
    } else if (kind === 'A' || kind === 'B') {
      v += 15;
    }
    return v;
  }

  function evaluate(state) {
    var raw = 0;
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var code = state.board[r * COLS + c];
        if (!code) continue;
        var v = pieceValue(code, r, c);
        raw += codeColor(code) === RED ? v : -v;
      }
    }
    raw += 25 * (kingAttackers(state, RED) - kingAttackers(state, BLACK));
    if (state.inCheck(BLACK)) raw += 40;
    if (state.inCheck(RED)) raw -= 40;
    return state.turn === RED ? raw : -raw;
  }

  /* ==================================================================
   * 搜索
   * ================================================================== */
  function Timeout() { this.message = '搜索超时'; }

  /* 走法排序：吃子优先（MVV-LVA），其次杀手着法。 */
  function orderMoves(state, moves, killers) {
    var scored = [];
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i];
      var victim = state.board[mv[2] * COLS + mv[3]];
      var score = 0;
      if (victim) {
        score = 10000 + VALUE[codeKind(victim)] * 12 - VALUE[codeKind(state.board[mv[0] * COLS + mv[1]])];
      }
      if (killers && killers.has(moveKey(mv))) score += 9000;
      scored.push({ score: score, mv: mv });
    }
    scored.sort(function (a, b) { return b.score - a.score; });
    var out = [];
    for (var j = 0; j < scored.length; j++) out.push(scored[j].mv);
    return out;
  }

  function quiesce(state, alpha, beta, deadline) {
    if (Date.now() > deadline) throw new Timeout();
    var stand = evaluate(state);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;

    var caps = captureMoves(state, state.turn);
    caps = orderMoves(state, caps, null);
    for (var i = 0; i < caps.length; i++) {
      state.doMove(caps[i]);
      var score;
      try {
        score = -quiesce(state, -beta, -alpha, deadline);
      } finally {
        state.undoMove();
      }
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(state, depth, alpha, beta, deadline, killers) {
    if (Date.now() > deadline) throw new Timeout();
    if (state.repetitionCount() >= 3) return 0;    /* 同一局面第三次出现，判和 */
    if (depth <= 0) return quiesce(state, alpha, beta, deadline);

    var moves = legalMoves(state, state.turn);
    if (!moves.length) return -MATE;               /* 将死或困毙均为负 */

    moves = orderMoves(state, moves, killers);
    var best = -INF;
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i];
      state.doMove(mv);
      var score;
      try {
        score = -negamax(state, depth - 1, -beta, -alpha, deadline, killers);
        if (state.repetitionCount() >= 2) score -= REP_PENALTY;
      } finally {
        state.undoMove();
      }
      if (score > best) {
        best = score;
        if (score > alpha) alpha = score;
        if (alpha >= beta) break;
      }
    }
    return best;
  }

  function resultHashes(state, moves) {
    var out = [];
    for (var i = 0; i < moves.length; i++) {
      state.doMove(moves[i]);
      out.push(state.hashKey());
      state.undoMove();
    }
    return out;
  }

  /* 过滤掉会让局面重复的走法，避免 AI 来回走同一手。 */
  function filterRepetitionMoves(state, moves) {
    if (!moves.length || !state.posCounts.size) return moves;
    var hashes = resultHashes(state, moves);
    var fresh = [];
    for (var i = 0; i < moves.length; i++) {
      if (!state.posCounts.has(hashes[i])) fresh.push(moves[i]);
    }
    if (fresh.length) return fresh;
    var caps = [];
    for (var j = 0; j < moves.length; j++) {
      if (state.board[moves[j][2] * COLS + moves[j][3]] !== 0) caps.push(moves[j]);
    }
    return caps.length ? caps : moves;
  }

  /* 搜索最佳走法，返回 [fr,fc,tr,tc] 或 null。 */
  function bestMove(state, depth, timeLimit, avoidRepetition, forbid) {
    depth = depth || 4;
    timeLimit = timeLimit || 2.0;
    var deadline = Date.now() + timeLimit * 1000;
    var moves = legalMoves(state, state.turn);
    if (!moves.length) return null;

    if (forbid) {
      var fk = moveKey(forbid);
      var rest = [];
      for (var i = 0; i < moves.length; i++) {
        if (moveKey(moves[i]) !== fk) rest.push(moves[i]);
      }
      if (rest.length) moves = rest;
    }
    if (avoidRepetition !== false) moves = filterRepetitionMoves(state, moves);
    var best = moves[0];
    try {
      for (var d = 1; d <= depth; d++) {
        var alpha = -INF;
        var scored = [];
        var ordered = orderMoves(state, moves, null);
        for (var j = 0; j < ordered.length; j++) {
          var mv = ordered[j];
          state.doMove(mv);
          var score;
          try {
            if (alpha === -INF) {
              score = -negamax(state, d - 1, -INF, INF, deadline, null);
            } else {
              score = -negamax(state, d - 1, -INF, -alpha, deadline, null);
              if (score > alpha) {
                /* 复搜一次拿到准确分数，免得被剪枝的假分数带偏 */
                score = -negamax(state, d - 1, -INF, INF, deadline, null);
              }
            }
            if (score > alpha) alpha = score;
          } finally {
            state.undoMove();
          }
          scored.push({ score: score, mv: mv });
          if (Date.now() > deadline) throw new Timeout();
        }
        scored.sort(function (a, b) { return b.score - a.score; });
        var next = [];
        for (var k = 0; k < scored.length; k++) next.push(scored[k].mv);
        moves = next;
        best = moves[0];
        if (alpha >= MATE - 100) break;
      }
    } catch (e) {
      /* 超时或异常：用已经算出的最好一步 */
    }
    return best;
  }

  /* ==================================================================
   * 对局结果
   * ================================================================== */
  function gameResult(state) {
    if (!legalMoves(state, state.turn).length) {
      var loser = state.turn;
      var msg = state.inCheck(loser)
        ? (loser === RED ? '红方被将死，黑方胜' : '黑方被将死，红方胜')
        : (loser === RED ? '红方无子可动（困毙），黑方胜' : '黑方无子可动（困毙），红方胜');
      return { status: loser === RED ? 'black_win' : 'red_win', message: msg };
    }
    if (state.isDraw()) {
      return { status: 'draw', message: '和棋（局面重复或久未吃子）' };
    }
    return { status: 'playing', message: '' };
  }

  var XQ = {
    ROWS: ROWS, COLS: COLS, RED: RED, BLACK: BLACK,
    CHARS: CHARS, VALUE: VALUE, CN_NUM: CN_NUM,
    MATE: MATE, INF: INF,
    GameState: GameState,
    opposite: opposite, inBoard: inBoard, inPalace: inPalace,
    ownHalf: ownHalf, crossedRiver: crossedRiver,
    pieceCode: pieceCode, codeKind: codeKind, codeColor: codeColor,
    pieceMoves: pieceMoves, pseudoMoves: pseudoMoves, legalMoves: legalMoves,
    captureMoves: captureMoves, isAttacked: isAttacked,
    moveNotation: moveNotation, fileLabel: fileLabel,
    evaluate: evaluate, bestMove: bestMove,
    filterRepetitionMoves: filterRepetitionMoves,
    gameResult: gameResult, moveKey: moveKey
  };

  global.XQ = XQ;
  if (typeof module !== 'undefined' && module.exports) module.exports = XQ;
})(typeof self !== 'undefined' ? self : this);
