/* -*- coding: utf-8 -*-
 * 手机版猜数字
 * ==============
 * 和电脑版一样：随机 1 到 100，最多猜 10 次。
 * 猜大了提示「太大了」，猜小了提示「太小了」，猜中按次数给评语。
 * 最少次数记在手机里，下次打开还在。
 */
(function () {
  'use strict';

  var MAX_GUESS = 10;         /* 最多猜十次 */
  var BEST_KEY = 'guess-web-best';

  var el = {};
  var number = 0;
  var count = 0;
  var input = '';
  var history = [];
  var over = false;
  var best = 0;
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
    number = 1 + Math.floor(Math.random() * 100);
    count = 0;
    input = '';
    history = [];
    over = false;
    el.overOverlay.hidden = true;
    render();
  }

  /* ---------------- 输入 ---------------- */
  function pushDigit(d) {
    if (over) return;
    if (input.length >= 3) return;
    if (input === '' && d === '0') return;     /* 开头不写 0 */
    var next = input + d;
    if (parseInt(next, 10) > 100) return;       /* 超过 100 就不收 */
    input = next;
    beep(620, 0.04, 0.08);
    render();
  }

  function popDigit() {
    if (over) return;
    input = input.slice(0, -1);
    render();
  }

  function submit() {
    if (over) return;
    if (input === '') {
      showToast('先输入一个数字');
      return;
    }
    var guess = parseInt(input, 10);
    if (guess < 1 || guess > 100) {
      showToast('只能猜 1 到 100');
      return;
    }
    count++;
    input = '';
    if (guess === number) {
      history.push({ no: count, value: guess, tag: 'hit', text: '猜中了' });
      beep(1040, 0.16, 0.16);
      win();
    } else if (guess > number) {
      history.push({ no: count, value: guess, tag: 'hi', text: '太大了' });
      beep(300, 0.12, 0.12);
      if (count >= MAX_GUESS) lose();
    } else {
      history.push({ no: count, value: guess, tag: 'lo', text: '太小了' });
      beep(480, 0.12, 0.12);
      if (count >= MAX_GUESS) lose();
    }
    render();
  }

  function win() {
    over = true;
    var comment;
    if (count <= 3) comment = '🏆 太强了，你是天才！';
    else if (count <= 6) comment = '👍 不错不错，很厉害！';
    else comment = '😄 还好最后猜到了！';

    if (!best || count < best) {
      best = count;
      try { window.localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* 忽略 */ }
    }

    el.overTitle.textContent = '🎉 猜对了！';
    el.overText.innerHTML = '答案就是 <b>' + number + '</b>，你用了 ' + count + ' 次。<br>' +
                            comment + '<br>最好成绩：' + best + ' 次';
    el.overOverlay.hidden = false;
  }

  function lose() {
    over = true;
    beep(200, 0.3, 0.14);
    el.overTitle.textContent = '😢 机会用完了';
    el.overText.innerHTML = '正确答案是 <b>' + number + '</b>。<br>下次再来一次吧！' +
                            '<br>最好成绩：' + (best || '—') + ' 次';
    el.overOverlay.hidden = false;
  }

  /* ---------------- 显示 ---------------- */
  function render() {
    if (input) {
      el.guessNum.textContent = input;
      el.guessNum.classList.remove('placeholder');
    } else {
      el.guessNum.textContent = over ? '' : '输入你的猜测';
      el.guessNum.classList.add('placeholder');
    }

    if (!over) {
      var left = MAX_GUESS - count;
      el.status.textContent = left > 0
        ? '还剩 ' + left + ' 次机会'
        : '最后一次机会';
    }

    var empty = $('emptyHint');
    if (empty) empty.hidden = history.length > 0;
    var box = el.history;
    for (var i = 0; i < box.children.length; i++) {
      if (box.children[i].id !== 'emptyHint') box.removeChild(box.children[i]);
    }
    for (var j = 0; j < history.length; j++) {
      var h = history[j];
      var row = document.createElement('div');
      row.className = 'h-row';

      var no = document.createElement('span');
      no.className = 'h-no';
      no.textContent = '第' + h.no + '次';

      var val = document.createElement('span');
      val.className = 'h-val';
      val.textContent = h.value;

      var tag = document.createElement('span');
      tag.className = 'h-tag ' + h.tag;
      tag.textContent = h.text;

      row.appendChild(no);
      row.appendChild(val);
      row.appendChild(tag);
      box.appendChild(row);
    }
    box.scrollTop = box.scrollHeight;
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    var pad = $('keypad');
    pad.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('.key') : null;
      if (!btn) return;
      var k = btn.getAttribute('data-k');
      if (k === 'go') submit();
      else if (k === 'del') popDigit();
      else pushDigit(k);
    });

    el.btnNew.addEventListener('click', function () {
      reset();
      showToast('新的一局，范围 1 到 100');
    });
    el.btnClear.addEventListener('click', function () {
      input = '';
      render();
    });
    el.btnAgain.addEventListener('click', function () {
      reset();
    });
    el.btnSound.addEventListener('click', function () {
      sound = !sound;
      el.btnSound.textContent = sound ? '🔔' : '🔕';
      if (sound) beep(700, 0.08, 0.14);
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key >= '0' && ev.key <= '9') pushDigit(ev.key);
      else if (ev.key === 'Enter') submit();
      else if (ev.key === 'Backspace') popDigit();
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
    el.guessNum = $('guessNum');
    el.history = $('history');
    el.overOverlay = $('overOverlay');
    el.overTitle = $('overTitle');
    el.overText = $('overText');
    el.btnNew = $('btnNew');
    el.btnClear = $('btnClear');
    el.btnAgain = $('btnAgain');
    el.btnSound = $('btnSound');

    try { best = parseInt(window.localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { best = 0; }

    bind();
    reset();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
