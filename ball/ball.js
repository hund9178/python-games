/* -*- coding: utf-8 -*-
 * 手机版弹球
 * ============
 * 物理和电脑版一致：重力、落地反弹、滚动摩擦、撞墙反弹。
 * 手机上的操作：
 *   按住画布  球朝手指方向蓄力（变黄），松手弹出去
 *   定住球    把正在滚的球定住（锁住方向、存住力），再按一次弹出去
 *   推一把    朝当前手指方向（或屏幕中间）加速
 *
 * 画面按手机竖屏来：画布铺满屏幕，球和地面按屏幕宽度换算大小。
 */
(function () {
  'use strict';

  /* 电脑版的数值（像素 / 秒）。这里按屏幕宽度换算，手机上比例一样。 */
  var REF_W = 800;             /* 电脑版窗口宽度，换算的基准 */
  var GRAVITY = 1600.0;        /* 重力加速度 */
  var INITIAL_SPEED = 800.0;   /* 初始滚动速度 */
  var MAX_SPEED = 1100.0;      /* 加速的速度上限 */
  var BOOST_ADD = 220.0;       /* 每次加速加多少 */
  var FLING_FACTOR = 1.5;      /* 松手时力度的倍数 */
  var SPEED_SCALE_MAX = 1600.0;/* 速度刻度条满格对应的速度 */
  var RANDOM_SPEED = [320.0, 780.0];
  var ROLL_FRICTION = 0.5;     /* 地面滚动摩擦 */
  var BOUNCE = 0.7;            /* 落地反弹 */
  var WALL_BOUNCE = 0.82;      /* 撞墙反弹 */
  var STOP_SPEED = 25.0;       /* 慢到这样就停下 */
  var HOLD_MAX_TIME = 3.0;     /* 定住最多几秒 */
  var HOLD_FLASH_MIN_HZ = 2.0;
  var HOLD_FLASH_MAX_HZ = 14.0;
  var ARROW_MIN_LEN = 38.0;    /* 速度箭头最短 */
  var ARROW_MAX_LEN = 105.0;   /* 最长 */
  var CHARGE_RATE = 550.0;     /* 按住时每秒蓄多少力 */

  var SPEED_STOPS = [[0.0, [150, 240, 160]], [0.5, [255, 170, 50]], [1.0, [150, 15, 15]]];
  var HOLD_STOPS = [[0.0, [255, 245, 190]], [0.5, [255, 190, 60]], [1.0, [170, 30, 30]]];

  var HOLD_COLOR = [255, 214, 64];
  var WHITE = [255, 255, 255];
  var BLACK = [0, 0, 0];
  var LIGHT_GRAY = [120, 120, 120];

  var el = {};
  var canvas, ctx;
  var W = 0, H = 0;            /* 画面尺寸（和屏幕一样大） */
  var unit = 1;                /* 1 = 电脑版的大小比例 */
  var ball;
  var audioCtx = null;
  var sound = true;
  var charging = false;        /* 正在用手指蓄力 */
  var pressing = false;        /* 手指按在画布上 */
  var aim = { x: 0, y: 0 };

  function $(id) { return document.getElementById(id); }

  function showToast(text) {
    var t = el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { t.classList.remove('show'); }, 1500);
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

  function rampColor(stops, t) {
    t = Math.max(0, Math.min(1, t));
    for (var i = 0; i < stops.length - 1; i++) {
      var t0 = stops[i][0], c0 = stops[i][1];
      var t1 = stops[i + 1][0], c1 = stops[i + 1][1];
      if (t <= t1) {
        var k = (t1 > t0) ? (t - t0) / (t1 - t0) : 0;
        return [Math.round(c0[0] + (c1[0] - c0[0]) * k),
                Math.round(c0[1] + (c1[1] - c0[1]) * k),
                Math.round(c0[2] + (c1[2] - c0[2]) * k)];
      }
    }
    return stops[stops.length - 1][1];
  }
  function speedColor(t) { return rampColor(SPEED_STOPS, t); }
  function holdColor(t) { return rampColor(HOLD_STOPS, t); }
  function css(c) { return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')'; }

  /* ---------------- 球 ---------------- */
  function ballRadius() {
    /* 手机上球占屏宽的 13% 左右，看着大一点、好用手指瞄 */
    return Math.max(14, W * 0.062);
  }

  function groundY() {
    return H - H * 0.167;     /* 地面离底部 16.7%，和电脑版比例一样 */
  }

  function newBall() {
    return {
      radius: ballRadius(),
      x: W * 0.13,
      y: groundY() - ballRadius(),
      vx: INITIAL_SPEED * unit,
      vy: 0.0,
      angle: 0.0,
      held: false,
      hold_speed: 0.0,
      hold_dir: { x: 1, y: 0 },
      hold_time: 0.0,
      flash_phase: 0.0,
      fling_flash: 0.0,
      clock_time: 0.0
    };
  }

  function speed() { return ball.held ? 0.0 : Math.hypot(ball.vx, ball.vy); }
  function storedSpeed() { return ball.held ? ball.hold_speed : speed(); }
  /* 显示用的速度：换算回电脑版单位，方便和刻度条对照 */
  function shownSpeed() { return storedSpeed() / unit; }
  function speedScaleMax() { return SPEED_SCALE_MAX * unit; }

  function directionTo(target) {
    var dx = target.x - ball.x, dy = target.y - ball.y;
    var dist = Math.hypot(dx, dy);
    if (dist > 1e-6) return { x: dx / dist, y: dy / dist };
    var s = speed();
    if (s > STOP_SPEED * unit) return { x: ball.vx / s, y: ball.vy / s };
    var ang = Math.random() * Math.PI * 2;
    return { x: Math.cos(ang), y: Math.sin(ang) };
  }

  /* 朝某个方向推一把 */
  function boost(target) {
    if (ball.held) {
      ball.hold_speed = Math.min(ball.hold_speed + BOOST_ADD * unit, speedScaleMax());
      return;
    }
    var s = speed();
    var u = directionTo(target);
    var ns;
    if (s > STOP_SPEED * unit) {
      ns = Math.min(s + BOOST_ADD * unit, Math.max(MAX_SPEED * unit, s));
    } else {
      ns = (RANDOM_SPEED[0] + Math.random() * (RANDOM_SPEED[1] - RANDOM_SPEED[0])) * unit;
    }
    ball.vx = u.x * ns;
    ball.vy = u.y * ns;
  }

  /* 定住球：锁住方向、存住当前的力 */
  function holdBall() {
    if (ball.held) { fling(); return; }
    var s = speed();
    if (s > STOP_SPEED * unit) {
      ball.hold_speed = Math.min(s, speedScaleMax());
      ball.hold_dir = { x: ball.vx / s, y: ball.vy / s };
    } else {
      ball.hold_speed = 0.0;
      ball.hold_dir = { x: 1, y: 0 };
    }
    ball.held = true;
    ball.hold_time = 0.0;
    ball.flash_phase = 0.0;
    ball.vx = 0;
    ball.vy = 0;
  }

  /* 释放全部蓄力，球飞快弹出去 */
  function fling() {
    var s = ball.hold_speed;
    var u = ball.hold_dir;
    if (s > STOP_SPEED * unit) {
      s = Math.min(s * FLING_FACTOR, speedScaleMax());
    } else {
      var ang = Math.random() * Math.PI * 2;
      u = { x: Math.cos(ang), y: Math.sin(ang) };
      s = (RANDOM_SPEED[0] + Math.random() * (RANDOM_SPEED[1] - RANDOM_SPEED[0])) * unit;
    }
    ball.vx = u.x * s;
    ball.vy = u.y * s;
    ball.held = false;
    ball.hold_time = 0.0;
    ball.flash_phase = 0.0;
    ball.fling_flash = 1.0;
    beep(320, 0.12, 0.2);
  }

  function flashHz() {
    var t = Math.min(1, ball.hold_time / HOLD_MAX_TIME);
    return HOLD_FLASH_MIN_HZ + (HOLD_FLASH_MAX_HZ - HOLD_FLASH_MIN_HZ) * t;
  }
  function flashFactor() {
    if (!ball.held) return 1.0;
    return ball.flash_phase < 0.5 ? 1.0 : 0.2;
  }

  function update(dt) {
    ball.clock_time += dt;
    if (ball.fling_flash > 0) ball.fling_flash = Math.max(0, ball.fling_flash - dt * 2.5);

    if (ball.held) {
      ball.hold_time += dt;
      ball.flash_phase = (ball.flash_phase + flashHz() * dt) % 1.0;
      if (charging) {
        /* 手指蓄力：力越来越大，方向跟着手指 */
        ball.hold_speed = Math.min(ball.hold_speed + CHARGE_RATE * unit * dt, speedScaleMax());
        var u = directionTo(aim);
        ball.hold_dir = u;
      }
      if (!charging && ball.hold_time >= HOLD_MAX_TIME) {
        fling();
      }
      return;
    }

    ball.vy += GRAVITY * unit * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    var gy = groundY();
    var on_ground = false;
    if (ball.y + ball.radius >= gy) {
      ball.y = gy - ball.radius;
      on_ground = true;
      if (ball.vy > 0) {
        ball.vy = -ball.vy * BOUNCE;
        if (Math.abs(ball.vy) < 60.0 * unit) ball.vy = 0;
      }
      ball.vx *= Math.pow(ROLL_FRICTION, dt);
    }

    if (ball.x + ball.radius >= W) {
      ball.x = W - ball.radius;
      ball.vx = -Math.abs(ball.vx) * WALL_BOUNCE;
    } else if (ball.x - ball.radius <= 0) {
      ball.x = ball.radius;
      ball.vx = Math.abs(ball.vx) * WALL_BOUNCE;
    }

    if (on_ground && speed() < STOP_SPEED * unit) {
      ball.vx = 0;
      ball.vy = 0;
    }
    ball.angle += (ball.vx / ball.radius) * dt;
  }

  function arrowState() {
    if (ball.held) {
      if (ball.hold_speed <= STOP_SPEED * unit) return null;
      var t = Math.min(1, ball.hold_speed / speedScaleMax());
      return { ang: Math.atan2(ball.hold_dir.y, ball.hold_dir.x), t: t, color: holdColor(t) };
    }
    var s = speed();
    if (s <= STOP_SPEED * unit) return null;
    var tt = Math.min(1, s / speedScaleMax());
    return { ang: Math.atan2(ball.vy, ball.vx), t: tt, color: speedColor(tt) };
  }

  /* ---------------- 绘制 ---------------- */
  function resize() {
    var stage = el.stage;
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;

    var oldW = W, oldH = H;
    W = w; H = h;
    unit = W / REF_W;

    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    /* 尺寸变了，球的置按比例挪一下 */
    if (oldW && oldH && ball) {
      ball.x = ball.x / oldW * W;
      ball.y = ball.y / oldH * H;
    }
    if (ball) {
      ball.radius = ballRadius();
      if (ball.y + ball.radius > groundY()) ball.y = groundY() - ball.radius;
    }
    if (ball) draw();
  }

  function draw() {
    if (!W || !H) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#f4f4f4';
    ctx.fillRect(0, 0, W, H);

    /* 地面 */
    ctx.strokeStyle = css(BLACK);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, groundY());
    ctx.lineTo(W, groundY());
    ctx.stroke();

    drawBall();
  }

  /* 速度颜色条在页面上（HTML），这里只把竖杠挪到对应位置 */
  function updateLegend() {
    if (!el.legendMark) return;
    var t = Math.max(0, Math.min(1, storedSpeed() / speedScaleMax()));
    el.legendMark.style.left = (t * 100) + '%';
  }

  function drawBall() {
    var x = ball.x, y = ball.y, R = ball.radius;
    if (ball.held) {
      var f = flashFactor();
      var body = HOLD_COLOR.map(function (v) { return Math.round(v * f); });
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fillStyle = css(body);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.strokeStyle = css(WHITE);
      ctx.lineWidth = 2;
      ctx.stroke();
      var pulse = 4 + 3 * Math.sin(ball.clock_time * 6.0);
      ctx.beginPath();
      ctx.arc(x, y, R + pulse, 0, Math.PI * 2);
      ctx.strokeStyle = css(body);
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.fillStyle = css(WHITE);
      ctx.fill();
      ctx.strokeStyle = css(LIGHT_GRAY);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      /* 直径线，看得出球在转 */
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + R * Math.cos(ball.angle), y + R * Math.sin(ball.angle));
      ctx.strokeStyle = css(LIGHT_GRAY);
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    /* 速度 / 蓄力箭头 */
    var st = arrowState();
    if (st) {
      var length = (ARROW_MIN_LEN + (ARROW_MAX_LEN - ARROW_MIN_LEN) * st.t) * unit;
      var ux = Math.cos(st.ang), uy = Math.sin(st.ang);
      var px = -uy, py = ux;
      var shaftW = (3 + 3 * st.t) * unit;
      var headW = (9 + 6 * st.t) * unit;
      var headLen = (14 + 8 * st.t) * unit;
      var base = length - headLen;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + ux * base + px * shaftW, y + uy * base + py * shaftW);
      ctx.lineTo(x + ux * base + px * headW, y + uy * base + py * headW);
      ctx.lineTo(x + ux * length, y + uy * length);
      ctx.lineTo(x + ux * base - px * headW, y + uy * base - py * headW);
      ctx.lineTo(x + ux * base - px * shaftW, y + uy * base - py * shaftW);
      ctx.closePath();
      ctx.fillStyle = css(st.color);
      ctx.fill();
    }

    /* 弹出去的一瞬间的黄圈 */
    if (ball.fling_flash > 0) {
      ctx.beginPath();
      ctx.arc(x, y, ball.radius + (1 - ball.fling_flash) * 70 * unit, 0, Math.PI * 2);
      ctx.strokeStyle = css(HOLD_COLOR);
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }

  function updateStatus() {
    var s = Math.round(shownSpeed());
    var text;
    if (ball.held) {
      var left = Math.max(0, HOLD_MAX_TIME - ball.hold_time);
      text = '蓄力 ' + s + '（' + left.toFixed(1) + ' 秒后自动放开）';
    } else {
      text = '速度 ' + s;
    }
    el.status.innerHTML = '<span>' + text + '</span><span class="dim">按住画布蓄力，松手弹出去</span>';
    updateLegend();
  }

  /* ---------------- 操作 ---------------- */
  function toWorld(ev) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top
    };
  }

  function bind() {
    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      pressing = true;
      aim = toWorld(ev);
      if (!ball.held) {
        ball.held = true;
        charging = true;
        ball.hold_speed = 0;
        ball.hold_time = 0;
        ball.flash_phase = 0;
        ball.vx = 0;
        ball.vy = 0;
      }
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (!pressing) return;
      ev.preventDefault();
      aim = toWorld(ev);
    });

    function endPress(ev) {
      if (!pressing) return;
      pressing = false;
      if (charging) {
        charging = false;
        fling();
      }
    }
    canvas.addEventListener('pointerup', endPress);
    canvas.addEventListener('pointercancel', function () { pressing = false; charging = false; });

    el.btnHold.addEventListener('click', function () {
      if (charging) return;
      if (ball.held) {
        fling();
        el.btnHold.textContent = '定住球';
      } else {
        holdBall();
        el.btnHold.textContent = '放开';
        showToast('球定住了，再按一次弹出去');
      }
      updateStatus();
    });

    el.btnPush.addEventListener('click', function () {
      if (ball.held) {
        ball.hold_speed = Math.min(ball.hold_speed + BOOST_ADD * unit, speedScaleMax());
      } else {
        boost({ x: W / 2, y: H / 3 });
      }
      beep(520, 0.07, 0.14);
      updateStatus();
    });

    el.btnReset.addEventListener('click', function () {
      ball = newBall();
      charging = false;
      pressing = false;
      el.btnHold.textContent = '定住球';
      updateStatus();
    });

    el.btnSound.addEventListener('click', function () {
      sound = !sound;
      el.btnSound.textContent = sound ? '🔔' : '🔕';
      if (sound) beep(700, 0.08, 0.14);
    });
  }

  /* ---------------- 主循环 ---------------- */
  var last = 0;
  function loop(now) {
    if (!last) last = now;
    var dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    update(dt);
    draw();
    updateStatus();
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
    el.legendMark = $('legendMark');
    el.btnHold = $('btnHold');
    el.btnPush = $('btnPush');
    el.btnReset = $('btnReset');
    el.btnSound = $('btnSound');
    canvas = $('cv');
    ctx = canvas.getContext('2d');

    bind();

    resize();
    ball = newBall();
    draw();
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
