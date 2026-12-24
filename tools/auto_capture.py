# -*- coding: utf-8 -*-
"""
기질 자동 촬영 도우미 (Windows 전용)
- EssenceCaptureHelper.exe로 묶어 쓰거나, Python으로 이 파일을 직접 실행한다.
- 촬영 모드 두 가지
  · 기존: 귀중품 창고 > 무기 기질 화면에서 왼쪽 위 기질부터 차례로 눌러 전체 화면을 찍는다.
          화면에 다 보이는 줄을 다 찍으면, 찍은 줄 2개가 화면 위쪽에 다시 남도록 목록을 한 번에 끌어 올린다.
          노란색(5성) 기질만 찍고 보라색(4성)이 나오면 멈춘다.
  · 파밍: 응집점 보상 획득 화면에서 노란색(무결) 기질을 하나씩 눌러 설명 창이 뜬 화면을 찍는다.
  · 잠금: 사이트가 보낸 목록(최근 "기존" 촬영의 n번째 기질 → 잠금/해제/그대로)대로 무기 기질 목록을 같은 순서로 돌며
          오른쪽 패널 오른쪽 위의 자물쇠 상태를 읽고, 바꿔야 하면 눌러서 바꾼다.
          누르기 전에 그 칸의 패널을 촬영 때 사진과 비교해, 가방 순서가 바뀌었으면 멈춘다.
  · 목록 끌기: 항상 화면에 다 보이는 기질 카드 가운데를 누르고 시작한다. 천천히 출발해 천천히 멈추고,
          끝에서 1초(보정 배수 적용) 동안 누른 채 멈춘 뒤 놓아 관성으로 더 밀리지 않게 한다.
          끈 뒤에는 전후 화면을 비교해 실제로 움직인 거리를 재고, 잴 수 없으면 되돌려 다시 잰다.
- 화면비 16:10(기본)과 16:9를 모두 지원한다. 게임 화면은 가로 폭 기준으로 커지므로
  좌표는 1920 폭 기준 값에 (화면 너비 / 1920)을 곱하고, 화면 아래쪽에 붙은 것은 16:9보다 더 긴 만큼 내린다.
- 기질 스캐너 웹페이지가 http://127.0.0.1:8765 로 시작·중지하고 찍은 사진을 가져간다.
필요: Python 3.9 이상, pip install pillow numpy
멈추기: F8, 마우스를 화면 왼쪽 위 모서리로, 또는 웹페이지·이 창의 "중지"
"""
import colorsys
import ctypes
import datetime
import json
import os
import re
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import tkinter as tk
from tkinter import filedialog, messagebox

APP_TITLE = '기질 자동 촬영 도우미'

# exe로 묶였으면 exe가 있는 폴더, 아니면 이 파일이 있는 폴더를 기준으로 쓴다
FROZEN = getattr(sys, 'frozen', False)
BASE_DIR = os.path.dirname(sys.executable if FROZEN else os.path.abspath(__file__))
LOG_PATH = os.path.join(BASE_DIR, 'helper_log.txt')


def log_error(msg):
    """창 모드 exe에서는 콘솔이 없으므로 오류·기록을 파일에 남긴다"""
    try:
        with open(LOG_PATH, 'a', encoding='utf-8') as f:
            f.write(datetime.datetime.now().strftime('[%Y-%m-%d %H:%M:%S] ') + msg + '\n')
    except Exception:
        pass


if sys.platform != 'win32':
    print('Windows에서만 동작합니다.')
    sys.exit(1)

# 화면 좌표와 실제 픽셀을 맞춘다 (Windows 배율 125%·150% 대비). Tk를 만들기 전에 호출해야 한다.
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

try:
    import numpy as np
    from PIL import ImageDraw, ImageGrab
except ImportError:
    _r = tk.Tk(); _r.withdraw()
    messagebox.showerror(APP_TITLE, '필요한 패키지가 없습니다.\n명령 프롬프트에서 아래 명령을 실행한 뒤 다시 켜세요.\n\npy -m pip install pillow numpy\n\n(EssenceCaptureHelper.exe를 쓰면 설치가 필요 없습니다)')
    sys.exit(1)

# ================= 설정 =================
PORT = 8765                # 웹페이지가 연결하는 주소: http://127.0.0.1:8765
START_DELAY = 10           # 시작 후 촬영까지 기다리는 시간(초)
CLICK_WAIT = 0.35          # 기질을 누른 뒤 기다리는 시간(초)
PANEL_WAIT = 3.0           # 오른쪽 패널이 다 뜰 때까지 기다리는 최대 시간(초)
# 아래 시간들은 모두 창의 "느린 컴퓨터 보정" 배수(1~5배)를 곱해서 쓴다
SETTINGS_PATH = os.path.join(BASE_DIR, 'helper_settings.json')
SCROLL_WAIT = 0.2          # 목록을 끈 뒤 화면이 멈출 때까지 기다리는 시간(초)
MAX_SHOTS = 3000           # 한 번에 찍는 최대 장수
JPEG_QUALITY = 95          # 저장 화질 (웹 OCR용, 4:4:4로 저장)
STOP_KEY = 0x77            # F8

# 목록 끌기 (스크롤)
DRAG_HOLD = 1.0            # 끈 뒤 누른 채 멈춰 있는 시간(초, 보정 배수 적용). 짧으면 관성으로 더 밀린다
DRAG_STEP_PX = 12          # 드래그 한 걸음의 최대 거리(1920 기준). 작을수록 천천히 끈다
SCROLL_KEEP = 2            # 스크롤 뒤 화면 위쪽에 다시 남길 '이미 찍은 줄' 수 (겹친 줄로 실제 이동 거리를 잰다)
SHIFT_ERR_MAX = 10.0       # 이동 거리 측정 오차(전후 화면 평균 밝기 차)가 이보다 크면 잘못 잰 것으로 본다 (맞으면 0 근처)
SHIFT_MIN_OVERLAP = 0.08   # 전후 화면이 목록 높이의 이 비율 이상 겹쳐야 이동 거리를 잰다

# 1920 폭 기준 좌표 (16:9 = 1920x1080, 16:10 = 1920x1200).
# 위쪽에 붙은 것(목록 위치·카드 크기·상세 패널 세 줄)은 두 화면비에서 같고,
# 아래쪽에 붙은 것(목록 아래 끝·장착 무기 칸)은 16:10에서 120만큼 아래에 있다 → Screen.YB()로 환산한다.
G_LEFT = 54.0              # 첫 열 카드의 왼쪽 x
G_PITCH_X = 155.5          # 열 간격
G_CARD_W = 143.0           # 카드 너비
G_COLS = 9
G_TOP = 118.0              # 목록이 보이는 영역의 위쪽 y
G_BOTTOM = 955.0           # 목록이 보이는 영역의 아래쪽 y (16:9 기준, 아래쪽에 붙음)
G_CARD_H = 144.0           # 카드 높이 (아래 색 띠 끝 기준)
G_PITCH_Y = 155.7          # 줄 간격
PANEL = (1480, 80, 1900, 960)   # 오른쪽 상세 패널 (눌렀을 때 바뀌었는지 확인). 아래 끝은 아래쪽에 붙음
WPN_BOX = (1553, 875, 312, 85)  # 장착 무기 칸 (테스트 그림 표시용, 아래쪽에 붙음)

# 파밍 모드: 보상 획득 화면 (1920 폭 기준. 카드 묶음은 화면 가운데, 설명 창은 화면 아래쪽에 붙음)
R_CARD_W = 144.0           # 보상 카드 너비
R_CARD_H = 143.0           # 보상 카드 높이 (아래 색 띠 끝 기준)
R_PITCH_X = 176.0          # 카드 가로 간격
R_POP_W = 438.0            # 설명 창 너비 (노란 머리줄)
R_POP_TOP = 338.0          # 16:9에서 설명 창 머리줄 위쪽 y (16:10이면 +120)
R_PIP_DY = (541, 597, 653) # 머리줄 위쪽에서 세 줄 눈금 막대까지의 거리
R_PIP_X = (23, 90)         # 머리줄 왼쪽 끝에서 첫 눈금이 있는 가로 범위

# 잠금 모드: 오른쪽 패널의 자물쇠 버튼 (1920 기준, 위쪽에 붙음. 왼쪽의 휴지통과 헷갈리지 않게 정확한 위치)
LOCK_BOX = (1829, 273, 25, 25)   # 자물쇠 버튼 상자 x, y, 너비, 높이
LOCK_HIT = (1841, 285)           # 누를 곳 (상자 가운데)
SKILL_BOX = (1480, 350, 410, 180)  # 같은 기질인지 비교할 패널 영역 (세 줄 이름·눈금·수치)
SAME_MAX = 3.0             # 비교 값(크게 다른 픽셀 비율 ‰)이 이 값보다 작으면 같은 기질. 실측: 같음 0, 다름 7 이상

user32 = ctypes.windll.user32
MOUSE_MOVE, MOUSE_LEFTDOWN, MOUSE_LEFTUP, MOUSE_WHEEL = 0x0001, 0x0002, 0x0004, 0x0800
MOUSE_VDESK, MOUSE_ABS = 0x4000, 0x8000


class Stopped(Exception):
    pass


class POINT(ctypes.Structure):
    _fields_ = [('x', ctypes.c_long), ('y', ctypes.c_long)]


# SendInput: 실제 마우스와 같은 경로로 입력을 보낸다
class MOUSEINPUT(ctypes.Structure):
    _fields_ = [('dx', ctypes.c_long), ('dy', ctypes.c_long), ('mouseData', ctypes.c_long),
                ('dwFlags', ctypes.c_ulong), ('time', ctypes.c_ulong), ('dwExtraInfo', ctypes.c_size_t)]


class _INPUT_U(ctypes.Union):
    _fields_ = [('mi', MOUSEINPUT), ('_pad', ctypes.c_byte * 32)]


class INPUT(ctypes.Structure):
    _anonymous_ = ('u',)
    _fields_ = [('type', ctypes.c_ulong), ('u', _INPUT_U)]


def _send(flags, x=0, y=0, data=0):
    inp = INPUT()
    inp.type = 0   # INPUT_MOUSE
    inp.mi = MOUSEINPUT(int(x), int(y), int(data), flags, 0, 0)
    return user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def is_admin():
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def cursor_pos():
    p = POINT(); user32.GetCursorPos(ctypes.byref(p)); return p.x, p.y


def move(x, y):
    user32.SetCursorPos(int(round(x)), int(round(y)))
    # 절대 좌표 이동도 보낸다 (커서 위치만 바꾸면 마우스가 올라간 것을 모르는 게임 대비)
    vx, vy = user32.GetSystemMetrics(76), user32.GetSystemMetrics(77)
    vw, vh = max(1, user32.GetSystemMetrics(78) - 1), max(1, user32.GetSystemMetrics(79) - 1)
    _send(MOUSE_MOVE | MOUSE_ABS | MOUSE_VDESK, (x - vx) * 65535 / vw, (y - vy) * 65535 / vh)


def click(x, y):
    move(x, y); time.sleep(0.08)
    move(x + 1, y); time.sleep(0.05)      # 살짝 움직여 마우스가 올라간 것으로 인식시킨다
    _send(MOUSE_LEFTDOWN); time.sleep(0.06)
    _send(MOUSE_LEFTUP)


def wheel(x, y, down):
    move(x, y); time.sleep(0.05)
    _send(MOUSE_WHEEL, data=-120 if down else 120)


def drag(x, y, dy, hold=1.0, step=12.0):
    """(x, y)를 누른 채 dy만큼 끌어서 목록을 움직인다. dy < 0 이면 위로 끈다(목록이 내려감).
    이 게임의 기질 목록은 커서가 움직인 거리만큼 스크롤되지만, 빨리 끌고 바로 놓으면 관성으로 더 밀린다.
    그래서 천천히 출발해 천천히 멈추고(끝 속도 0), 끝 자리에서 hold초 동안 누른 채 멈춘 뒤 놓는다."""
    move(x, y); time.sleep(0.08)
    _send(MOUSE_LEFTDOWN); time.sleep(0.12)
    steps = max(20, int(abs(dy) / max(1.0, step)))
    for i in range(1, steps + 1):
        t = i / steps
        e = t * t * (3 - 2 * t)                 # 가속 → 감속
        move(x, y + dy * e); time.sleep(0.01)
    end = time.time() + hold
    while time.time() < end:                    # 같은 자리 이동을 계속 보내 '멈춰 있음'을 알린다
        move(x, y + dy); time.sleep(0.1)
    _send(MOUSE_LEFTUP); time.sleep(0.05)


class Screen:
    """가로 폭 기준 배율 s 하나로 x·y를 환산한다. dy = 16:9보다 아래로 더 긴 만큼 (1920 기준, 16:10이면 120)"""

    def __init__(self, img):
        self.W, self.H = img.size
        self.s = self.W / 1920
        self.sx = self.sy = self.s
        self.dy = max(0.0, self.H / self.s - 1080)

    def X(self, v):
        return v * self.s

    def Y(self, v):            # 화면 위쪽에 붙은 것
        return v * self.s

    def YB(self, v):           # 화면 아래쪽에 붙은 것
        return (v + self.dy) * self.s

    def YC(self, v):           # 화면 세로 가운데에 붙은 것
        return (v + self.dy / 2) * self.s

    def ratio_ok(self):
        return 1.58 < self.W / self.H < 1.80   # 16:10(1.6) ~ 16:9(1.78)

    def ratio_name(self):
        r = self.W / self.H
        return '16:10' if abs(r - 1.6) < 0.03 else '16:9' if abs(r - 16 / 9) < 0.03 else f'{r:.2f}:1'


def grab():
    img = ImageGrab.grab().convert('RGB')   # 주 모니터 전체
    return img, np.asarray(img)


# ================= 화면 분석 =================
def colored(a):
    """색 띠(노랑·주황·보라 등 채도가 높은 색) 픽셀"""
    a = a.astype(np.int16)
    mx, mn = a.max(axis=-1), a.min(axis=-1)
    return (mx - mn > 100) & (mx > 150)


def find_rows(arr, S):
    """첫 열 카드 아래쪽의 색 띠를 찾아 줄마다 띠의 아래 끝 y를 돌려준다."""
    x0, x1 = int(S.X(G_LEFT + 12)), int(S.X(G_LEFT + G_CARD_W - 12))
    y0, y1 = max(0, int(S.Y(G_TOP - 30))), min(arr.shape[0], int(S.YB(G_BOTTOM + 30)))
    frac = colored(arr[y0:y1, x0:x1]).mean(axis=1)
    rows, start, last = [], None, 0
    for i, f in enumerate(list(frac) + [0.0]):
        if f >= 0.7:
            if start is None:
                start = i
            last = i
        elif start is not None:
            if last - start + 1 >= 2:
                rows.append(y0 + last)
            start = None
    out = []
    for y in rows:   # 띠 사이가 너무 가까우면(한 카드 안의 무늬) 아래 것만 남긴다
        if out and y - out[-1] < S.Y(G_PITCH_Y * 0.5):
            out[-1] = y
        else:
            out.append(y)
    return out


def full_rows(arr, S):
    """카드 전체가 목록 영역 안에 보이는 줄의 띠 y"""
    return [y for y in find_rows(arr, S)
            if y - S.Y(G_CARD_H) >= S.Y(G_TOP) - S.Y(6) and y <= S.YB(G_BOTTOM) + S.Y(6)]


def card_color(arr, S, col, yb):
    """col번째 카드의 아래 띠 색. ('yellow' | 'purple' | 'orange' | 'blue' | 'none' | 'other', 평균 RGB)"""
    xl = G_LEFT + col * G_PITCH_X
    x0, x1 = int(S.X(xl + 15)), int(S.X(xl + G_CARD_W - 15))
    y0 = max(0, int(yb - S.Y(4)))
    sub = arr[y0:int(yb) + 1, x0:x1]
    if sub.size == 0:
        return 'none', None
    m = colored(sub)
    if m.mean() < 0.5:
        return 'none', None
    return hue_name(sub[m].mean(axis=0))


def hue_name(rgb):
    r, g, b = rgb
    h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
    hue = h * 360
    if 36 <= hue <= 70:
        name = 'yellow'       # 5성 #FFBB08 (색상 44°)
    elif 15 <= hue < 36:
        name = 'orange'       # 6성 #FF7000 (색상 26°)
    elif 235 <= hue <= 300:
        name = 'purple'       # 4성 #9451F8 (색상 266°)
    elif 180 <= hue < 235:
        name = 'blue'         # 3성 #26BAFB
    else:
        name = 'other'
    return name, (int(r), int(g), int(b))


def est_shift(prev, cur, prev_rows, cur_rows, S, expect=None):
    """스크롤 전후 화면을 비교해 목록이 위로 움직인 픽셀 수를 구한다 (아래로 움직였으면 음수).
    (거리, 오차) 반환. 오차는 겹친 부분의 평균 밝기 차이로, 제대로 맞으면 0 근처다."""
    x0 = int(S.X(G_LEFT)); x1 = int(S.X(G_LEFT + (G_COLS - 1) * G_PITCH_X + G_CARD_W))
    y0 = int(S.Y(G_TOP)); y1 = int(S.YB(G_BOTTOM))
    P = prev[y0:y1, x0:x1:4].astype(np.int16)
    C = cur[y0:y1, x0:x1:4].astype(np.int16)
    n = P.shape[0]

    def err(d):
        k = int(round(d))
        if abs(k) > n * (1 - SHIFT_MIN_OVERLAP):   # 겹치는 부분이 너무 작으면 우연히 맞아 보일 수 있다
            return None
        A, B = (P[k:], C[:n - k]) if k >= 0 else (P[:n + k], C[-k:])
        return float(np.abs(A[::2] - B[::2]).mean())

    def best_near(d):                 # 후보마다 ±3px 안에서 가장 잘 맞는 값
        sc = [(e, dd) for dd in range(d - 3, d + 4) for e in [err(dd)] if e is not None]
        return min(sc) if sc else None

    cands = {0} | {int(round(a - b)) for a in prev_rows for b in cur_rows}
    if expect is not None:            # 끈 거리 근처만 본다 (계산량 줄이기)
        # 목록 끝에서는 덜 움직이고, 관성으로는 더 밀릴 수 있으므로 넉넉히 본다
        cands = {d for d in cands if -S.Y(G_PITCH_Y * 1.2) <= d <= expect + S.Y(G_PITCH_Y * 1.8)} | {0, int(round(expect))}
    scored = [r for d in cands for r in [best_near(d)] if r is not None]
    if not scored:
        return 0, 999.0
    e, d = min(scored)
    return d, e


def panel_sig(arr, S):
    x0, y0, x1, y1 = (int(S.X(PANEL[0])), int(S.Y(PANEL[1])), int(S.X(PANEL[2])), int(S.YB(PANEL[3])))
    return arr[y0:y1:4, x0:x1:4].astype(np.int16)


def grid_sig(arr, S):
    """카드 목록 영역 (선택 테두리가 바뀌었는지 확인)"""
    x0, x1 = int(S.X(G_LEFT)), int(S.X(G_LEFT + (G_COLS - 1) * G_PITCH_X + G_CARD_W))
    y0, y1 = int(S.Y(G_TOP)), int(S.YB(G_BOTTOM))
    return arr[y0:y1:3, x0:x1:3].astype(np.int16)


def panel_ready(arr, S):
    """오른쪽 패널에 기질 정보(글자)가 떠 있는지. 로딩 중에는 비어 있어 밝기 변화가 거의 없다"""
    x0, y0, x1, y1 = int(S.X(1490)), int(S.Y(290)), int(S.X(1880)), int(S.Y(540))
    sub = arr[y0:y1:2, x0:x1:2].astype(np.float32).mean(axis=-1)
    return float(sub.std()) > 22


def same(a, b, thr=0.6):
    return a.shape == b.shape and float(np.abs(a - b).mean()) < thr


NO_CLICK_MSG = ('클릭이 게임에 전달되지 않습니다 (눌러도 선택이 바뀌지 않음). '
                '도우미를 마우스 오른쪽 버튼 › "관리자 권한으로 실행"으로 다시 켜 보세요.')


def snap(y, rows, S):
    near = [r for r in rows if abs(r - y) <= S.Y(16)]
    return min(near, key=lambda r: abs(r - y)) if near else None


# ================= 촬영 =================
MODES = {'bag': '기존', 'farm': '파밍'}                  # 창에서 고르는 촬영 모드
JOBS = dict(MODES, lock='잠금')                           # 실제로 돌리는 작업 (잠금은 사이트에서만 시작)
GUIDE = {'bag': '게임의 귀중품 창고 › 무기 기질 목록을 맨 위로 올려 두세요',
         'farm': '게임의 응집점 보상 획득 화면을 띄워 두세요 (설명 창은 닫힌 상태)',
         'lock': '게임의 귀중품 창고 › 무기 기질 목록을 맨 위로 올려 두세요 (촬영 때와 같은 정렬)'}


class Ctrl:
    """촬영 상태. 웹 서버·GUI·촬영 스레드가 함께 쓴다."""

    def __init__(self):
        self.lock = threading.Lock()
        self.state, self.msg, self.count, self.session, self.remain = 'idle', '대기 중', 0, '', 0.0
        self.test = False
        self.root_dir = os.path.join(BASE_DIR, 'captures')
        self.stop_evt = threading.Event()
        self.thread = None
        self.debug_path = ''
        self.slow = 1.0                      # 느린 컴퓨터 보정 배수
        self.mode = 'bag'                    # 'bag' = 기존(가방 전체), 'farm' = 파밍(보상 화면)
        self.job = 'bag'                     # 지금(마지막) 돌린 작업: bag · farm · lock
        self.plan = None                     # 잠금 모드 목록
        try:
            with open(SETTINGS_PATH, encoding='utf-8') as f:
                st = json.load(f)
            self.slow = max(1.0, min(5.0, float(st.get('slow', 1.0))))
            self.mode = st.get('mode') if st.get('mode') in MODES else 'bag'
        except Exception:
            pass

    def save_settings(self):
        try:
            with open(SETTINGS_PATH, 'w', encoding='utf-8') as f:
                json.dump({'slow': self.slow, 'mode': self.mode}, f)
        except Exception:
            pass

    def wait(self, sec):
        """설정 배수를 곱해서 기다린다"""
        self.sleep(sec * self.slow)

    def status(self):
        with self.lock:
            return {'state': self.state, 'msg': self.msg, 'count': self.count, 'session': self.session,
                    'remain': round(self.remain, 1), 'folder': self.session_dir() if self.session else self.root_dir,
                    'test': self.test, 'slow': self.slow, 'mode': self.mode, 'job': self.job, 'lock': 1}

    def set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    def session_dir(self):
        return os.path.join(self.root_dir, self.session)

    def start(self, delay=START_DELAY, test=False, mode=None, plan=None):
        with self.lock:
            if self.thread and self.thread.is_alive():
                return False, '이미 실행 중입니다'
            if mode == 'lock':
                if not plan:
                    return False, '잠금 정리는 사이트의 "잠금 정리" 버튼으로 시작합니다'
                self.job, self.plan = 'lock', plan
            else:
                if mode in MODES and mode != self.mode:
                    self.mode = mode
                    threading.Thread(target=self.save_settings, daemon=True).start()
                self.job, self.plan = self.mode, None
            self.stop_evt.clear()
            user32.GetAsyncKeyState(STOP_KEY)   # 이전에 누른 F8 기록 지우기
            self.session = datetime.datetime.now().strftime('%Y%m%d_%H%M%S')
            self.count, self.state, self.remain, self.test = 0, 'countdown', float(delay), test
            what = '화면을 분석합니다' if test else ('잠금 상태를 정리합니다' if self.job == 'lock' else '스크린샷을 반복해서 찍습니다')
            self.msg = f'[{JOBS[self.job]}] {delay}초 뒤에 {what}'
            self.thread = threading.Thread(target=self._run, args=(delay, test), daemon=True)
            self.thread.start()
        return True, 'ok'

    def stop(self):
        self.stop_evt.set()

    def check_stop(self):
        if self.stop_evt.is_set():
            raise Stopped()
        if user32.GetAsyncKeyState(STOP_KEY) & 0x8001:
            raise Stopped()
        x, y = cursor_pos()
        if x <= 2 and y <= 2:
            raise Stopped()

    def wait_stable(self, sig, timeout):
        """화면(sig로 고른 영역)이 두 번 연속 같아질 때까지 기다린다"""
        img, arr = grab()
        end = time.time() + timeout * self.slow
        while time.time() < end:
            self.sleep(0.15 * self.slow)
            img2, arr2 = grab()
            if same(sig(arr2), sig(arr)):
                return img2, arr2
            img, arr = img2, arr2
        return img, arr

    def sleep(self, sec):
        end = time.time() + sec
        while time.time() < end:
            self.check_stop(); time.sleep(0.05)

    def _run(self, delay, test):
        try:
            end = time.time() + delay
            while time.time() < end:
                self.check_stop()
                self.set(remain=end - time.time())
                time.sleep(0.1)
            self.set(state='running', remain=0.0, msg='화면 분석 중' if test else '촬영 중')
            if test:
                msg = run_test(self)
            else:
                if self.job == 'lock':
                    n, why = run_lock(self)
                    msg = f'[잠금] {n}개 바꿈 · {why}'
                else:
                    n, why = (run_farm if self.job == 'farm' else run_capture)(self)
                    msg = f'[{JOBS[self.job]}] {n}장 촬영 · {why}'
            self.set(state='done', msg=msg)
        except Stopped:
            self.set(state='stopped', msg='중지했습니다' + ('' if self.job == 'lock' else f' · {self.count}장 촬영'))
        except Exception as e:
            traceback.print_exc()
            log_error(traceback.format_exc())
            self.set(state='error', msg=f'{e} · {self.count}장 촬영')

    def save_shot(self, img):
        d = self.session_dir(); os.makedirs(d, exist_ok=True)
        with self.lock:
            self.count += 1; n = self.count
        img.save(os.path.join(d, f'{self.session}_{n:04d}.jpg'), 'JPEG', quality=JPEG_QUALITY, subsampling=0)
        self.set(msg=f'촬영 중 · {n}장')

    def list_files(self, session):
        session = session or self.session
        if not session:
            sess = sorted(s for s in os.listdir(self.root_dir) if re.fullmatch(r'\d{8}_\d{6}', s)) if os.path.isdir(self.root_dir) else []
            session = sess[-1] if sess else ''
        if not re.fullmatch(r'\d{8}_\d{6}', session or ''):
            return '', []
        d = os.path.join(self.root_dir, session)
        if not os.path.isdir(d):
            return session, []
        out = []
        for f in sorted(os.listdir(d)):
            if re.fullmatch(r'\d{8}_\d{6}_\d{4}\.(jpg|png)', f):
                st = os.stat(os.path.join(d, f))
                out.append({'name': f, 'size': st.st_size, 'mtime': int(st.st_mtime * 1000)})
        return session, out


def drag_list(ctrl, S, arr, dist):
    """목록을 dist(실제 픽셀)만큼 끈다. dist > 0 이면 위로(뒤쪽 기질이 올라옴), < 0 이면 아래로.
    누르는 곳은 항상 화면에 다 보이는 기질 카드의 가운데이고, 놓는 곳도 목록 영역 안이 되게 한다.
    한 번에 다 못 끌면 나눠서 끈다. 마지막 화면을 돌려준다."""
    top, bot = S.Y(G_TOP) + S.Y(20), S.YB(G_BOTTOM) - S.Y(20)
    left = dist
    for _ in range(4):
        ctrl.check_stop()
        if abs(left) < S.Y(2):
            break
        rows = full_rows(arr, S)
        if not rows:
            raise RuntimeError('목록을 끌 때 잡을 기질 카드를 찾지 못했습니다')
        yb = rows[-1] if left > 0 else rows[0]          # 위로 끌면 맨 아래 줄, 아래로 끌면 맨 위 줄을 잡는다
        col = 4 if card_color(arr, S, 4, yb)[0] != 'none' else 0
        sx = S.X(G_LEFT + col * G_PITCH_X + G_CARD_W / 2)
        sy = yb - S.Y(G_CARD_H * 0.5)                    # 카드 가운데
        d = min(left, sy - top) if left > 0 else max(left, sy - bot)
        if abs(d) < S.Y(2):
            break
        drag(sx, sy, -d, hold=DRAG_HOLD * ctrl.slow, step=S.X(DRAG_STEP_PX))
        left -= d
        if abs(left) >= S.Y(2):                          # 나눠 끄는 경우: 화면이 멈춘 뒤 다시 잡는다
            ctrl.wait(SCROLL_WAIT)
            _, arr = ctrl.wait_stable(lambda a: grid_sig(a, S), 1.5)
    return arr


def measure_shift(ctrl, S, prev, prev_rows, expect):
    """끈 뒤 화면이 멈추면 실제로 움직인 거리를 잰다. (화면, 줄, 거리, 오차) 반환.
    컴퓨터가 느리면 화면이 늦게 따라오므로, 끈 거리만큼 움직일 때까지 잠깐 더 기다린다."""
    ctrl.wait(SCROLL_WAIT)
    end = time.time() + 3.0 * ctrl.slow
    while True:
        _, arr = ctrl.wait_stable(lambda a: grid_sig(a, S), 1.5)
        rows = find_rows(arr, S)
        d, e = est_shift(prev, arr, prev_rows, rows, S, expect=expect)
        if (abs(d - expect) < S.Y(4) and e <= SHIFT_ERR_MAX) or time.time() >= end:
            return arr, rows, d, e
        ctrl.sleep(0.2 * ctrl.slow)


def next_row(ctrl, S, arr, yb, target_yb):
    """다음 줄(yb 바로 아래 줄)을 target_yb 자리로 끌어 올린다. (다음 줄 띠의 y, 화면, 끝난 이유) 반환.
    실제로 움직인 거리는 전후 화면 비교로 잰다. 잴 수 없을 만큼 밀렸으면 되돌려 다시 재고,
    그래도 안 되면 줄을 건너뛰지 않도록 멈춘다."""
    top, bot, tol = S.Y(G_TOP), S.YB(G_BOTTOM), S.Y(6)
    pitch = S.Y(G_PITCH_Y)
    rows = find_rows(arr, S)
    ny = yb + pitch
    ny = snap(ny, rows, S) or ny
    for _ in range(4):
        ctrl.check_stop()
        dist = ny - target_yb                   # 다음 줄을 목표 자리로 올리는 거리
        if abs(dist) < S.Y(4):
            break
        prev, prev_rows = arr, rows
        arr = drag_list(ctrl, S, arr, dist)
        arr, rows, d, e = measure_shift(ctrl, S, prev, prev_rows, dist)
        if e > SHIFT_ERR_MAX:
            # 너무 밀려 겹친 부분으로 거리를 못 잼 → 한 줄 반 내려 겹침을 늘린 뒤 같은 기준 화면과 다시 잰다
            back = pitch * 1.5
            arr = drag_list(ctrl, S, arr, -back)
            arr, rows, d, e = measure_shift(ctrl, S, prev, prev_rows, dist - back)
            log_error(f'스크롤 되돌림: 끈 거리 {dist:.0f}px · 되돌린 뒤 실제 {d}px · 오차 {e:.1f}')
            if e > SHIFT_ERR_MAX:
                return None, arr, (f'스크롤 뒤 위치를 확인하지 못해 멈췄습니다 (오차 {e:.1f}). '
                                   '여기까지 찍은 사진은 순서대로 정상입니다')
        else:
            log_error(f'스크롤: 끈 거리 {dist:.0f}px · 실제 {d}px · 오차 {e:.1f}')
        ny -= d
        ny = snap(ny, rows, S) or ny
        if abs(d) < 2 or abs(ny - target_yb) < S.Y(4):
            break                               # 다 올렸거나, 목록 끝이라 더 안 올라감
        if ny - S.Y(G_CARD_H) >= top - tol and ny <= bot + tol:
            break                               # 조금 더(덜) 밀렸어도 다음 줄이 다 보이면 그대로 이어서 찍는다
    s2 = snap(ny, find_rows(arr, S), S)
    if s2 is None:
        return None, arr, '다음 줄이 없어 목록 끝까지 찍었습니다'
    if not (s2 - S.Y(G_CARD_H) >= top - tol and s2 <= bot + tol):
        return None, arr, '다음 줄을 화면 안으로 옮기지 못해 멈췄습니다'
    return s2, arr, ''


def check_ratio(S):
    if not S.ratio_ok():
        raise RuntimeError(f'화면 비율이 16:10·16:9가 아닙니다 ({S.W}x{S.H}). 게임을 주 모니터 전체 화면으로 띄우세요')


def walk_bag(ctrl, on_card, limit=0):
    """귀중품 창고 › 무기 기질 목록을 왼쪽 위부터 차례로 누르고, 패널이 뜨면 on_card(k, img, arr, S)를 부른다.
    on_card가 글을 돌려주면 그 이유로 멈춘다. 화면에 다 보이는 줄은 스크롤 없이 이어서 누르고,
    다 보이는 줄을 모두 누르면 찍은 줄 SCROLL_KEEP개가 위쪽에 남도록 한 번에 끌어 올린다. (찍은 순서 = 목록 순서)"""
    img, arr = grab()
    S = Screen(img)
    check_ratio(S)
    rows = full_rows(arr, S)
    if not rows:
        raise RuntimeError('기질 줄을 찾지 못했습니다. 귀중품 창고 › 무기 기질 화면인지 확인하고 "화면 분석 테스트"를 해 보세요')
    yb, row_no, k = rows[0], 0, 0
    # 스크롤 뒤 다음 줄이 올 자리: 찍은 줄 SCROLL_KEEP개 아래 (화면에 보이는 줄 수보다 많을 수는 없다)
    keep = max(1, min(SCROLL_KEEP, len(rows) - 2)) if len(rows) >= 3 else 1
    target_yb = rows[keep] if len(rows) > keep else rows[0] + S.Y(G_PITCH_Y) * keep
    last = panel_sig(arr, S)
    no_effect = 0                          # 눌러도 화면이 그대로인 횟수 (연속)
    while True:
        row_no += 1
        for col in range(G_COLS):
            ctrl.check_stop()
            color, _ = card_color(arr, S, col, yb)
            if color != 'yellow':
                # 로딩 중이라 잘못 본 것일 수 있으니 기다렸다가 한 번 더 본다
                ctrl.wait(1.0)
                _, arr = ctrl.wait_stable(lambda a: grid_sig(a, S), 3.0)
                color, _ = card_color(arr, S, col, yb)
            if color != 'yellow':
                if color == 'purple':
                    return '보라색(4성) 기질이 나와 멈췄습니다'
                if color == 'none':
                    return '목록 끝까지 처리했습니다'
                return f'{row_no}번째 줄 {col + 1}번째 칸이 노란색이 아니라서({color}) 멈췄습니다'
            cx = S.X(G_LEFT + col * G_PITCH_X + G_CARD_W / 2)
            cy = yb - S.Y(G_CARD_H * 0.56)
            changed = False
            for attempt in range(2):          # 반응이 없으면 한 번 더 누른다
                before = grid_sig(arr, S)
                click(cx, cy)
                ctrl.wait(CLICK_WAIT)
                img, arr = grab()
                end = time.time() + PANEL_WAIT * ctrl.slow
                # 패널이 바뀌고, 글자가 다 뜨고, 화면이 멈출 때까지 기다린다
                while time.time() < end:
                    moved = (not same(panel_sig(arr, S), last, 0.8)) or (not same(grid_sig(arr, S), before, 0.5))
                    if moved and panel_ready(arr, S):
                        img2, arr2 = ctrl.wait_stable(lambda a: panel_sig(a, S), 1.5)
                        if panel_ready(arr2, S):
                            img, arr = img2, arr2
                            changed = True
                            break
                    ctrl.sleep(0.15 * ctrl.slow)
                    img, arr = grab()
                if changed:
                    break
                if panel_ready(arr, S) and attempt == 0 and same(panel_sig(arr, S), last, 0.8):
                    # 이미 선택된 칸(맨 처음)이면 패널이 그대로일 수 있다
                    if col == 0 and row_no == 1:
                        changed = True
                        break
            no_effect = 0 if changed else no_effect + 1
            if no_effect >= 2:   # 두 칸 연속으로 반응이 없으면 멈춘다
                raise RuntimeError(NO_CLICK_MSG + ('' if is_admin() else ' (지금은 일반 권한으로 실행 중)')
                                   + ' 컴퓨터가 느리면 창의 "느린 컴퓨터 보정"을 올려 보세요.')
            k += 1
            why = on_card(k, img, arr, S)
            if why:
                return why
            img, arr = grab() if ctrl.job == 'lock' else (img, arr)   # 자물쇠를 눌렀으면 화면이 바뀜
            last = panel_sig(arr, S)
            if limit and k >= limit:
                return f'{k}칸까지 처리했습니다'
        # 다음 줄이 화면에 다 보이면 스크롤하지 않고 바로 누른다
        cand = snap(yb + S.Y(G_PITCH_Y), find_rows(arr, S), S)
        if cand is not None and cand > yb and cand <= S.YB(G_BOTTOM) + S.Y(6):
            yb = cand
            continue
        ny, arr, why = next_row(ctrl, S, arr, yb, target_yb)
        if ny is None:
            return why
        yb = ny


def run_capture(ctrl):
    """기존 모드: 귀중품 창고 › 무기 기질 목록을 차례로 찍는다"""
    def shot(k, img, arr, S):
        ctrl.save_shot(img)
        if ctrl.count >= MAX_SHOTS:
            return f'최대 {MAX_SHOTS}장에 도달했습니다'
        return ''
    why = walk_bag(ctrl, shot)
    return ctrl.count, why


# ================= 잠금 모드 =================
def lock_state(arr, S):
    """오른쪽 패널의 자물쇠 버튼 상태. 'locked'(어두운 상자에 흰 자물쇠) | 'unlocked'(밝은 흰 상자에 열린 자물쇠) | None"""
    x, y, w, h = LOCK_BOX
    box = arr[int(S.Y(y)):int(S.Y(y + h)), int(S.X(x)):int(S.X(x + w))].astype(np.int16).mean(axis=-1)
    inner = arr[int(S.Y(y + 6)):int(S.Y(y + 19)), int(S.X(x + 7)):int(S.X(x + 17))].astype(np.int16).mean(axis=-1)
    if box.size == 0 or inner.size == 0:
        return None
    fb, fi = float((box > 170).mean()), float((inner > 170).mean())
    if fb > 0.6:
        return 'unlocked'          # 실측 0.85
    if 0.06 < fb < 0.35 and fi > 0.4:
        return 'locked'            # 실측 상자 0.16, 가운데 0.75
    return None


def skill_region(arr, S):
    """기질 비교용 패널 영역을 1920 기준 크기로 줄인 흑백 배열"""
    from PIL import Image
    x, y, w, h = SKILL_BOX
    sub = arr[int(S.Y(y)):int(S.Y(y + h)), int(S.X(x)):int(S.X(x + w))]
    im = Image.fromarray(np.ascontiguousarray(sub)).convert('L').resize((w, h), Image.BILINEAR)
    return np.asarray(im).astype(np.int16)


def region_diff(a, b):
    """크게(60 넘게) 다른 픽셀의 비율 (‰). 같은 기질이면 0 근처, 다른 기질이면 7 이상"""
    if a.shape != b.shape:
        return 999.0
    return float((np.abs(a - b) > 60).mean() * 1000)


def run_lock(ctrl):
    """잠금 모드: plan = {'session': 촬영 폴더, 'd': n번째 칸마다 '1' 잠금 · '0' 해제 · '-' 그대로}"""
    from PIL import Image
    plan = ctrl.plan or {}
    sess, d = plan.get('session', ''), plan.get('d', '')
    sdir = os.path.join(ctrl.root_dir, sess)
    if not re.fullmatch(r'\d{8}_\d{6}', sess or '') or not os.path.isdir(sdir):
        raise RuntimeError(f'촬영 폴더 {sess}를 찾지 못했습니다. 이 도우미로 "기존" 촬영을 한 뒤, 같은 저장 폴더에서 잠금 정리를 하세요')
    st = {'lock': 0, 'unlock': 0, 'keep': 0, 'skip': 0}

    def msg():
        return f'잠금 {st["lock"]} · 해제 {st["unlock"]} · 이미 맞음 {st["keep"]} · 건너뜀 {st["skip"]}'

    def on_card(k, img, arr, S):
        if k > len(d):
            return '잠금 목록 끝까지 처리했습니다'
        want = d[k - 1]
        if want not in '01':
            st['skip'] += 1; ctrl.set(msg='잠금 정리 중 · ' + msg()); return ''
        p = os.path.join(sdir, f'{sess}_{k:04d}.jpg')
        if not os.path.isfile(p):
            st['skip'] += 1; return ''
        ref = Image.open(p).convert('RGB')
        if ref.size != (S.W, S.H):
            return f'화면 해상도({S.W}x{S.H})가 촬영 때({ref.size[0]}x{ref.size[1]})와 달라 멈췄습니다'
        diff = region_diff(skill_region(arr, S), skill_region(np.asarray(ref), S))
        if diff >= SAME_MAX:
            return (f'{k}번째 기질이 촬영 때와 달라 멈췄습니다 (차이 {diff:.1f}). 촬영 뒤 가방이 바뀌었으면 '
                    '"기존" 모드로 다시 찍고 스캔한 다음 잠금 정리를 하세요')
        cur = lock_state(arr, S)
        if cur is None:
            return f'{k}번째 기질의 자물쇠 버튼을 찾지 못해 멈췄습니다 ("화면 분석 테스트"로 위치를 확인하세요)'
        target = 'locked' if want == '1' else 'unlocked'
        if cur == target:
            st['keep'] += 1; ctrl.set(msg='잠금 정리 중 · ' + msg()); return ''
        for attempt in range(2):
            click(S.X(LOCK_HIT[0]), S.Y(LOCK_HIT[1]))
            ctrl.wait(CLICK_WAIT)
            end = time.time() + PANEL_WAIT * ctrl.slow
            while time.time() < end:
                _, a2 = grab()
                if lock_state(a2, S) == target:
                    st['lock' if want == '1' else 'unlock'] += 1
                    ctrl.set(msg='잠금 정리 중 · ' + msg())
                    return ''
                ctrl.sleep(0.12 * ctrl.slow)
        return f'{k}번째 기질의 자물쇠를 눌렀는데 상태가 바뀌지 않아 멈췄습니다 (확인 창이 뜨는지 확인하세요)'

    why = walk_bag(ctrl, on_card, limit=len(d))
    return st['lock'] + st['unlock'], f'{why} · {msg()}'


# ================= 파밍 모드 (보상 획득 화면) =================
def yellowish(a):
    """설명 창 머리줄·눈금의 노란색 (웹 app.js의 isYellow와 같은 기준)"""
    a = a.astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return (r > 190) & (g > 120) & (g < 250) & (b < 120) & (r - b > 100)


def _runs(row, gap=0):
    """True가 이어진 구간 [(시작, 끝+1)]. gap 이하로 끊긴 것은 잇는다"""
    d = np.diff(np.concatenate([[0], row.astype(np.int8), [0]]))
    st, en = np.where(d == 1)[0], np.where(d == -1)[0]
    out = []
    for a, b in zip(st, en):
        if out and a - out[-1][1] <= gap:
            out[-1][1] = b
        else:
            out.append([int(a), int(b)])
    return out


def find_popup(arr, S):
    """보상 화면의 설명 창(노란 머리줄 \"무결 기질 · ○○\")을 찾는다. (머리줄 위쪽 y, 왼쪽 x) 또는 None"""
    y0, y1 = int(S.Y(240)), min(arr.shape[0], int(S.YB(R_POP_TOP + 120)))
    lo, hi = S.X(R_POP_W * 0.8), S.X(R_POP_W * 1.15)
    sub = yellowish(arr[y0:y1])
    cnt = sub.sum(axis=1)
    for i in np.where(cnt >= lo)[0]:
        for a, b in _runs(sub[i], gap=int(S.X(12))):
            if lo <= b - a <= hi:
                return y0 + int(i), a
    return None


def popup_is_essence(arr, S, pop):
    """설명 창에 기질 세 줄의 노란 눈금 막대가 있는지 (무결 기질이면 줄마다 최소 1칸)"""
    top, x0 = pop
    for d in R_PIP_DY:
        y = int(top + S.X(d))
        box = arr[max(0, y - int(S.X(6))):y + int(S.X(6)), int(x0 + S.X(R_PIP_X[0])):int(x0 + S.X(R_PIP_X[1]))]
        if box.size == 0 or yellowish(box).sum() < 25 * S.s * S.s:
            return False
    return True


def popup_rect(S, pop):
    top, x0 = pop
    return x0 - S.X(8), top - S.X(8), x0 + S.X(R_POP_W + 8), S.H


def find_reward_cards(arr, S):
    """보상 카드 아래 색 띠를 찾는다. [(줄 번호, 왼쪽 x, 띠 아래 끝 y, 색, 기질 여부)] (읽는 순서)
    기질 카드에는 가운데에 어두운 구슬이 있다. 작전 경력(EXP) 같은 다른 보상은 카드가 거의 다 밝다."""
    y0, y1 = int(S.Y(200)), int(S.H - S.X(120))
    m = colored(arr[y0:y1])
    lo, hi = S.X(R_CARD_W * 0.85), S.X(R_CARD_W * 1.12)
    hits = {}                                   # 카드 왼쪽 x(대략) -> 띠가 있는 y 목록
    for i in range(m.shape[0]):
        row = m[i]
        if row.sum() < lo:
            continue
        for a, b in _runs(row):
            if lo <= b - a <= hi:
                k = int(round(a / S.X(20)))
                hits.setdefault(k, []).append((y0 + i, a))
    cards = []
    for k, lst in hits.items():
        lst.sort()
        grp = [lst[0]]
        for it in lst[1:] + [None]:
            if it is not None and it[0] - grp[-1][0] <= 2:
                grp.append(it); continue
            if len(grp) >= 2 and grp[-1][0] - grp[0][0] <= S.X(10):   # 띠 두께는 4~6px
                yb, xl = grp[-1][0], int(np.median([g[1] for g in grp]))
                xl0, xl1 = int(xl + S.X(15)), int(xl + S.X(R_CARD_W - 15))
                band = arr[max(0, int(yb - S.X(4))):yb + 1, xl0:xl1]
                mm = colored(band)
                if mm.mean() >= 0.5:
                    # 카드 몸통(띠 위)은 밝은 흰색이어야 한다 (설명 창 눈금 등 오검출 방지)
                    body = arr[int(yb - S.X(R_CARD_H - 8)):int(yb - S.X(R_CARD_H - 20)), xl0:xl1].astype(np.int16)
                    if body.size and float(body.mean()) > 150:
                        cards.append([xl, yb, hue_name(band[mm].mean(axis=0))[0]])
            if it is not None:
                grp = [it]
    # 같은 줄끼리 묶어 읽는 순서로 정렬
    cards.sort(key=lambda c: c[1])
    rows, out = [], []
    for c in cards:
        if rows and abs(c[1] - rows[-1]) <= S.X(12):
            c[1] = rows[-1]
        else:
            rows.append(c[1])
    cards.sort(key=lambda c: (rows.index(c[1]), c[0]))
    # 너무 가까운 중복 제거
    for c in cards:
        if out and out[-1][1] == c[1] and abs(out[-1][0] - c[0]) < S.X(R_PITCH_X / 2):
            continue
        out.append(c)
    res = []
    for c in out:
        xl, yb = c[0], c[1]
        body = arr[int(yb - S.X(130)):int(yb - S.X(20)), int(xl + S.X(15)):int(xl + S.X(R_CARD_W - 15))].astype(np.int16).mean(axis=-1)
        orb = body.size > 0 and float((body < 90).mean()) > 0.12      # 기질 0.28~0.41, EXP 0.003 (예시 사진에서 잰 값)
        res.append((rows.index(yb), xl, yb, c[2], orb))
    return res


def blank_spot(S, cards):
    """설명 창을 닫으려고 누를 빈 곳: 카드 묶음 위쪽의 가운데"""
    top = min(c[2] for c in cards) - S.X(R_CARD_H) if cards else S.YC(345)
    return S.W / 2, max(S.Y(215), top - S.X(85))


def close_popup(ctrl, S, cards):
    """빈 곳을 눌러 설명 창을 닫는다. 닫혔으면 True"""
    _, arr = grab()
    if find_popup(arr, S) is None:
        return True, arr
    bx, by = blank_spot(S, cards)
    for _ in range(2):
        click(bx, by)
        ctrl.wait(CLICK_WAIT)
        end = time.time() + 1.5 * ctrl.slow
        while time.time() < end:
            _, arr = grab()
            if find_popup(arr, S) is None:
                return True, arr
            ctrl.sleep(0.12 * ctrl.slow)
    return False, arr


def reward_sig(arr, S, c):
    """카드 하나 주변 (선택 표시가 생기는지)"""
    xl, yb = c[1], c[2]
    return arr[max(0, int(yb - S.X(R_CARD_H + 10))):int(yb + S.X(8)):2, max(0, int(xl - S.X(10))):int(xl + S.X(R_CARD_W + 10)):2].astype(np.int16)


def run_farm(ctrl):
    """파밍 모드: 보상 획득 화면에서 노란색(무결) 기질을 하나씩 눌러 설명 창이 뜬 화면을 찍는다"""
    img, arr = grab()
    S = Screen(img)
    check_ratio(S)
    # 보상이 다 펼쳐질 때까지 기다린다
    _, arr = ctrl.wait_stable(lambda a: a[::6, ::6].astype(np.int16), 3.0)
    cards = find_reward_cards(arr, S)
    if find_popup(arr, S) is not None:          # 설명 창이 이미 떠 있으면 닫고 다시 본다
        ok, arr = close_popup(ctrl, S, cards)
        if not ok:
            raise RuntimeError('설명 창이 떠 있어 카드를 볼 수 없습니다. 보상 화면의 빈 곳을 눌러 창을 닫은 뒤 다시 시작하세요')
        cards = find_reward_cards(arr, S)
    if not cards:
        raise RuntimeError('보상 카드를 찾지 못했습니다. 응집점 보상 획득 화면인지 확인하고 "화면 분석 테스트"를 해 보세요')
    targets = [c for c in cards if c[3] == 'yellow' and c[4]]
    if not targets:
        return 0, f'노란색(무결) 기질이 없습니다 (카드 {len(cards)}장)'
    skipped, prev_pop = 0, None
    for n, c in enumerate(targets):
        ctrl.check_stop()
        _, xl, yb, _, _ = c
        cx, cy = xl + S.X(R_CARD_W / 2), yb - S.X(R_CARD_H * 0.55)
        if n > 0:
            ok, arr = close_popup(ctrl, S, cards)
            if not ok:
                # 닫히지 않으면 다음 카드가 창에 가려지지 않았을 때만 계속한다
                pop = find_popup(arr, S)
                x0, y0, x1, y1 = popup_rect(S, pop)
                if x0 <= cx <= x1 and y0 <= cy <= y1:
                    return ctrl.count, '설명 창이 닫히지 않아 다음 기질을 누를 수 없어 멈췄습니다'
        got = None
        for attempt in range(2):
            before = reward_sig(arr, S, c)
            click(cx, cy)
            ctrl.wait(CLICK_WAIT)
            end = time.time() + PANEL_WAIT * ctrl.slow
            while time.time() < end:
                img, arr = grab()
                pop = find_popup(arr, S)
                if pop is not None and (pop != prev_pop or not same(reward_sig(arr, S, c), before, 0.5)):
                    img2, arr2 = ctrl.wait_stable(lambda a: a[int(pop[0]):, int(pop[1]):int(pop[1] + S.X(R_POP_W)):3].astype(np.int16), 1.5)
                    pop2 = find_popup(arr2, S)
                    if pop2 is not None:
                        img, arr, got = img2, arr2, pop2
                        break
                ctrl.sleep(0.12 * ctrl.slow)
            if got is not None:
                break
        if got is None:
            if ctrl.count == 0 and n == 0:     # 첫 기질부터 설명 창이 안 뜨면 클릭이 안 먹는 것
                raise RuntimeError(NO_CLICK_MSG + ('' if is_admin() else ' (지금은 일반 권한으로 실행 중)')
                                   + ' 컴퓨터가 느리면 창의 "느린 컴퓨터 보정"을 올려 보세요.')
            skipped += 1                        # 노란 설명 창이 아닌 보상
            continue
        prev_pop = got
        if popup_is_essence(arr, S, got):
            ctrl.save_shot(img)
        else:
            skipped += 1
    close_popup(ctrl, S, cards)
    extra = f' · 기질이 아닌 보상 {skipped}개는 건너뜀' if skipped else ''
    return ctrl.count, f'보상의 노란색(무결) 기질 {len(targets)}개 중 {ctrl.count}장 촬영{extra}'


def run_test_farm(ctrl, img, arr, S):
    dbg = img.copy(); dr = ImageDraw.Draw(dbg)
    cards = find_reward_cards(arr, S)
    pop = find_popup(arr, S)
    lines = []
    for i, (row, xl, yb, col, orb) in enumerate(cards):
        box = [xl, yb - S.X(R_CARD_H), xl + S.X(R_CARD_W), yb]
        dr.rectangle(box, outline=(0, 255, 0) if col == 'yellow' else (255, 0, 255) if col == 'purple' else (255, 0, 0), width=3 if orb else 1)
        cx, cy = xl + S.X(R_CARD_W / 2), yb - S.X(R_CARD_H * 0.55)
        if col == 'yellow' and orb:
            dr.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=(255, 0, 0))
        lines.append(f'{row + 1}줄 {col}{"" if orb else "(기질 아님)"}')
    bx, by = blank_spot(S, cards)
    dr.ellipse([bx - 9, by - 9, bx + 9, by + 9], outline=(0, 255, 255), width=3)
    if pop is not None:
        dr.rectangle(popup_rect(S, pop), outline=(255, 255, 0), width=3)
    head = (f'[파밍] 화면 {S.W}x{S.H} ({S.ratio_name()}) · 카드 {len(cards)}장 · 누를 노란색 기질 {sum(c[3] == "yellow" and c[4] for c in cards)}장'
            + (' · 설명 창 열림(' + ('기질' if popup_is_essence(arr, S, pop) else '기질 아님') + ')' if pop is not None else '')
            + f' · {"관리자" if is_admin() else "일반"} 권한')
    return dbg, head + '\n' + ', '.join(lines)


def run_test(ctrl):
    """지금 화면에서 찾은 줄·색·누를 위치를 그림으로 저장한다."""
    img, arr = grab()
    S = Screen(img)
    if ctrl.job == 'farm':
        dbg, summary = run_test_farm(ctrl, img, arr, S)
        return _save_test(ctrl, dbg, summary)
    rows = find_rows(arr, S)
    dbg = img.copy(); dr = ImageDraw.Draw(dbg)
    top, bot = S.Y(G_TOP), S.YB(G_BOTTOM)
    dr.rectangle([S.X(G_LEFT), top, S.X(G_LEFT + 8 * G_PITCH_X + G_CARD_W), bot], outline=(0, 255, 255), width=2)
    lines = []
    for r, yb in enumerate(rows):
        full = yb - S.Y(G_CARD_H) >= top - S.Y(6) and yb <= bot + S.Y(6)
        names = []
        for col in range(G_COLS):
            c, rgb = card_color(arr, S, col, yb)
            names.append(c)
            xl = S.X(G_LEFT + col * G_PITCH_X)
            box = [xl, yb - S.Y(G_CARD_H), xl + S.X(G_CARD_W), yb]
            dr.rectangle(box, outline=(0, 255, 0) if c == 'yellow' else (255, 0, 255) if c == 'purple' else (255, 0, 0), width=3 if full else 1)
            cx, cy = S.X(G_LEFT + col * G_PITCH_X + G_CARD_W / 2), yb - S.Y(G_CARD_H * 0.56)
            dr.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=(255, 0, 0))
        lines.append(f'{r + 1}줄(y={yb}{", 전체 보임" if full else ", 잘림"}): ' + ' '.join(names))
    # 목록을 끌 때 잡는 곳 (맨 아래에 다 보이는 줄의 카드 가운데): 하늘색 동그라미
    fr = full_rows(arr, S)
    if fr:
        col = 4 if card_color(arr, S, 4, fr[-1])[0] != 'none' else 0
        gx, gy = S.X(G_LEFT + col * G_PITCH_X + G_CARD_W / 2), fr[-1] - S.Y(G_CARD_H * 0.5)
        dr.ellipse([gx - 12, gy - 12, gx + 12, gy + 12], outline=(0, 200, 255), width=4)
    lx, ly, lw, lh = LOCK_BOX
    dr.rectangle([S.X(lx), S.Y(ly), S.X(lx + lw), S.Y(ly + lh)], outline=(0, 160, 255), width=2)
    lines.append(f'오른쪽 패널 자물쇠: {({"locked": "잠김", "unlocked": "풀림"}).get(lock_state(arr, S), "못 찾음")} (파란 상자)')
    wx0, wy0 = S.X(WPN_BOX[0]), S.YB(WPN_BOX[1])
    dr.rectangle([wx0, wy0, wx0 + S.X(WPN_BOX[2]), wy0 + S.X(WPN_BOX[3])], outline=(255, 255, 0), width=2)
    summary = (f'[기존] 화면 {S.W}x{S.H} ({S.ratio_name()}) · 줄 {len(rows)}개 찾음 · {"관리자" if is_admin() else "일반"} 권한\n'
               + '\n'.join(lines[:7] + lines[-1:]))
    return _save_test(ctrl, dbg, summary)


def _save_test(ctrl, dbg, summary):
    d = os.path.join(ctrl.root_dir, 'test'); os.makedirs(d, exist_ok=True)
    path = os.path.join(d, 'test_' + datetime.datetime.now().strftime('%Y%m%d_%H%M%S') + '.png')
    dbg.save(path)
    ctrl.debug_path = path
    print(summary)
    return summary


# ================= 웹 연결 =================
class Handler(BaseHTTPRequestHandler):
    ctrl = None

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Cache-Control', 'no-store')

    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code); self._cors()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body))); self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path); q = parse_qs(u.query)
        g = lambda k: q.get(k, [''])[0]
        c = self.ctrl
        if u.path == '/status':
            return self._json(c.status())
        if u.path == '/start':
            try:
                delay = max(3, min(60, int(g('delay') or START_DELAY)))
            except ValueError:
                delay = START_DELAY
            mode = g('mode')
            ok, msg = c.start(delay, test=g('test') == '1', mode=mode if mode in MODES else None)
            return self._json(dict(c.status(), ok=ok, msg=msg if not ok else c.status()['msg']))
        if u.path == '/lock':
            try:
                delay = max(3, min(60, int(g('delay') or START_DELAY)))
            except ValueError:
                delay = START_DELAY
            sess, d = g('session'), g('d')
            if not re.fullmatch(r'\d{8}_\d{6}', sess) or not re.fullmatch(r'[01-]{1,5000}', d):
                return self._json({'ok': False, 'msg': '잠금 목록 형식이 올바르지 않습니다'})
            if not os.path.isdir(os.path.join(c.root_dir, sess)):
                return self._json({'ok': False, 'msg': f'도우미의 저장 폴더에 촬영 폴더 {sess}가 없습니다. 그 촬영을 한 도우미·저장 폴더에서 실행하세요'})
            ok, msg = c.start(delay, mode='lock', plan={'session': sess, 'd': d})
            return self._json(dict(c.status(), ok=ok, msg=msg if not ok else c.status()['msg']))
        if u.path == '/stop':
            c.stop(); return self._json({'ok': True})
        if u.path == '/list':
            s, files = c.list_files(g('session'))
            return self._json({'session': s, 'files': files})
        if u.path == '/file':
            s, name = g('session'), g('name')
            if not re.fullmatch(r'\d{8}_\d{6}', s) or not re.fullmatch(r'\d{8}_\d{6}_\d{4}\.(jpg|png)', name):
                return self._json({'error': 'bad name'}, 400)
            p = os.path.join(c.root_dir, s, name)
            if not os.path.isfile(p):
                return self._json({'error': 'not found'}, 404)
            with open(p, 'rb') as f:
                data = f.read()
            self.send_response(200); self._cors()
            self.send_header('Content-Type', 'image/jpeg' if name.endswith('.jpg') else 'image/png')
            self.send_header('Content-Length', str(len(data))); self.end_headers()
            self.wfile.write(data); return
        return self._json({'error': 'not found'}, 404)

    def log_message(self, *a):
        pass


# ================= 창 =================
class App:
    def __init__(self, ctrl):
        self.ctrl = ctrl
        self.root = tk.Tk()
        self.root.title(APP_TITLE + (' (관리자)' if is_admin() else ''))
        self.root.resizable(False, False)
        f = tk.Frame(self.root, padx=14, pady=12); f.pack()
        tk.Label(f, text='게임은 주 모니터 전체 화면(16:10 또는 16:9)으로 띄우세요. 멈추기: F8', justify='left').pack(anchor='w')
        mrow = tk.LabelFrame(f, text='촬영 모드', padx=8, pady=4); mrow.pack(anchor='w', fill='x', pady=(8, 0))
        self.mode_var = tk.StringVar(value=ctrl.mode)
        tk.Radiobutton(mrow, text='기존 — 귀중품 창고 › 무기 기질 목록을 왼쪽 위부터 전부 눌러 찍기', variable=self.mode_var,
                       value='bag', command=self.set_mode).pack(anchor='w')
        tk.Radiobutton(mrow, text='파밍 — 응집점 보상 획득 화면의 노란색(무결) 기질을 하나씩 눌러 찍기', variable=self.mode_var,
                       value='farm', command=self.set_mode).pack(anchor='w')
        tk.Label(mrow, text='잠금 정리(남길 기질 잠금 · 버릴 기질 해제)는 사이트 01번의 "잠금 정리" 버튼으로 시작합니다.',
                 fg='#555', justify='left', wraplength=440).pack(anchor='w', pady=(2, 0))
        row = tk.Frame(f); row.pack(anchor='w', pady=(10, 4))
        tk.Button(row, text=f'시작 ({START_DELAY}초 뒤)', width=14, command=self.start).pack(side='left')
        tk.Button(row, text='중지 (F8)', width=10, command=ctrl.stop).pack(side='left', padx=6)
        tk.Button(row, text='화면 분석 테스트', command=self.test).pack(side='left')
        row3 = tk.Frame(f); row3.pack(anchor='w', pady=(6, 0))
        tk.Label(row3, text='느린 컴퓨터 보정 (대기 시간 배수)').pack(side='left')
        self.slow_var = tk.DoubleVar(value=ctrl.slow)
        tk.Scale(row3, from_=1, to=5, resolution=0.5, orient='horizontal', length=180,
                 variable=self.slow_var, command=self.set_slow).pack(side='left', padx=6)
        tk.Label(f, text='화면이 늦게 떠서 빈 패널이 찍히거나 중간에 멈추면 값을 올리세요. (1 = 가장 빠름)',
                 fg='#555', justify='left', wraplength=460).pack(anchor='w')
        row2 = tk.Frame(f); row2.pack(anchor='w', pady=4)
        tk.Button(row2, text='저장 폴더 열기', command=self.open_dir).pack(side='left')
        tk.Button(row2, text='저장 폴더 바꾸기', command=self.pick_dir).pack(side='left', padx=6)
        self.dir_lbl = tk.Label(f, text='', fg='#555', justify='left', wraplength=460); self.dir_lbl.pack(anchor='w')
        self.st_lbl = tk.Label(f, text='', justify='left', wraplength=460, font=('Malgun Gothic', 10, 'bold')); self.st_lbl.pack(anchor='w', pady=(8, 0))
        self.adm_lbl = tk.Label(f, text='' if is_admin() else '일반 권한으로 실행 중입니다. 게임에서 클릭이 먹지 않으면 마우스 오른쪽 버튼 › 관리자 권한으로 실행하세요.',
                                fg='#c60', justify='left', wraplength=460)
        self.adm_lbl.pack(anchor='w', pady=(4, 0))
        self.web_lbl = tk.Label(f, text='', fg='#555', justify='left', wraplength=460); self.web_lbl.pack(anchor='w', pady=(6, 0))
        self.notice = None
        self.prev = 'idle'
        self.root.after(150, self.poll)

    def set_slow(self, v):
        self.ctrl.set(slow=float(v)); self.ctrl.save_settings()

    def set_mode(self):
        self.ctrl.set(mode=self.mode_var.get()); self.ctrl.save_settings()

    def start(self):
        ok, msg = self.ctrl.start(START_DELAY, mode=self.mode_var.get())
        if not ok:
            messagebox.showwarning(APP_TITLE, msg)

    def test(self):
        ok, msg = self.ctrl.start(5, test=True, mode=self.mode_var.get())
        if not ok:
            messagebox.showwarning(APP_TITLE, msg)

    def open_dir(self):
        os.makedirs(self.ctrl.root_dir, exist_ok=True); os.startfile(self.ctrl.root_dir)

    def pick_dir(self):
        d = filedialog.askdirectory(initialdir=self.ctrl.root_dir)
        if d:
            self.ctrl.set(root_dir=d)

    def show_notice(self, sec, test):
        if self.notice is None:
            n = tk.Toplevel(self.root)
            n.overrideredirect(True); n.attributes('-topmost', True)
            n.configure(bg='#FFE400')
            self.n_lbl = tk.Label(n, bg='#FFE400', fg='#111', font=('Malgun Gothic', 16, 'bold'), padx=24, pady=14, justify='center')
            self.n_lbl.pack()
            self.notice = n
        job = self.ctrl.job
        what = '화면을 분석합니다' if test else ('잠금 상태를 정리합니다' if job == 'lock' else '스크린샷을 반복해서 찍습니다')
        self.n_lbl.config(text=f'[{JOBS[job]}] {max(0, int(sec + 0.99))}초 뒤에 {what}\n{GUIDE[job]}\n멈추기: F8')
        self.notice.update_idletasks()
        w = self.notice.winfo_width(); sw = self.notice.winfo_screenwidth()
        self.notice.geometry(f'+{(sw - w) // 2}+40')

    def hide_notice(self):
        if self.notice is not None:
            self.notice.destroy(); self.notice = None

    def poll(self):
        st = self.ctrl.status()
        s = st['state']
        self.dir_lbl.config(text='저장 폴더: ' + self.ctrl.root_dir)
        names = {'idle': '대기', 'countdown': '곧 시작', 'running': '진행 중', 'done': '완료', 'stopped': '중지됨', 'error': '오류'}
        self.st_lbl.config(text=f'[{names.get(s, s)}] {st["msg"]}', fg='#c00' if s == 'error' else '#111')
        if s == 'countdown':
            if self.prev != 'countdown':
                self.root.withdraw()            # 창이 게임 화면을 가리지 않게
            self.show_notice(st['remain'], st['test'])
        else:
            self.hide_notice()
        if s in ('done', 'stopped', 'error') and self.prev in ('countdown', 'running'):
            self.root.deiconify(); self.root.lift(); self.root.bell()
            if st['test'] and s == 'done' and self.ctrl.debug_path:
                try:
                    os.startfile(self.ctrl.debug_path)
                except Exception:
                    pass
        if self.mode_var.get() != st['mode']:      # 웹페이지에서 모드를 바꿔 시작한 경우
            self.mode_var.set(st['mode'])
        self.prev = s
        self.root.after(150, self.poll)


def main():
    ctrl = Ctrl()
    os.makedirs(ctrl.root_dir, exist_ok=True)
    Handler.ctrl = ctrl
    app = App(ctrl)
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        app.web_lbl.config(text=f'웹페이지 연결 대기 중: http://127.0.0.1:{PORT}  (이 창을 켜 둔 채 사이트의 "시작"을 눌러도 됩니다)')
    except OSError as e:
        log_error(f'웹 연결 열기 실패: {e}')
        app.web_lbl.config(text=f'웹 연결을 열지 못했습니다 (포트 {PORT} 사용 중?): {e}\n도우미가 이미 켜져 있는지 작업 표시줄을 확인하세요. 이 창의 버튼으로는 촬영할 수 있습니다.', fg='#c00')
    app.root.mainloop()


if __name__ == '__main__':
    main()
