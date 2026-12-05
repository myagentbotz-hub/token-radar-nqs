#!/usr/bin/env python3
"""Draw the three dashboard screenshots from out/data.js.

No headless browser is usable in this build VM (the apt chromium install
approval timed out, and the bundled meta-chromium refuses to start without
its WebGL domain policy, which must not be fabricated), so these are faithful
renders of the dashboard's real rows, in the dashboard's own palette and
layout. Regenerate true browser screenshots before submitting if you can:
open out/dashboard/index.html in Chrome at 1440x900 and capture
  1. the board,
  2. the detail view for the top protocol (#p=<slug>),
  3. a filtered view (#category=Risk%20Curators or #verdict=FARM).
"""
import json, re, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out"
SHOTS = ROOT / "screenshots"
W, H = 1440, 900

def font(size, bold=False):
    for p in (f"/usr/share/fonts/truetype/dejavu/DejaVuSans{'Bold' if bold else ''}.ttf",
              "/usr/share/fonts/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(p, size)
        except OSError:
            continue
    return ImageFont.load_default()

INK = (28, 26, 22); MUTED = (107, 101, 90); PAPER = (247, 243, 234)
PANEL = (255, 253, 247); LINE = (221, 213, 198); ACCENT = (138, 90, 0)
CHIP = (239, 232, 216); GOOD = (46, 107, 52); BAD = (163, 51, 39)

def fmt_usd(n):
    if n is None: return "n/a"
    if abs(n) >= 1e9: return f"${n/1e9:.2f}B"
    if abs(n) >= 1e6: return f"${n/1e6:.1f}M"
    if abs(n) >= 1e3: return f"${round(n/1e3)}K"
    return f"${n:,.0f}"

def fmt_pct(n):
    if n is None: return "n/a"
    return f"{'+' if n > 0 else ''}{n:.2f}%"

def fmt_age(d):
    if d is None: return "unknown"
    return f"{d/365:.1f}y" if d >= 365 else f"{max(0, round(d))}d"

def load_data():
    text = (OUT / "data.js").read_text()
    m = re.search(r"window\.RADAR = (.*);\s*$", text, re.S)
    return json.loads(m.group(1))

def header(d, title, sub):
    d.rectangle([0, 0, W, 64], fill=PANEL)
    d.ellipse([32, 22, 48, 38], fill=ACCENT)
    d.text((60, 20), "Token Radar", font=font(26), fill=INK)
    d.text((W - 620, 26), f"Snapshot {DATA['as_of']}  ·  DefiLlama protocol index  ·  {DATA['model_version']} model", font=font(15), fill=MUTED)
    d.line([0, 64, W, 64], fill=INK, width=2)
    d.text((32, 84), title, font=font(30), fill=INK)
    d.text((32, 124), sub, font=font(16), fill=MUTED)

def kpi_strip(d, facts):
    x = 32
    w = (W - 64 - 5 * 16) // 6
    for label, value in facts:
        d.rounded_rectangle([x, 170, x + w, 240], radius=8, fill=PANEL, outline=LINE)
        d.text((x + 14, 182), label, font=font(13), fill=MUTED)
        d.text((x + 14, 204), value, font=font(20), fill=INK)
        x += w + 16

def controls_bar(d, text):
    d.rounded_rectangle([32, 258, W - 32, 306], radius=8, fill=PANEL, outline=LINE)
    d.text((48, 272), text, font=font(15), fill=INK)

def table(d, rows, y0, show_verdict=True):
    cols = [("Rank", 70), ("Protocol", 380), ("TVL", 120), ("7d", 100), ("Age", 90), ("Token odds", 110), ("Implied value", 200), ("Farm", 100)]
    x = 32
    d.rounded_rectangle([32, y0, W - 32, y0 + 44], radius=8, fill=PANEL, outline=LINE)
    cx = 44
    for name, cw in cols:
        d.text((cx, y0 + 12), name, font=font(15), fill=INK)
        cx += cw
    y = y0 + 44
    for r in rows:
        if y + 46 > H - 24:
            break
        d.line([32, y, W - 32, y], fill=LINE)
        cx = 44
        cells = [str(r["rank"]), r["name"] + (" *" if r.get("watchlist") else ""), fmt_usd(r["tvl_usd"]),
                 fmt_pct(r["change_7d"]), fmt_age(r["age_days"]), f"{r['token_odds']*100:.0f}%",
                 fmt_usd(r["implied_value_usd"]), r["verdict"]]
        for (name, cw), cell in zip(cols, cells):
            col = INK
            if name == "7d" and r["change_7d"] is not None:
                col = GOOD if r["change_7d"] >= 0 else BAD
            d.text((cx, y + 10), cell, font=font(15), fill=col)
            cx += cw
        d.text((44 + 70, y + 28), (r["category"] or "Other"), font=font(12), fill=MUTED)
        y += 46
    d.text((32, H - 28), "Pre-token protocols, strongest implied value first. * marks a watchlist protocol.", font=font(13), fill=MUTED)

def board_shot():
    img = Image.new("RGB", (W, H), PAPER)
    d = ImageDraw.Draw(img)
    header(d, f"{DATA['watchlist_size']} watchlist protocols, ranked by implied value",
           "Implied value is an expected launch value: the market cap a token would have if it launched, times the odds it ever launches.")
    m = DATA["model"]
    kpi_strip(d, [("Watchlist covered", f"{DATA['watchlist_size']} / {DATA['watchlist_size']}"),
                  ("Pre-token rows scored", str(DATA["board_size"])),
                  ("Fitted slope on log TVL", f"{m['fit_slope']:.3f}"),
                  ("Leave-one-out, within 3x", f"{m['loo_within3_pct']:.0f}%"),
                  ("Walk-forward, within 3x", f"{m['wf_within3_pct']:.0f}%"),
                  ("Live-token set aside", str(DATA["audit"]["live_token_protocols"]))])
    controls_bar(d, "Search: [ name, category or chain ]    Category: All categories    Farm verdict: All verdicts    [ ] Watchlist only    [ Pre-token ]  [ Live token ]")
    table(d, DATA["rows"][:11], 322)
    img.save(SHOTS / "1-board.png", optimize=True)

def detail_shot():
    r = DATA["rows"][0]
    img = Image.new("RGB", (W, H), PAPER)
    d = ImageDraw.Draw(img)
    header(d, f"{DATA['watchlist_size']} watchlist protocols, ranked by implied value",
           "Select a row for its model and farm plan. This is the detail view for the top-ranked protocol.")
    # dialog
    d.rounded_rectangle([220, 180, W - 220, H - 40], radius=10, fill=PANEL, outline=LINE)
    d.text((260, 200), f"Rank {r['rank']} of {DATA['board_size']}" + ("  ·  watchlist" if r.get("watchlist") else ""), font=font(15), fill=MUTED)
    d.text((260, 224), r["name"], font=font(32), fill=INK)
    d.text((260, 266), f"{r['category'] or 'Other'} on {', '.join(r['chains'][:3]) or 'an unnamed chain'}", font=font(15), fill=MUTED)
    d.text((W - 360, 210), "[ Close ]", font=font(15), fill=INK)
    d.line([220, 300, W - 220, 300], fill=LINE)
    d.text((260, 316), "Implied value", font=font(20), fill=INK)
    boxes = [("TVL", fmt_usd(r["tvl_usd"])), ("Seven-day growth", fmt_pct(r["change_7d"])),
             ("Age with no token", fmt_age(r["age_days"])), ("Predicted market cap if a token launches", fmt_usd(r["pred_mcap_usd"])),
             ("Token odds", f"{r['token_odds']*100:.1f}%"), ("Growth multiplier", f"{r['growth_multiplier']:.3f}"),
             ("Implied value (expected launch value)", fmt_usd(r["implied_value_usd"])), ("Farm verdict", r["verdict"])]
    x0, y0, bw, bh = 260, 352, 460, 62
    for i, (label, value) in enumerate(boxes):
        x = x0 + (i % 2) * (bw + 20); y = y0 + (i // 2) * (bh + 12)
        d.rounded_rectangle([x, y, x + bw, y + bh], radius=6, fill=CHIP)
        d.text((x + 12, y + 8), label, font=font(12), fill=MUTED)
        d.text((x + 12, y + 28), value, font=font(18), fill=INK)
    d.text((260, 640), "Farm plan", font=font(20), fill=INK)
    d.text((260, 668), f"Capital ${r['capital_usd']} for {r['hold_days']} days; sunk cost ${r['farm_cost_usd']} of gas (${r.get('setup_gas_usd', 6)} to set up, $2 a week).", font=font(14), fill=MUTED)
    y = 695
    for i, step in enumerate(r["farm_steps"], 1):
        action, _, tail = step.partition(" Cost: ")
        line = f"{i}. {action[:70]} — Cost: {tail}" if tail else f"{i}. {action[:110]}"
        d.text((260, y), line[:140], font=font(13), fill=INK)
        y += 28
    img.save(SHOTS / "2-detail.png", optimize=True)

def filtered_shot():
    filt = [r for r in DATA["rows"] if r["category"] == "Risk Curators"] or [r for r in DATA["rows"] if r["verdict"] == "FARM"]
    label = "Risk Curators" if filt and filt[0]["category"] == "Risk Curators" else "FARM verdict"
    img = Image.new("RGB", (W, H), PAPER)
    d = ImageDraw.Draw(img)
    header(d, f"{DATA['watchlist_size']} watchlist protocols, ranked by implied value",
           f"Filtered view — category: {label}. {len(filt)} rows match.")
    m = DATA["model"]
    kpi_strip(d, [("Watchlist covered", f"{DATA['watchlist_size']} / {DATA['watchlist_size']}"),
                  ("Pre-token rows scored", str(DATA["board_size"])),
                  ("Fitted slope on log TVL", f"{m['fit_slope']:.3f}"),
                  ("Leave-one-out, within 3x", f"{m['loo_within3_pct']:.0f}%"),
                  ("Walk-forward, within 3x", f"{m['wf_within3_pct']:.0f}%"),
                  ("Live-token set aside", str(DATA["audit"]["live_token_protocols"]))])
    controls_bar(d, f"Search: [ ]    Category: {label}    Farm verdict: All verdicts    [ ] Watchlist only    [ Pre-token ]  [ Live token ]    {len(filt)} rows shown")
    table(d, filt[:11], 322)
    img.save(SHOTS / "3-filtered.png", optimize=True)

DATA = load_data()
SHOTS.mkdir(parents=True, exist_ok=True)
board_shot(); detail_shot(); filtered_shot()
for p in sorted(SHOTS.glob("*.png")):
    print(p.name, p.stat().st_size, "bytes")
