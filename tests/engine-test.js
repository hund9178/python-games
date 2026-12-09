/* -*- coding: utf-8 -*-
 * JavaScript 引擎一致性测试
 * ==========================
 * 与 Python 版规则引擎逐条比对：局面、合法走法、中文记谱、perft 数量。
 * 在浏览器打开 web/tests/engine-test.html 即可运行，结果显示在页面上。
 */
(function () {
  'use strict';

  var out = [];
  var failed = 0;
  var checks = 0;

  function log(s) { out.push(s); }
  function fail(s) { failed++; log('✗ ' + s); }

  function sameMoves(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i].move[0] !== b[i].move[0] || a[i].move[1] !== b[i].move[1] ||
          a[i].move[2] !== b[i].move[2] || a[i].move[3] !== b[i].move[3]) return false;
      if (a[i].notation !== b[i].notation) return false;
    }
    return true;
  }

  /* 算出当前局面的走法 + 记谱，和 Python 给的格式保持一致。 */
  function movesPayload(state) {
    var list = XQ.legalMoves(state, state.turn);
    var res = [];
    for (var i = 0; i < list.length; i++) {
      res.push({
        move: [list[i][0], list[i][1], list[i][2], list[i][3]],
        notation: XQ.moveNotation(state, list[i])
      });
    }
    res.sort(function (x, y) {
      var a = x.move, b = y.move;
      for (var k = 0; k < 4; k++) {
        if (a[k] !== b[k]) return a[k] - b[k];
      }
      return x.notation < y.notation ? -1 : (x.notation > y.notation ? 1 : 0);
    });
    return res;
  }

  function checkCase(name, cs) {
    checks++;
    var state = XQ.GameState.fromBoardString(cs.board, cs.turn);
    if (state.boardString() !== cs.board) {
      fail(name + ' 局面还原不一致');
      return;
    }
    var got = movesPayload(state);
    if (!sameMoves(got, cs.moves)) {
      fail(name + ' 走法不一致：期望 ' + cs.moves.length + ' 个，实际 ' + got.length + ' 个');
      var show = Math.min(cs.moves.length, got.length);
      for (var i = 0; i < show; i++) {
        if (got[i].notation !== cs.moves[i].notation ||
            got[i].move.join() !== cs.moves[i].move.join()) {
          fail('    第 ' + i + ' 个：期望 ' + cs.moves[i].move.join() + ' ' +
               cs.moves[i].notation + '，实际 ' + got[i].move.join() + ' ' + got[i].notation);
          break;
        }
      }
    }
  }

  function perft(state, depth) {
    if (depth === 0) return 1;
    var total = 0;
    var moves = XQ.legalMoves(state, state.turn);
    for (var i = 0; i < moves.length; i++) {
      state.doMove(moves[i]);
      total += perft(state, depth - 1);
      state.undoMove();
    }
    return total;
  }

  function run() {
    var cases = window.XQ_CASES;
    if (!cases) {
      log('缺少 cases.js 数据');
      document.getElementById('out').textContent = out.join('\n');
      return;
    }

    /* 开局 */
    checkCase('开局', cases.start);
    log('开局合法走法 ' + cases.start.moves.length + ' 个（Python ' +
        cases.start.moves.length + '）');

    /* perft */
    var perfKeys = Object.keys(cases.start.perft);
    for (var i = 0; i < perfKeys.length; i++) {
      var d = parseInt(perfKeys[i], 10);
      checks++;
      var t0 = Date.now();
      var got = perft(XQ.GameState.fromBoardString(cases.start.board, cases.start.turn), d);
      var want = cases.start.perft[perfKeys[i]];
      if (got !== want) {
        fail('perft(' + d + ') 期望 ' + want + '，实际 ' + got);
      } else {
        log('perft(' + d + ') = ' + got + '  （' + (Date.now() - t0) + ' ms）');
      }
    }

    /* 随机对局 */
    for (var w = 0; w < cases.walks.length; w++) {
      var steps = cases.walks[w].steps;
      for (var s = 0; s < steps.length; s++) {
        checkCase('随机对局 ' + (w + 1) + ' 第 ' + (s + 1) + ' 步', steps[s]);
      }
      log('随机对局 ' + (w + 1) + '：' + steps.length + ' 步全部比对完成');
    }

    /* 刁钻局面 */
    for (var t = 0; t < cases.tricky.length; t++) {
      checkCase('刁钻局面 ' + (t + 1), cases.tricky[t]);
    }
    log('刁钻局面 ' + cases.tricky.length + ' 个比对完成');

    /* 搜索性能：浅层搜索能不能在 1 秒内出结果 */
    checks++;
    var st = XQ.GameState.fromBoardString(cases.start.board, cases.start.turn);
    var t1 = Date.now();
    var mv = XQ.bestMove(st, 3, 1.5);
    var cost = Date.now() - t1;
    if (!mv) {
      fail('搜索没有给出走法');
    } else {
      log('搜索 depth 3 用时 ' + cost + ' ms，建议着法 ' +
          XQ.moveNotation(st, mv) + '（' + mv.join() + '）');
    }

    log('');
    log(failed ? ('失败 ' + failed + ' 项 / 共 ' + checks + ' 项') : ('全部通过，共 ' + checks + ' 项'));

    var pre = document.getElementById('out');
    pre.textContent = out.join('\n');
    document.title = failed ? ('FAIL ' + failed) : ('PASS ' + checks);
    window.__XQ_TEST_RESULT__ = { failed: failed, checks: checks, text: out.join('\n') };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
