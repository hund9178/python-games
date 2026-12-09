/* -*- coding: utf-8 -*-
 * AI 搜索线程
 * ============
 * 搜索放在单独的线程里，界面不会卡住。
 * 规则引擎和主页面用的是同一个文件 web/shared/xiangqi-rules.js。
 */
'use strict';

importScripts('../shared/xiangqi-rules.js');

self.onmessage = function (ev) {
  var msg = ev.data || {};
  if (msg.type !== 'best') return;

  var state = XQ.GameState.fromBoardString(msg.board, msg.turn);
  var move = null;
  var notation = '';
  try {
    move = XQ.bestMove(state, msg.depth || 3, msg.timeLimit || 1.0, true, msg.forbid || null);
    if (move) notation = XQ.moveNotation(state, move);
  } catch (e) {
    move = null;
  }
  self.postMessage({
    id: msg.id,
    kind: msg.kind || 'best',
    move: move,
    notation: notation
  });
};
