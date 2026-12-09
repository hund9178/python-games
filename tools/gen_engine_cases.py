# -*- coding: utf-8 -*-
"""
生成 JavaScript 引擎的一致性测试数据
======================================
用 Python 版规则引擎算出一批棋局，输出成 web/tests/cases.js，
再由浏览器里的 engine-test.js 跑 JavaScript 引擎逐条比对。

    python tools/gen_engine_cases.py

输出：
    web/tests/cases.js
"""
from __future__ import annotations

import json
import os
import random
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from xiangqi_rules import (GameState, legal_moves, move_notation,  # noqa: E402
                           RED, BLACK, Piece)

OUT = os.path.join(ROOT, 'web', 'tests', 'cases.js')


def board_text(state):
    """棋盘转成字符串：红方大写、黑方小写，空位用 ."""
    rows = []
    for r in range(10):
        row = ''
        for c in range(9):
            p = state.board[r][c]
            if p is None:
                row += '.'
            else:
                row += p.kind if p.color == RED else p.kind.lower()
        rows.append(row)
    return '/'.join(rows)


def moves_payload(state):
    """当前局面的全部合法走法 + 每个走法的中文记谱。"""
    out = []
    for mv in legal_moves(state, state.turn):
        out.append({
            'move': list(mv),
            'notation': move_notation(state, mv),
        })
    out.sort(key=lambda x: (x['move'], x['notation']))
    return out


def perft(state, depth):
    if depth == 0:
        return 1
    total = 0
    for mv in legal_moves(state, state.turn):
        state.do_move(mv)
        total += perft(state, depth - 1)
        state.undo_move()
    return total


def random_walk(seed, plies):
    """随机走若干步，每一步都记下局面、合法走法和记谱。"""
    rnd = random.Random(seed)
    state = GameState()
    steps = []
    for _ in range(plies):
        moves = legal_moves(state, state.turn)
        if not moves:
            break
        steps.append({
            'board': board_text(state),
            'turn': state.turn,
            'moves': moves_payload(state),
        })
        state.do_move(rnd.choice(moves))
    return steps


def main():
    cases = {}

    # 1. 开局：合法走法数量 + 逐步 perft
    start = GameState()
    cases['start'] = {
        'board': board_text(start),
        'turn': start.turn,
        'moves': moves_payload(start),
        'perft': {str(d): perft(GameState(), d) for d in (1, 2, 3)},
    }

    # 2. 三个随机对局：每一步的局面、合法走法、记谱
    cases['walks'] = [
        {'seed': 11, 'steps': random_walk(11, 30)},
        {'seed': 22, 'steps': random_walk(22, 30)},
        {'seed': 33, 'steps': random_walk(33, 30)},
    ]

    # 3. 特意挑的刁钻局面（炮架、飞将、塞象眼、蹩马腿、过河兵）
    tricky = [
        # 车炮对轰，测炮架
        'RNBAKABNR/........./.C.....C./p.p.p.p.p/........./........./P.P.P.P.P/.C.....C./........./RNBAKABNR',
        # 双将不同列
        '...k...../........./........./........./........./........./........./........./........./....K....',
        # 兵过河（红兵在底线可横走）
        '...k...../........./........./........./........./........./........./........./P......../....K....',
        # 蹩马腿：黑马挡住了红马的上路
        '...k...../........./........./........./........./........./........./........./....p..../..K.N....',
    ]
    tricky_cases = []
    for text in tricky:
        st = GameState()
        rows = text.split('/')
        for r in range(10):
            for c in range(9):
                ch = rows[r][c]
                if ch == '.':
                    continue
                color = RED if ch.isupper() else BLACK
                st.board[r][c] = Piece(ch.upper(), color)
        st.turn = 'r'
        st.king_pos = {}
        for r in range(10):
            for c in range(9):
                p = st.board[r][c]
                if p is not None and p.kind == 'K':
                    st.king_pos[p.color] = (r, c)
        st._recompute_hash()
        tricky_cases.append({
            'board': board_text(st),
            'turn': st.turn,
            'moves': moves_payload(st),
        })
    cases['tricky'] = tricky_cases

    data = json.dumps(cases, ensure_ascii=False, separators=(',', ':'))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('/* 由 tools/gen_engine_cases.py 生成，请勿手改 */\n')
        f.write('window.XQ_CASES = ')
        f.write(data)
        f.write(';\n')
    print('wrote', OUT, len(data), 'chars')


if __name__ == '__main__':
    main()
