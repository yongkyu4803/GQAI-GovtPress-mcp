"""수집분에 통합 뷰의 dedup 규칙(PLAN §3-2)을 그대로 적용해 병합 영향을 미리 계산한다.

규칙: title_key = 소문자 후 [^0-9a-z가-힣] 제거
      (agency_code, title_key) 파티션, published_on 오름차순
      직전 행과 간격 > 1일이면 새 island → island 당 1행만 남는다
"""
import json,re,sys,glob,datetime,collections

def title_key(t):
    return re.sub(r"[^0-9a-z가-힣]","",(t or "").lower())

def islands(dates):
    """정렬된 날짜 목록을 ±1일 규칙으로 island 분할"""
    out=[]; cur=[dates[0]]
    for d in dates[1:]:
        gap=(datetime.date.fromisoformat(d)-datetime.date.fromisoformat(cur[-1])).days
        if gap>1: out.append(cur); cur=[d]
        else: cur.append(d)
    out.append(cur); return out

data={}
for f in glob.glob("bf_2025-10*.json"):
    for code,items in json.load(open(f)).items():
        data.setdefault(code,[]).extend(items)
# 링크 기준 중복 제거
for c in data: data[c]=list({i["link"] or i["id"]: i for i in data[c]}.values())

total=sum(len(v) for v in data.values())
print(f"■ 수집 원본: {len(data)}개 기관 · {total:,}건\n")
print(f"{'기관':<7}{'수집':>6}{'뷰 노출':>8}{'병합소실':>9}")
grand_in=grand_out=0
casualties=[]
for code in sorted(data):
    items=data[code]
    g=collections.defaultdict(list)
    for it in items: g[title_key(it["title"])].append(it)
    kept=0
    for k,rows in g.items():
        ds=sorted(r["date"] for r in rows)
        n=len(islands(ds))
        kept+=n
        if n<len(rows):
            casualties.append((code,rows[0]["title"][:52],len(rows),n,ds))
    grand_in+=len(items); grand_out+=kept
    print(f"{code:<7}{len(items):>6}{kept:>8}{len(items)-kept:>9}")
print(f"{'합계':<6}{grand_in:>6}{grand_out:>8}{grand_in-grand_out:>9}   ({(grand_in-grand_out)/max(grand_in,1)*100:.1f}% 병합)")
if casualties:
    print(f"\n■ 병합되는 사례 {len(casualties)}건 (같은 기관·같은 제목이 ±1일 내)")
    for c,t,a,b,ds in casualties[:12]:
        print(f"   [{c}] {a}건→{b}건  {ds}  {t}")
else:
    print("\n■ 병합으로 사라지는 행 없음")
