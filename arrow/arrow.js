/* -*- coding: utf-8 -*-
 * 手机版射箭
 * ============
 * 和电脑版一样：手指按住瞄准，松手射箭；重力把箭拉下来。
 * 按「慢动作」进入林克时间，箭会拖出蓝色残影，方便看落点。
 */
(function () {
  'use strict';

  var STEP = 1 / 60;          /* 每步 1/60 秒 */
  var BASE_W = 800;           /* 电脑版画面宽度，用来换算比例 */
  var BASE_H = 600;           /* 电脑版画面高度，用来换算比例 */
  var MAX_ARROWS = 40;        /* 屏幕上最多留这么多支箭 */

  var el = {};
  var canvas, ctx;
  var W = 0, H = 0, S = 1;    /* S = 相对电脑版的缩放 */
  var archer = { x: 100, y: 300, angle: 0 };
  var arrows = [];
  var slow = false;
  var aiming = false;
  var acc = 0, last = 0;
  var audioCtx = null;
  var sound = true;
  var fired = 0;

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
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.4), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) { /* 忽略 */ }
  }

  /* ---------------- 尺寸 ---------------- */
  function resize() {
    var rect = canvas.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(1, Math.round(rect.width));
    var h = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    W = w; H = h;
    /* 箭的快慢按屏幕宽度换算，手机上才不会一闪而过 */
    S = Math.min(w / BASE_W, h / BASE_H);
    if (S <= 0) S = 1;
    archer.x = Math.max(40, W * 0.16);
    archer.y = H * 0.55;
    draw();
  }

  /* ---------------- 射箭 ---------------- */
  function shoot() {
    var speed = 15 * S;
    arrows.push({
      x: archer.x + Math.cos(archer.angle) * 22 * S,
      y: archer.y + Math.sin(archer.angle) * 22 * S,
      vx: Math.cos(archer.angle) * speed,
      vy: Math.sin(archer.angle) * speed,
      g: 0.25 * S,
      trail: []
    });
    fired++;
    if (arrows.length > MAX_ARROWS) arrows.shift();
    beep(880, 0.12, 0.12);
    updateStatus();
  }

  function step() {
    for (var i = 0; i < arrows.length; i++) {
      var a = arrows[i];
      a.vy += a.g;
      a.x += a.vx;
      a.y += a.vy;
      if (slow) {
        /* 慢动作时留下残影 */
        a.trail.push({ x: a.x, y: a.y });
        if (a.trail.length > 10) a.trail.shift();
      }
      if (a.y > H + 30 || a.x > W + 30 || a.x < -30) {
        a.dead = true;
      }
    }
    for (var j = arrows.length - 1; j >= 0; j--) {
      if (arrows[j].dead) arrows.splice(j, 1);
    }
  }

  /* ---------------- 瞄准 ---------------- */
  function aimAt(clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var x = clientX - rect.left;
    var y = clientY - rect.top;
    archer.angle = Math.atan2(y - archer.y, x - archer.x);
  }

  /* ---------------- 画 ---------------- */
  function draw() {
    if (!W || !H) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fdfcf8';
    ctx.fillRect(0, 0, W, H);

    /* 地面 */
    ctx.strokeStyle = '#2e2822';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, H - 18 * S);
    ctx.lineTo(W, H - 18 * S);
    ctx.stroke();

    /* 瞄准线 */
    if (aiming) {
      ctx.save();
      ctx.strokeStyle = 'rgba(58, 98, 136, .55)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(archer.x, archer.y);
      ctx.lineTo(archer.x + Math.cos(archer.angle) * 200 * S,
                 archer.y + Math.sin(archer.angle) * 200 * S);
      ctx.stroke();
      ctx.restore();
    }

    /* 射手 */
    var size = Math.max(22, 30 * S);
    ctx.fillStyle = '#4682b4';
    ctx.fillRect(archer.x - size / 2, archer.y - size / 2, size, size);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = Math.max(2, 3 * S);
    ctx.beginPath();
    ctx.moveTo(archer.x, archer.y);
    ctx.lineTo(archer.x + Math.cos(archer.angle) * Math.max(30, 40 * S),
               archer.y + Math.sin(archer.angle) * Math.max(30, 40 * S));
    ctx.stroke();

    /* 箭 */
    for (var i = 0; i < arrows.length; i++) drawArrow(arrows[i]);

    /* 林克时间晕影 */
    if (slow) {
      var g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.15,
                                       W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(120, 190, 255, 0)');
      g.addColorStop(1, 'rgba(70, 150, 235, .42)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawArrow(a) {
    var angle = Math.atan2(a.vy, a.vx);

    /* 残影 */
    for (var i = 0; i < a.trail.length; i++) {
      var t = a.trail[i];
      var alpha = 180 * (i + 1) / Math.max(a.trail.length, 1);
      ctx.save();
      ctx.globalAlpha = alpha / 255;
      ctx.strokeStyle = '#64b4ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.x + Math.cos(angle) * 34 * S, t.y + Math.sin(angle) * 34 * S);
      ctx.stroke();
      ctx.restore();
    }

    var length = Math.max(15, 20 * S);
    var tailX = a.x - length * Math.cos(angle);
    var tailY = a.y - length * Math.sin(angle);

    ctx.strokeStyle = '#8b4513';
    ctx.lineWidth = Math.max(2, 3 * S);
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(a.x, a.y);
    ctx.stroke();

    var headLen = Math.max(7, 9 * S);
    ctx.fillStyle = '#c83232';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(a.x - headLen * Math.cos(angle - 0.5), a.y - headLen * Math.sin(angle - 0.5));
    ctx.lineTo(a.x - headLen * Math.cos(angle + 0.5), a.y - headLen * Math.sin(angle + 0.5));
    ctx.closePath();
    ctx.fill();
  }

  /* ---------------- 状态 ---------------- */
  function updateStatus() {
    var text = '已射 ' + fired + ' 支箭';
    if (slow) text += ' · 慢动作中';
    el.status.textContent = text;
  }

  /* ---------------- 主循环 ---------------- */
  function loop(now) {
    if (!last) last = now;
    var dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    /* 慢动作时物理走得慢，和电脑版一个意思（那边是 20 帧，这里是三分之一速） */
    if (slow) dt = dt / 3;
    acc += dt;
    while (acc >= STEP) {
      acc -= STEP;
      step();
    }
    draw();
    requestAnimationFrame(loop);
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      canvas.setPointerCapture(ev.pointerId);
      aiming = true;
      aimAt(ev.clientX, ev.clientY);
      draw();
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!aiming) return;
      ev.preventDefault();
      aimAt(ev.clientX, ev.clientY);
      draw();
    });
    function release(ev) {
      if (!aiming) return;
      aiming = false;
      aimAt(ev.clientX, ev.clientY);
      shoot();
      draw();
    }
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', function () { aiming = false; draw(); });

    el.btnShoot.addEventListener('click', function () { shoot(); draw(); });
    el.btnSlow.addEventListener('click', function () {
      slow = !slow;
      el.btnSlow.classList.toggle('on', slow);
      el.btnSlow.textContent = slow ? '慢动作·开' : '慢动作';
      if (slow) {
        showToast('慢动作开，看清楚箭的落点');
        beep(520, 0.1, 0.1);
      }
      updateStatus();
      draw();
    });
    el.btnClear.addEventListener('click', function () {
      arrows = [];
      fired = 0;
      updateStatus();
      draw();
      showToast('清空了');
    });
    el.btnSound.addEventListener('click', function () {
      sound = !sound;
      el.btnSound.textContent = sound ? '🔔' : '🔕';
      if (sound) beep(700, 0.08, 0.14);
    });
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
    el.status = $('status');
    el.btnShoot = $('btnShoot');
    el.btnSlow = $('btnSlow');
    el.btnClear = $('btnClear');
    el.btnSound = $('btnSound');
    canvas = $('cv');
    ctx = canvas.getContext('2d');

    bind();
    resize();
    updateStatus();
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
