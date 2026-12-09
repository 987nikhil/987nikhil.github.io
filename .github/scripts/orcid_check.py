"""Compare the public ORCID record with publications/index.html.

Prints a Markdown list of works that are on ORCID but not on the page (matched by DOI, or by title when ORCID has
no DOI) and writes it to the file given as the first argument. Exits 0 in both cases; the workflow decides what to do.
Standard library only.
"""
import json, re, sys, html, urllib.request
from pathlib import Path

ORCID = "0000-0002-6940-8878"
ROOT = Path(__file__).resolve().parents[2]


def norm_title(t):
    return re.sub(r"[^a-z0-9]+", " ", html.unescape(re.sub(r"<[^>]+>", "", t)).lower()).strip()


def orcid_works():
    req = urllib.request.Request(f"https://pub.orcid.org/v3.0/{ORCID}/works",
                                 headers={"Accept": "application/json", "User-Agent": "site-orcid-check"})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.load(r)
    out = []
    for g in data.get("group", []):
        s = g["work-summary"][0]
        title = ((s.get("title") or {}).get("title") or {}).get("value", "")
        dois = [e["external-id-value"].lower().strip() for e in (s.get("external-ids") or {}).get("external-id", [])
                if e.get("external-id-type") == "doi"]
        date = s.get("publication-date") or {}
        year = (date.get("year") or {}).get("value", "")
        journal = (s.get("journal-title") or {}).get("value", "")
        out.append({"title": title, "dois": dois, "year": year, "journal": journal, "type": s.get("type", "")})
    return out


def page_index():
    text = (ROOT / "publications/index.html").read_text(encoding="utf-8")
    dois = {m.lower() for m in re.findall(r"doi\.org/(10\.[^\"'<>\s]+)", text)}
    dois |= {m.lower() for m in re.findall(r"doi\s*=\s*\{(10\.[^}]+)\}", text)}
    titles = {norm_title(t) for t in re.findall(r'<p class="title">(.*?)</p>', text, flags=re.S)}
    return dois, titles


def main():
    works = orcid_works()
    dois, titles = page_index()
    missing = [w for w in works
               if not (any(d in dois for d in w["dois"]) or norm_title(w["title"]) in titles)]
    lines = []
    for w in missing:
        doi = f" · https://doi.org/{w['dois'][0]}" if w["dois"] else ""
        lines.append(f"- **{w['title']}** ({w['year'] or 'n.d.'}{', ' + w['journal'] if w['journal'] else ''}){doi}")
    report = "\n".join(lines)
    print(f"{len(works)} works on ORCID, {len(missing)} not on the publications page")
    if report:
        print(report)
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(report, encoding="utf-8")


if __name__ == "__main__":
    main()
