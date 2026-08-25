"""수집분을 govt_press_releases 에 적재한다. 같은 달을 다시 돌려도 안전하도록 id 를 결정적으로 만든다.

id 형식은 기존 파이프라인과 같은 `{기관}-{UTC 타임스탬프}-{12자리}` 를 쓰되, 꼬리를
난수 대신 source_url 의 md5 앞 12자리로 둔다. 그래야 재실행이 PK 충돌로 걸러진다
(기존 행은 난수 꼬리라 이 규칙 밖이며, 이미 넣은 2025-10 은 다시 넣지 않는다).
"""
import json, sys, glob, hashlib, datetime, urllib.request, os, re

BASE = "https://rxwztfdnragffxbmlscf.supabase.co"
KEY = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".svc")).read().strip()
NAME = {"fsc":"금융위원회","fss":"금융감독원","ftc":"공정거래위원회","kca":"한국소비자원",
        "mcst":"문화체육관광부","moef":"기획재정부","mohw":"보건복지부","mois":"행정안전부",
        "molit":"국토교통부","motie":"산업통상자원부","msit":"과학기술정보통신부","mss":"중소벤처기업부"}
# 파일 안의 키는 '수집 경로' 이름이다. 기관 코드와 data_source 로 각각 옮긴다.
ALIAS = {"kkr-molit": ("molit", "korea.kr"),   # 정책브리핑 보완분
         "fss-board": ("fss", "html")}         # 금감원 게시판 (openAPI 할당량 우회)
SRC = {"fss": "api"}         # 그 외 기관은 게시판(html)

def rows_from(files):
    out = {}
    for f in files:
        for code, items in json.load(open(f)).items():
            code, src = ALIAS.get(code, (code, SRC.get(code, "html")))
            for it in items:
                url = (it.get("link") or "").strip()
                if not url or not it.get("title") or not it.get("date"): continue
                pub = datetime.datetime.fromisoformat(it["date"]) - datetime.timedelta(hours=9)
                rid = f"{code}-{pub.strftime('%Y%m%d%H%M%S')}-{hashlib.md5(url.encode()).hexdigest()[:12]}"
                out[rid] = {"id": rid, "agency_code": code, "agency_name": NAME[code],
                            "title": it["title"][:500], "published_at": pub.strftime("%Y-%m-%dT%H:%M:%S+00:00"),
                            "source_url": url, "collected_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                            "data_source": src}
    return list(out.values())

def existing_keys(lo, hi):
    """이미 뷰에 있는 (기관, 날짜, 정규화 제목) 집합.

    기존 파이프라인이 넣은 행은 id 꼬리가 난수라 결정적 id 규칙으로 걸러지지 않는다.
    이미 있는 자료를 다시 넣으면 원본 테이블에만 중복이 쌓이므로(뷰는 ±1일 규칙으로 가려준다)
    적재 전에 제목 기준으로 한 번 더 거른다."""
    keys, step = set(), 1000
    off = 0
    while True:
        u = (f"{BASE}/rest/v1/press_releases_unified?select=agency_code,published_on,title"
             f"&published_on=gte.{lo}&published_on=lte.{hi}&limit={step}&offset={off}")
        req = urllib.request.Request(u, headers={"apikey": KEY, "Authorization": f"Bearer {KEY}"})
        rows = json.load(urllib.request.urlopen(req, timeout=60))
        for r in rows:
            keys.add((r["agency_code"], r["published_on"], re.sub(r"[^0-9a-z가-힣]", "", r["title"].lower())))
        if len(rows) < step: break
        off += step
    return keys

def post(rows):
    req = urllib.request.Request(f"{BASE}/rest/v1/govt_press_releases?on_conflict=id",
        data=json.dumps(rows, ensure_ascii=False).encode(), method="POST",
        headers={"apikey": KEY, "Authorization": f"Bearer {KEY}", "Content-Type": "application/json",
                 "Prefer": "resolution=ignore-duplicates,return=minimal"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.status

if __name__ == "__main__":
    files = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry" in sys.argv
    rows = rows_from(files)
    if "--skip-existing" in sys.argv and rows:
        kst = [ (r, (datetime.datetime.fromisoformat(r["published_at"]) + datetime.timedelta(hours=9)).date().isoformat()) for r in rows ]
        lo, hi = min(d for _, d in kst), max(d for _, d in kst)
        have = existing_keys(lo, hi)
        before = len(rows)
        rows = [r for r, d in kst
                if (r["agency_code"], d, re.sub(r"[^0-9a-z가-힣]", "", r["title"].lower())) not in have]
        print(f"이미 있는 {before - len(rows)}건 제외")
    dates = sorted({r["published_at"][:10] for r in rows})
    print(f"적재 대상 {len(rows)}건 · {len(dates)}일 · {dates[0]}~{dates[-1]}" if rows else "대상 없음")
    if dry or not rows: sys.exit(0)
    for i in range(0, len(rows), 200):
        chunk = rows[i:i+200]
        print(f"  {i+1}~{i+len(chunk)} → HTTP {post(chunk)}", flush=True)
    print("적재 완료")
