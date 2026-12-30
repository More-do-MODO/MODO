# 숫자, 단위, 영어를 자연스럽게 읽을 수 있게 한글로 바꿔 주는 파일
import re  # 글자에서 숫자를 찾는 도구

DIGITS = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"]  # 숫자 하나하나의 이름
ONES = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉"]  # 개수를 셀 때 쓰는 이름
TENS = ["", "열", "스물", "서른", "마흔", "쉰", "예순", "일흔", "여든", "아흔"]  # 개수를 셀 때 쓰는 열 단위 이름
COUNT_UNITS = ("개", "시간", "번째", "명", "가지", "살", "시")  # "한 개, 두 시간"처럼 세는 단위
UNITS = {"kg": "킬로그램", "g": "그램", "%": "퍼센트", "cm": "센티미터", "mm": "밀리미터", "dB": "데시벨", "Hz": "헤르츠"}  # 영어 단위를 한글로 바꾸는 표
WORDS = {"MODO": "모도"}  # 따로 정해 둔 발음 (발음 오류를 찾으면 여기에 추가하기)
LETTERS = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 제트".split()))  # 알파벳 이름


def number(n):  # 숫자를 "삼만 구천"처럼 바꾸는 기능
    if n == 0:  # 0이면
        return "영"  # 영이라고 읽기
    parts = []  # 만 단위로 나눈 말을 담는 곳
    for unit in ["", "만", "억", "조"]:  # 작은 단위부터 반복하기
        n, four = divmod(n, 10000)  # 네 자리씩 떼어내기
        text = ""  # 네 자리를 읽은 말
        for name, size in [("천", 1000), ("백", 100), ("십", 10), ("", 1)]:  # 천, 백, 십, 일 차례로
            digit = four // size % 10  # 그 자리 숫자
            if digit:  # 0이 아니면
                text += ("" if digit == 1 and name else DIGITS[digit]) + name  # "일백"이 아니라 "백"으로 읽기
        if four:  # 읽을 숫자가 있으면
            parts.append("만" if text == "일" and unit == "만" else text + unit)  # "일만"이 아니라 "만"으로 읽기
    return " ".join(reversed(parts))  # 큰 단위부터 이어 붙이기


def count(n):  # 개수를 "세 개"의 "세"처럼 바꾸는 기능
    if n == 20:  # 20이면
        return "스무"  # 스물이 아니라 스무로 읽기
    return TENS[n // 10] + ONES[n % 10] if 0 < n < 100 else number(n)  # 100부터는 보통 숫자로 읽기


def one(found):  # 찾은 숫자 하나를 바꾸는 기능
    digits, decimal, space, unit = found.groups()  # 숫자, 소수점 아래, 띄어쓰기, 단위로 나누기
    n = int(digits.replace(",", ""))  # 쉼표를 빼고 숫자로 바꾸기
    unit = unit or ""  # 단위가 없으면 비우기
    if decimal:  # 소수면
        return number(n) + " 점 " + "".join("영" if d == "0" else DIGITS[int(d)] for d in decimal) + (" " if unit in UNITS else space) + UNITS.get(unit, unit)  # "사 점 팔"처럼 읽기
    if unit in UNITS:  # 영어 단위면
        return number(n) + " " + UNITS[unit]  # 한글 단위로 읽기
    if unit.startswith(COUNT_UNITS):  # 세는 단위면
        return ("첫" if n == 1 and unit.startswith("번째") else count(n)) + " " + unit  # "세 개", "첫 번째"처럼 읽기
    return number(n) + (" " if unit.startswith("원") else space) + unit  # 나머지는 보통 숫자로 읽기


def readable(text):  # 글 전체를 읽기 좋게 바꾸는 기능
    for word, sound in WORDS.items():  # 따로 정해 둔 발음마다
        text = text.replace(word, sound)  # 바꾸기
    text = re.sub(r"(\d[\d,]*)(?:\.(\d+))?(\s*)(kg|cm|mm|dB|Hz|g(?![a-zA-Z])|%|[가-힣]+)?", one, text)  # 숫자와 단위 바꾸기
    return re.sub(r"(?<![A-Za-z])[A-Z]{1,5}(?![A-Za-z])", lambda m: "".join(LETTERS[c] for c in m.group()), text)  # 대문자 줄임말을 한 글자씩 읽기
