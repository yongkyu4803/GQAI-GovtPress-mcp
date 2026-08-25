"""2025년 백필 수집기 — 월 단위, 쓰기 없음.

직전 세션의 backfill.py 는 기관별 시작 페이지를 상수로 박아 두어 한 달(2025-10)에만
맞았다. 여기서는 게시판의 '페이지 번호가 커질수록 날짜가 오래된다'는 단조성을 이용해
대상 월을 이진 탐색으로 찾으므로 어떤 달이든 같은 코드로 돈다.
"""
import re, ssl, json, gzip, sys, time, html as H
import urllib.request, urllib.parse, http.cookiejar, datetime

CTX = ssl.create_default_context(); CTX.check_hostname = False; CTX.verify_mode = ssl.CERT_NONE
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/122.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ko-KR,ko;q=0.9", "Accept-Encoding": "gzip"}
JAR = http.cookiejar.CookieJar()
OP = urllib.request.build_opener(urllib.request.HTTPSHandler(context=CTX),
                                 urllib.request.HTTPCookieProcessor(JAR))

def get(u, extra=None, tries=3, t=40):
    h = dict(UA); h.update(extra or {})
    for i in range(tries):
        try:
            r = OP.open(urllib.request.Request(u, headers=h), timeout=t); raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip": raw = gzip.decompress(raw)
            for e in ("utf-8", "euc-kr", "cp949"):
                try: return raw.decode(e)
                except Exception: pass
            return raw.decode("utf-8", "replace")
        except Exception:
            time.sleep(1.5 * (i + 1))
    return None

def clean(s): return re.sub(r"\s+", " ", H.unescape(re.sub(r"<[^>]+>", "", s or ""))).strip()
def norm_date(s):
    m = re.search(r"(20\d{2})[.\-/]\s?(\d{1,2})[.\-/]\s?(\d{1,2})", s or "")
    return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else None

def mk(pat_id, pat_date, pat_title, link_fn, dept_pat=None):
    def item(blk):
        mi = re.search(pat_id, blk); md = re.search(pat_date, blk); mt = re.search(pat_title, blk, re.S)
        if not (mi and md and mt): return None
        d = norm_date(md.group(1)); t = clean(mt.group(1))
        if not d or not t: return None
        dep = clean(re.search(dept_pat, blk, re.S).group(1)) if dept_pat and re.search(dept_pat, blk, re.S) else None
        return {"id": mi.group(1), "date": d, "title": t, "link": link_fn(mi.group(1)), "department": dep or None}
    return item

AG = {
"ftc":  dict(url=lambda p: f"https://www.ftc.go.kr/www/selectBbsNttList.do?bordCd=3&key=12&pageIndex={p}",
    row=r"<tr[ >]", item=mk(r"nttSn=(\d+)", r"(20\d{2}-\d{2}-\d{2})", r'class="p-table__text">(.*?)</span>',
      lambda i: f"https://www.ftc.go.kr/www/selectBbsNttView.do?key=12&bordCd=3&nttSn={i}", r"<td>([^<]{2,20}(?:과|팀|국|관))</td>")),
"fsc":  dict(url=lambda p: f"https://www.fsc.go.kr/no010101?curPage={p}",
    row=r"<li[ >]|<tr[ >]", item=mk(r"/no010101/(\d+)", r"(20\d{2}-\d{2}-\d{2})", r"<a[^>]*>(.*?)</a>",
      lambda i: f"https://www.fsc.go.kr/no010101/{i}")),
"moef": dict(url=lambda p: f"https://www.moef.go.kr/nw/nes/nesdta.do?bbsId=MOSFBBS_000000000028&menuNo=4010100&pageIndex={p}",
    row=r"<li[ >]", item=mk(r"fn_egov_select\('([^']+)'\)", r"(20\d{2}\.\d{2}\.\d{2})", r"<a[^>]*>(.*?)</a>",
      lambda i: f"https://www.moef.go.kr/nw/nes/detailNesDtaView.do?searchBbsId=MOSFBBS_000000000028&menuNo=4010100&searchNttId={i}")),
"molit":dict(url=lambda p: f"https://www.molit.go.kr/USR/NEWS/m_71/lst.jsp?lcmspage={p}",
    headers={"Referer": "https://www.molit.go.kr/portal.do"},
    row=r"<tr[ >]", item=mk(r'dtl\.jsp\?[^"\']*id=(\d{6,})', r'class="bd_date">\s*(20\d{2}-\d{2}-\d{2})', r'class="bd_title">\s*<a[^>]*>(.*?)</a>',
      lambda i: f"https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?lcmspage=1&id={i}", r'class="bd_field">([^<]*)<')),
"motie":dict(url=lambda p: f"https://www.motir.go.kr/kor/article/ATCL3f49a5a8c?pageIndex={p}",
    row=r"<tr[ >]", item=mk(r"article\.view\('(\d+)'\)", r"(20\d{2}-\d{2}-\d{2})", r"<a[^>]*>\s*<i>(.*?)</i>",
      lambda i: f"https://www.motir.go.kr/kor/article/ATCL3f49a5a8c/{i}/view", r"<td><i>([^<]*)</i></td>")),
"mois": dict(url=lambda p: f"https://www.mois.go.kr/frt/bbs/type010/commonSelectBoardList.do?bbsId=BBSMSTR_000000000008&pageIndex={p}",
    row=r"<tr[ >]", item=mk(r"nttId=(\d+)", r"(20\d{2}\.\d{2}\.\d{2})", r"<a[^>]*>(.*?)</a>",
      lambda i: f"https://www.mois.go.kr/frt/bbs/type010/commonSelectBoardArticle.do?bbsId=BBSMSTR_000000000008&nttId={i}")),
"mohw": dict(url=lambda p: f"https://www.mohw.go.kr/board.es?mid=a10503010100&bid=0027&nPage={p}",
    row=r"<li[ >]|<tr[ >]", item=mk(r"list_no=(\d+)", r"(20\d{2}-\d{2}-\d{2})", r"<a[^>]*>(.*?)</a>",
      lambda i: f"https://www.mohw.go.kr/board.es?mid=a10503010100&bid=0027&act=view&list_no={i}")),
"mcst": dict(url=lambda p: f"https://www.mcst.go.kr/web/s_notice/press/pressList.jsp?pMenuCD=0302000000&pCurrentPage={p}",
    row=r"<tr[ >]", item=mk(r"pSeq=(\d+)", r"(20\d{2}\.\d{2}\.\d{2})", r"<a[^>]*>(.*?)</a>",
      lambda i: f"http://www.mcst.go.kr/web/s_notice/press/pressView.jsp?pMenuCD=0302000000&pSeq={i}")),
"mss":  dict(url=lambda p: f"https://www.mss.go.kr/site/smba/ex/bbs/List.do?cbIdx=86&pageIndex={p}",
    row=r"<tr[ >]", item=mk(r"bcIdx=(\d+)", r"(20\d{2}\.\d{2}\.\d{2})", r"<a[^>]*>(.*?)</a>",
      lambda i: f"https://www.mss.go.kr/site/smba/ex/bbs/View.do?cbIdx=86&bcIdx={i}")),
"fss-board": dict(url=lambda p: f"https://www.fss.or.kr/fss/bbs/B0000188/list.do?menuNo=200218&pageIndex={p}",
    row=r"<tr[ >]", item=mk(r"nttId=(\d+)", r"(20\d{2}-\d{2}-\d{2})", r'class="title"><a[^>]*>(.*?)</a>',
      lambda i: f"https://www.fss.or.kr/fss/bbs/B0000188/view.do?nttId={i}&menuNo=200218",
      r"<td>([^<]{2,20}(?:국|부|팀|실|원))</td>")),
"kca":  dict(url=lambda p: f"https://www.kca.go.kr/home/sub.do?menukey=4002&page={p}",
    row=r"<tr[ >]", item=mk(r"(?:[?&]|&amp;)no=(\d{6,})", r'class="b_date">\s*(20\d{2}-\d{2}-\d{2})', r'class="title"[^>]*>(.*?)</a>',
      lambda i: f"https://www.kca.go.kr/home/sub.do?menukey=4002&mode=view&no={i}")),
}

# ── 과기부: 목록을 인라인 JS 로 그린다 ────────────────────────────────────
def msit_rows(p):
    b = get(f"https://www.msit.go.kr/bbs/list.do?sCode=user&mPid=208&mId=307&pageIndex={p}", tries=3)
    if b is None: return None
    def col(c):
        out = {}
        for idx, val in re.findall(r"\$\('#td_'\+'" + c + r"'\+'_(\d+)'\)\.html\('((?:[^'\\]|\\.)*)'\)", b):
            if val: out[int(idx)] = val
        return out
    dates = col("REG_DT"); depts = col("CHRG_DEPT_NM"); titles = {}
    for m in re.finditer(r"sHtml\+= unescape\('((?:[^'\\]|\\.)*)'\);\s*sHtml\+= newHtml;([\s\S]{0,400}?)td_'\+'NTT_SJ'\+'_(\d+)'", b):
        t = urllib.parse.unquote(m.group(1)).replace("\\'", "'")
        titles[int(m.group(3))] = H.unescape(re.sub(r"<[^>]+>", "", t)).strip()
    ids = []
    for m in re.finditer(r'onclick="fn_detail\((\d+)\);"', b):
        if m.group(1) not in ids: ids.append(m.group(1))
    rows = []
    for i in sorted(titles):
        d = dates.get(i)
        if not d or i >= len(ids): continue
        dt = norm_date(d)
        if not dt: continue
        rows.append({"id": ids[i], "date": dt, "title": titles[i], "department": depts.get(i) or None,
                     "link": f"https://www.msit.go.kr/bbs/view.do?sCode=user&bbsSeqNo=94&nttSeqNo={ids[i]}"})
    return rows

def html_rows(code, p):
    if code == "msit": return msit_rows(p)
    cfg = AG[code]
    if code == "molit": get("https://www.molit.go.kr/portal.do")
    b = get(cfg["url"](p), cfg.get("headers"), tries=3)
    if b is None: return None
    rows = [cfg["item"](blk) for blk in re.split(cfg["row"], b)]
    return [r for r in rows if r]

# ── 페이지 이진 탐색 ────────────────────────────────────────────────────
def scrape(code, lo, hi, hi_page=400, log=print):
    """[lo,hi] 를 담은 페이지 구간을 이진 탐색으로 찾고, 앞뒤로 훑어 전부 모은다."""
    EMPTY = "0000-00-00"   # 목록 끝을 지난 빈 쪽 — 어떤 날짜보다도 오래된 것으로 본다
    cache = {}
    def rows(p):
        if p not in cache:
            r = html_rows(code, p); cache[p] = r
            time.sleep(0.7)
        return cache[p]
    def newest(p):
        """페이지의 가장 최신 날짜. 응답 실패면 None, 목록 끝을 지난 빈 쪽이면 EMPTY.

        빈 쪽을 실패와 똑같이 다루면 게시판 끝을 넘겨 찍은 첫 탐색에서 그대로 포기해
        버린다(국토부·소비자원이 이 때문에 0건으로 나왔다). 빈 쪽은 '여기는 이미 끝'
        이라는 뜻이므로 더 앞쪽(작은 번호) 을 보라는 신호로 쓴다."""
        r = rows(p)
        if r is None: return None
        return max(x["date"] for x in r) if r else EMPTY

    # 1) newest(p) <= hi 가 되는 가장 작은 p 를 찾는다 (날짜는 p 에 대해 단조 감소)
    lo_p, hi_p, found = 1, hi_page, None
    while lo_p <= hi_p:
        mid = (lo_p + hi_p) // 2
        n = newest(mid)
        if n is None:                      # 실패/빈 쪽 → 이웃으로 한 칸 비켜서 재시도
            alt = None
            for d in (1, -1, 2, -2):
                if 1 <= mid + d <= hi_page:
                    n = newest(mid + d)
                    if n is not None: alt = mid + d; break
            if n is None: break
            mid = alt
        if n <= hi: found = mid; hi_p = mid - 1
        else: lo_p = mid + 1
    if found is None:
        return [], "구간 없음(게시판 보존 한계 추정)", []

    # 2) found 에서 뒤(오래된 쪽)로 훑되, lo 보다 오래된 구역에 확실히 들어서면 멈춘다
    out, fails, p, past = {}, [], found, 0
    while p <= hi_page and past < 3:
        r = rows(p)
        if r is None: fails.append(p); p += 1; continue
        for x in r:
            if lo <= x["date"] <= hi: out[x["link"]] = x
        # 빈 쪽도 '구간을 지났다' 로 센다 — 그러지 않으면 게시판 끝에서 멈추지 못한다
        past = past + 1 if (not r or max(x["date"] for x in r) < lo) else 0
        p += 1
    # 3) 앞(최신 쪽)으로도 한두 쪽 — 경계 페이지가 걸쳐 있을 수 있다
    for p in (found - 1, found - 2):
        if p >= 1:
            r = rows(p)
            if r:
                for x in r:
                    if lo <= x["date"] <= hi: out[x["link"]] = x
    seen = [d for p_, r in cache.items() if r for d in [max(x["date"] for x in r), min(x["date"] for x in r)]]
    bracketed = bool(seen) and max(seen) > hi and min(seen) < lo
    note = "구간확정" if bracketed else "⚠ 구간미확정"
    if fails: note += f" (조회실패 {len(fails)}쪽)"
    return list(out.values()), note, fails

# ── 금감원: openAPI 기간 조회 ───────────────────────────────────────────
# 이 API 는 **하루 30회** 조회 제한이 있고, 초과하면 오류가 아니라 resultCode 033 과 함께
# 빈 목록을 돌려준다. 주 단위로 쪼개 요청하던 초기 구현은 6개월치를 받는 동안 할당량을
# 소진했고, 그 뒤 두 달이 조용히 0건으로 기록됐다. 월 1회 요청으로 줄이고, 할당량 소진은
# 0건이 아니라 예외로 드러낸다.
class FssQuota(Exception): pass

def fss(lo, hi):
    u = ("https://www.fss.or.kr/fss/kr/openApi/api/bodoInfo.jsp?apiType=json"
         f"&startDate={lo}&endDate={hi}&authKey=bccb7c80442a9d438ab5320ca9d9666e")
    raw = None
    for _ in range(4):
        try:
            r = OP.open(urllib.request.Request(u, headers=UA), timeout=90); raw = r.read(); break
        except Exception: time.sleep(2)
    if raw is None:
        raise RuntimeError("금감원 API 응답 없음")
    txt = None
    for enc in ("cp949", "euc-kr", "utf-8"):
        try: txt = raw.decode(enc); break
        except Exception: pass
    d = json.loads(txt)
    res = d.get("reponse") or d.get("response") or {}
    if str(res.get("resultCode")) == "033":
        raise FssQuota(res.get("resultMsg") or "하루 조회 한도 초과")
    out = []
    for it in res.get("result") or []:
        dt = norm_date(it.get("regDate", ""))
        if not dt or not (lo <= dt <= hi): continue
        out.append({"id": str(it.get("contentId")), "date": dt, "title": clean(it.get("subject", "")),
                    "link": (it.get("originUrl") or "").rstrip("&"),
                    "department": clean(it.get("publishOrg") or "") or None})
    return list({x["link"] or x["id"]: x for x in out}.values())

# ── korea.kr: 국토부 게시판 보존 한계(2025-09-14) 이전 구간 보완 ─────────
# korea.kr 는 기관 필터(repCode)를 지원한다. 날짜별로 훑으면 한 달에 200회 넘게 요청하게
# 되지만, 기관을 지정하고 기간을 월 단위로 주면 4~5회로 끝난다.
KKR_CODE = {"국토교통부": "A00006"}

def korea_kr(agency_ko, lo, hi):
    """정책브리핑에서 특정 기관 자료만 추린다.

    목록 항목 구조: <li><a href=".../pressReleaseView.do?newsId=..">
                      <strong>제목</strong><span class="lead">본문</span>
                      <span class="source"><span>날짜</span><span>기관</span></span>
    기관 판정을 블록 문자열 포함으로 하면 외청(새만금개발청 등)이 딸려 들어오므로
    source 블록의 기관명이 정확히 일치할 때만 취한다."""
    code = KKR_CODE[agency_ko]
    out = {}
    for page in range(1, 40):
        u = ("https://www.korea.kr/briefing/pressReleaseList.do"
             f"?startDate={lo}&endDate={hi}&repCodeType={code[0]}&repCode={code}&pageIndex={page}")
        b = get(u, tries=3)
        if b is None: break
        new_on_page = 0
        for blk in re.split(r"<li>", b):
            mid = re.search(r"pressReleaseView\.do\?newsId=(\d+)", blk)
            if not mid: continue
            msrc = re.search(r'class="source">(.{0,400})', blk, re.S)
            if not msrc: continue
            spans = [clean(x) for x in re.findall(r"<span>(.*?)</span>", msrc.group(1), re.S)]
            if agency_ko not in spans: continue
            d = norm_date(spans[0]) if spans else None
            if not d or not (lo <= d <= hi): continue
            mt = re.search(r"<strong>(.*?)</strong>", blk, re.S)
            t = clean(mt.group(1)) if mt else None
            if not t: continue
            link = f"https://www.korea.kr/briefing/pressReleaseView.do?newsId={mid.group(1)}"
            if link in out: continue
            out[link] = {"id": mid.group(1), "date": d, "title": t, "link": link, "department": None}
            new_on_page += 1
        if new_on_page == 0: break
        time.sleep(0.5)
    return list(out.values())

if __name__ == "__main__":
    LO, HI = sys.argv[1], sys.argv[2]
    only = sys.argv[3] if len(sys.argv) > 3 else None
    res = {}
    codes = [only] if only else ["fss", "msit"] + list(AG)
    for code in codes:
        t0 = time.time()
        if code == "fss":
            try:
                r = fss(LO, HI); note = "기간지정 API"
            except FssQuota as e:
                print(f"  {code:<9}   —  ⚠ 수집 못 함: {e} (할당량 회복 후 재수집 필요)", flush=True)
                continue
        elif code == "kkr-molit":
            r = korea_kr("국토교통부", LO, HI); note = "korea.kr 보완"
        else:
            r, note, _ = scrape(code, LO, HI)
        res[code] = r
        print(f"  {code:<9}{len(r):>4}건  {note}  ({time.time()-t0:.0f}s)", flush=True)
    suffix = f"_{only}" if only else ""
    path = f"bf_{LO[:7]}{suffix}.json"
    json.dump(res, open(path, "w"), ensure_ascii=False, indent=1)
    print(f"저장 {path} ({sum(len(v) for v in res.values())}건)", flush=True)
