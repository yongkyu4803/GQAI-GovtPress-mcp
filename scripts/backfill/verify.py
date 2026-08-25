"""백필 표본 검증 — DB 행의 source_url 을 실제로 열어 제목이 일치하는지 확인한다."""
import re,ssl,gzip,json,sys,html as H,urllib.request,http.cookiejar,time
CTX=ssl.create_default_context(); CTX.check_hostname=False; CTX.verify_mode=ssl.CERT_NONE
UA={"User-Agent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/122.0 Safari/537.36",
    "Accept":"text/html,application/xhtml+xml,*/*;q=0.8","Accept-Language":"ko-KR,ko;q=0.9","Accept-Encoding":"gzip"}
JAR=http.cookiejar.CookieJar()
OP=urllib.request.build_opener(urllib.request.HTTPSHandler(context=CTX),urllib.request.HTTPCookieProcessor(JAR))
def get(u,extra=None,tries=3,t=40):
    h=dict(UA); h.update(extra or {})
    for _ in range(tries):
        try:
            r=OP.open(urllib.request.Request(u,headers=h),timeout=t); raw=r.read()
            if r.headers.get("Content-Encoding")=="gzip": raw=gzip.decompress(raw)
            for e in ("utf-8","euc-kr","cp949"):
                try: return raw.decode(e)
                except Exception: pass
            return raw.decode("utf-8","replace")
        except Exception as e: err=e
    return None
def norm(s): return re.sub(r"[^0-9a-z가-힣]","",H.unescape(s or "").lower())
rows=json.load(open(sys.argv[1]))
ok=bad=miss=0
for r in rows:
    extra={"Referer":"https://www.molit.go.kr/portal.do"} if "molit" in r["source_url"] else None
    if r["agency_code"]=="molit": get("https://www.molit.go.kr/portal.do")
    b=get(r["source_url"],extra)
    if b is None:
        print(f"  ? {r['agency_code']:6} 페이지 못 받음  {r['source_url']}"); miss+=1; continue
    text=norm(re.sub(r"<[^>]+>"," ",b))
    key=norm(r["title"])[:24]
    if key and key in text:
        ok+=1; print(f"  ✓ {r['agency_code']:6} {r['published_on']}  {r['title'][:34]}")
    else:
        bad+=1; print(f"  ✗ {r['agency_code']:6} {r['published_on']}  제목 불일치  {r['title'][:34]}  {r['source_url']}")
    time.sleep(1.2)
print(f"\n일치 {ok} · 불일치 {bad} · 미수신 {miss} / 총 {len(rows)}")
