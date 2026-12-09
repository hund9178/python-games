/* -*- coding: utf-8 -*-
 * 手机版贪吃蛇
 * ==============
 * 和电脑版一样：撞墙会穿到另一边，速度放慢到 7 帧每秒，好反应。
 * 手机上用手指滑动来转向。
 */
(function () {
  'use strict';

  var COLS = 16, ROWS = 16;
  var STEP_MS = 1000 / 7;      /* 电脑版是 7 帧每秒 */
  var SWIPE_MIN = 18;          /* 滑多远才算转向 */

  var el = {};
  var canvas, ctx;
  var cell = 20;
  var snake = [];              /* 蛇头在前面 */
  var dir = { x: 0, y: -1 };
  var pendingDir = { x: 0, y: -1 };
  var food = { x: 0, y: 0 };
  var score = 0;
  var best = 0;
  var gameOver = false;
  var paused = false;
  var started = false;
  var acc = 0, last = 0;
  var touch = null;
  var audioCtx = null;
  var sound = true;

  function $(id) { return document.getElementById(id); }

  function showToast(text) {
    var t = el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { t.classList.remove('show'); }, 1600);
  }

  function beep(freq, dur, vol) {
    if (!sound) return;
    try {
      if (!audioCtx) {
        var C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        audioCtx = new C();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      var t = audioCtx.currentTime;
      o.type = 'square';
      o.frequency.value = freq;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) { /* 忽略 */ }
  }

  /* ---------------- 局面 ---------------- */
  function reset() {
    snake = [{ x: (COLS / 2) | 0, y: (ROWS / 2) | 0 }];
    dir = { x: 0, y: -1 };
    pendingDir = { x: 0, y: -1 };
    score = 0;
    gameOver = false;
    paused = false;
    started = false;
    acc = 0;
    placeFood();
    updateStatus();
    draw();
  }

  function placeFood() {
    var free = [];
    for (var y = 0; y < ROWS; y++) {
      for (var x = 0; x < COLS; x++) {
        if (!hitSnake(x, y)) free.push({ x: x, y: y });
      }
    }
    if (!free.length) return;
    food = free[(Math.random() * free.length) | 0];
  }

  function hitSnake(x, y) {
    for (var i = 0; i < snake.length; i++) {
      if (snake[i].x === x && snake[i].y === y) return true;
    }
    return false;
  }

  function step() {
    dir = pendingDir;
    var head = snake[0];
    var nx = head.x + dir.x;
    var ny = head.y + dir.y;

    /* 穿墙：走到边上从另一边出来 */
    if (nx >= COLS) nx = 0;
    else if (nx < 0) nx = COLS - 1;
    if (ny >= ROWS) ny = 0;
    else if (ny < 0) ny = ROWS - 1;

    /* 撞到自己就结束（撞到尾巴那一格不算） */
    for (var i = 0; i < snake.length - 1; i++) {
      if (snake[i].x === nx && snake[i].y === ny) {
        gameOver();
        return;
      }
    }

    snake.unshift({ x: nx, y: ny });
    if (nx === food.x && ny === food.y) {
      score++;
      beep(760, 0.09, 0.16);
      placeFood();
    } else {
      snake.pop();
    }
    updateStatus();
  }

  function gameOver() {
    gameOver = true;
    if (score > best) {
      best = score;
      try { window.localStorage.setItem('snake-web-best', String(best)); } catch (e) {}
    }
    el.overTitle.textContent = '游戏结束';
    el.overText.textContent = '这局吃了 ' + score + ' 个果子，最高分 ' + best + '。';
    el.overOverlay.hidden = false;
    beep(180, 0.3, 0.18);
    updateStatus();
  }

  function updateStatus() {
    var text = '分数 ' + score;
    if (gameOver) text = '游戏结束 · 分数 ' + score;
    else if (paused) text = '已暂停 · 分数 ' + score;
    else if (!started) text = '滑动屏幕开始 · 分数 ' + score;
    el.status.innerHTML = '<span>' + text + '</span><span class="dim">最高 ' + best + '</span>';
  }

  /* ---------------- 绘制 ---------------- */
  function resize() {
    var stage = el.stage;
    var w = stage.clientWidth, h = stage.clientHeight;
    cell = Math.floor(Math.min((w - 16) / COLS, (h - 16) / ROWS));
    if (cell < 8) cell = 8;
    var cw = cell * COLS, ch = cell * ROWS;
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function draw() {
    var cw = cell * COLS, ch = cell * ROWS;
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#0d0d0d';
    ctx.fillRect(0, 0, cw, ch);

    /* 淡淡的格子 */
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var gx = 1; gx < COLS; gx++) {
      ctx.moveTo(gx * cell + 0.5, 0); ctx.lineTo(gx * cell + 0.5, ch);
    }
    for (var gy = 1; gy < ROWS; gy++) {
      ctx.moveTo(0, gy * cell + 0.5); ctx.lineTo(cw, gy * cell + 0.5);
    }
    ctx.stroke();

    /* 果子 */
    ctx.beginPath();
    ctx.arc((food.x + 0.5) * cell, (food.y + 0.5) * cell, cell * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = '#e03a30';
    ctx.fill();

    /* 蛇 */
    for (var i = snake.length - 1; i >= 0; i--) {
      var s = snake[i];
      var pad = i === 0 ? 1 : 2;
      ctx.fillStyle = i === 0 ? '#5ce08a' : '#1f9d52';
      ctx.fillRect(s.x * cell + pad, s.y * cell + pad, cell - pad * 2, cell - pad * 2);
    }
    /* 蛇的眼睛 */
    var h = snake[0];
    ctx.fillStyle = '#0d0d0d';
    ctx.beginPath();
    ctx.arc((h.x + 0.5) * cell + dir.x * cell * 0.16 - dir.y * cell * 0.13,
            (h.y + 0.5) * cell + dir.y * cell * 0.16 + dir.x * cell * 0.13, cell * 0.09, 0, Math.PI * 2);
    ctx.arc((h.x + 0.5) * cell + dir.x * cell * 0.16 + dir.y * cell * 0.13,
            (h.y + 0.5) * cell + dir.y * cell * 0.16 - dir.x * cell * 0.13, cell * 0.09, 0, Math.PI * 2);
    ctx.fill();

    if (!started && !gameOver) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = 'bold 16px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('滑动屏幕开始', cw / 2, ch / 2);
    }
  }

  /* ---------------- 操作 ---------------- */
  function setDir(nx, ny) {
    if (nx === -dir.x && ny === -dir.y) return;   /* 不能直接掉头 */
    pendingDir = { x: nx, y: ny };
    if (!started) {
      started = true;
      updateStatus();
    }
  }

  function bind() {
    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      if (gameOver) return;
      touch = { x: ev.clientX, y: ev.clientY, moved: false };
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (!touch) return;
      var dx = ev.clientX - touch.x, dy = ev.clientY - touch.y;
      if (Math.abs(dx) < SWIPE_MIN && Math.abs(dy) < SWIPE_MIN) return;
      if (Math.abs(dx) > Math.abs(dy)) setDir(dx > 0 ? 1 : -1, 0);
      else setDir(0, dy > 0 ? 1 : -1);
      touch = null;
    });

    canvas.addEventListener('pointerup', function (ev) {
      if (!touch) return;
      var dx = ev.clientX - touch.x, dy = ev.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) < SWIPE_MIN && Math.abs(dy) < SWIPE_MIN) {
        /* 轻轻点一下：没开始就开始，已经暂停就继续 */
        if (!started) { started = true; updateStatus(); }
        else if (!gameOver) { paused = !paused; updateStatus(); }
      }
    });

    canvas.addEventListener('pointercancel', function () { touch = null; });

    el.btnStart.addEventListener('click', function () {
      if (gameOver) { reset(); started = true; updateStatus(); return; }
      started = true;
      paused = false;
      updateStatus();
    });
    el.btnPause.addEventListener('click', function () {
      if (gameOver) return;
      paused = !paused;
      updateStatus();
    });
    el.btnReset.addEventListener('click', function () {
      reset();
      started = true;
      updateStatus();
    });
    el.btnAgain.addEventListener('click', function () {
      el.overOverlay.hidden = true;
      reset();
      started = true;
      updateStatus();
    });
    el.btnSound.addEventListener('click', function () {
      sound = !sound;
      el.btnSound.textContent = sound ? '🔔' : '🔕';
      if (sound) beep(700, 0.08, 0.14);
    });
  }

  /* ---------------- 主循环 ---------------- */
  function loop(now) {
    if (!last) last = now;
    var dt = now - last;
    last = now;
    if (started && !paused && !gameOver) {
      acc += dt;
      while (acc >= STEP_MS) {
        acc -= STEP_MS;
        step();
      }
    }
    draw();
    requestAnimationFrame(loop);
  }

  function boot() {
    window.addEventListener('error', function (ev) {
      var line = $('errLine');
      if (!line) {
        line = document.createElement('div');
        line.className = 'err-line';
        line.id = 'errLine';
        document.querySelector('.app').insertBefore(line, document.querySelector('.status'));
      }
      line.hidden = false;
      line.textContent = '出错：' + (ev && ev.message ? ev.message : '未知错误');
    });

    el.toast = $('toast');
    el.stage = $('stage');
    el.status = $('status');
    el.overOverlay = $('overOverlay');
    el.overTitle = $('overTitle');
    el.overText = $('overText');
    el.btnStart = $('btnStart');
    el.btnPause = $('btnPause');
    el.btnReset = $('btnReset');
    el.btnAgain = $('btnAgain');
    el.btnSound = $('btnSound');
    canvas = $('cv');
    ctx = canvas.getContext('2d');

    bind();

    try { best = parseInt(window.localStorage.getItem('snake-web-best') || '0', 10) || 0; } catch (e) { best = 0; }

    reset();
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 200); });
    requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
