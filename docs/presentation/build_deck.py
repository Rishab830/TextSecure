"""Builds the Cipher in Motion teaching deck on top of the reference template's master."""
import copy
import sys
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION, XL_LABEL_POSITION
from pptx.oxml.ns import qn
from lxml import etree

SRC, OUT = sys.argv[1], sys.argv[2]
prs = Presentation(SRC)

# ---- drop every template slide, keep master/layouts --------------------------------------
sldIdLst = prs.slides._sldIdLst
for sldId in list(sldIdLst):
    prs.part.drop_rel(sldId.rId)
    sldIdLst.remove(sldId)
# The template's own slides all use slideLayout10: title only, Amrita logo from the master.
LAYOUT = next(l for l in prs.slide_layouts if l.part.partname.endswith("slideLayout10.xml"))

# ---- palette (roles stay the same colour on every slide) ---------------------------------
def rgb(h): return RGBColor.from_string(h)
NAVY, INK, MUTED = "1F3864", "1A1A1A", "595959"
ALICE, ALICE_L = "2E75B6", "DEEBF7"
BOB, BOB_L = "548235", "E2F0D9"
SRV, SRV_L = "7F7F7F", "EDEDED"
ATK, ATK_L = "C00000", "FBE5E5"
KEY, KEY_L = "BF8F00", "FFF2CC"
OK, OK_L = "2E7D32", "E8F5E9"
FRAME = "6699FF"
BODY_FONT, MONO, TITLE_FONT = "Calibri", "Courier New", "Times New Roman"

# ---- low-level helpers -------------------------------------------------------------------
def _font(run, size=14, color=INK, bold=False, italic=False, font=BODY_FONT):
    f = run.font
    f.size, f.bold, f.italic, f.name = Pt(size), bold, italic, font
    f.color.rgb = rgb(color)

def text(slide, x, y, w, h, paras, size=14, color=INK, bold=False, align=PP_ALIGN.LEFT,
         anchor=MSO_ANCHOR.TOP, font=BODY_FONT, bullets=False, space_after=4, margin=0.04,
         line_spacing=None):
    """paras: list of paragraphs; each paragraph is a str or list of (text, opts) runs."""
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.auto_size = None
    for side in ("left", "right", "top", "bottom"):
        setattr(tf, f"margin_{side}", Inches(margin))
    tf.vertical_anchor = anchor
    fill_paras(tf, paras, size, color, bold, align, font, bullets, space_after, line_spacing)
    return tb

def fill_paras(tf, paras, size, color, bold, align, font, bullets=False, space_after=4, line_spacing=None):
    if isinstance(paras, str):
        paras = [paras]
    for i, para in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.space_after = Pt(space_after)
        if line_spacing:
            p.line_spacing = line_spacing
        if isinstance(para, str):
            runs = [(para, {})]
        elif isinstance(para, tuple):
            runs = [para]
        else:
            runs = para
        for t, o in runs:
            r = p.add_run()
            r.text = t
            _font(r, o.get("size", size), o.get("color", color), o.get("bold", bold),
                  o.get("italic", False), o.get("font", font))
        if bullets:
            pPr = p._p.get_or_add_pPr()
            pPr.set("marL", str(Emu(Inches(0.22))))
            pPr.set("indent", str(-Emu(Inches(0.18))))
            bf = etree.SubElement(pPr, qn("a:buFont")); bf.set("typeface", "Arial")
            bc = etree.SubElement(pPr, qn("a:buChar")); bc.set("char", "•")

def box(slide, x, y, w, h, paras="", fill="FFFFFF", line=None, size=13, color=INK, bold=False,
        align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE, shape=MSO_SHAPE.ROUNDED_RECTANGLE,
        font=BODY_FONT, line_w=1.25, radius=0.12, margin=0.06, bullets=False, space_after=2):
    s = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    if fill is None:
        s.fill.background()
    else:
        s.fill.solid(); s.fill.fore_color.rgb = rgb(fill)
    if line is None:
        s.line.fill.background()
    else:
        s.line.color.rgb = rgb(line); s.line.width = Pt(line_w)
    s.shadow.inherit = False
    if shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        s.adjustments[0] = min(0.5, radius / min(w, h))
    tf = s.text_frame
    tf.word_wrap = True
    for side in ("left", "right", "top", "bottom"):
        setattr(tf, f"margin_{side}", Inches(margin))
    tf.vertical_anchor = anchor
    if paras:
        fill_paras(tf, paras, size, color, bold, align, font, bullets, space_after)
    return s

def arrow(slide, x1, y1, x2, y2, color=MUTED, w=1.75, dash=False, both=False):
    c = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2))
    c.line.color.rgb = rgb(color); c.line.width = Pt(w)
    ln = c.line._get_or_add_ln()
    if dash:
        d = etree.SubElement(ln, qn("a:prstDash")); d.set("val", "dash")
    if both:
        h = etree.SubElement(ln, qn("a:headEnd")); h.set("type", "triangle"); h.set("w", "med"); h.set("len", "med")
    t = etree.SubElement(ln, qn("a:tailEnd")); t.set("type", "triangle"); t.set("w", "med"); t.set("len", "med")
    return c

def circle(slide, x, y, d, label, fill, color="FFFFFF", size=14):
    return box(slide, x, y, d, d, [[(label, {"bold": True})]], fill=fill, size=size, color=color,
               shape=MSO_SHAPE.OVAL, margin=0)

def new_slide(title, notes=None, title_size=28):
    s = prs.slides.add_slide(LAYOUT)
    t = s.shapes.title
    t.left, t.top, t.width, t.height = Inches(1.25), Inches(0.28), Inches(7.6), Inches(0.82)
    tf = t.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run(); r.text = title
    _font(r, title_size, "000000", False, font=TITLE_FONT)
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    if notes:
        s.notes_slide.notes_text_frame.text = notes
    return s

# ---- the teaching motif: where-are-we tracker + input/process/output band ------------------
STAGES = ["1 Authenticate", "2 Establish key", "3 Ratchet", "4 Encrypt", "5 Delete"]

def tracker(slide, active, y=1.42):
    x, w, gap = 0.95, 1.5, 0.19
    for i, name in enumerate(STAGES):
        on = (active == i) or (isinstance(active, (list, tuple)) and i in active)
        box(slide, x + i * (w + gap), y, w, 0.3, [[(name, {"bold": on})]],
            fill=NAVY if on else "F2F2F2", line=None, size=11, color="FFFFFF" if on else MUTED,
            radius=0.15, margin=0.02)
        if i < 4:
            arrow(slide, x + i * (w + gap) + w + 0.02, y + 0.15, x + (i + 1) * (w + gap) - 0.02, y + 0.15, "BFBFBF", 1)

def ipo(slide, y, h, inp, proc, out, w_in=2.62, w_proc=2.4, w_out=2.79):
    """Input -> What happens -> Output, the same shape on every step slide."""
    x0, gap = 0.85, 0.27
    xs = [x0, x0 + w_in + gap, x0 + w_in + gap + w_proc + gap]
    ws = [w_in, w_proc, w_out]
    heads = [("INPUT", KEY, KEY_L), ("WHAT HAPPENS", NAVY, "E7ECF5"), ("OUTPUT", OK, OK_L)]
    for i, body in enumerate([inp, proc, out]):
        hd, hc, fl = heads[i]
        box(slide, xs[i], y, ws[i], h, "", fill=fl, line=None, radius=0.1)
        text(slide, xs[i] + 0.1, y + 0.06, ws[i] - 0.2, 0.28, [[(hd, {"bold": True, "color": hc})]], size=11)
        text(slide, xs[i] + 0.1, y + 0.34, ws[i] - 0.2, h - 0.4, body, size=12, space_after=3)
        if i < 2:
            arrow(slide, xs[i] + ws[i] + 0.03, y + h / 2, xs[i + 1] - 0.03, y + h / 2, NAVY, 2.25)

def big_picture(slide, y, msg, h=0.62):
    box(slide, 0.85, y, 8.35, h, "", fill="F2F2F2", line=None, radius=0.1)
    text(slide, 0.97, y + 0.04, 8.1, h - 0.08,
         [[("Bigger picture  ", {"bold": True, "color": NAVY}), (msg, {})]], size=12, anchor=MSO_ANCHOR.MIDDLE)

def mono(t, color=INK, size=11, bold=False):
    return (t, {"font": MONO, "size": size, "color": color, "bold": bold})

def b(t, color=None):
    return (t, {"bold": True, **({"color": color} if color else {})})

# ==========================================================================================
# 1. Title
s = new_slide("Cipher in Motion", title_size=32)
text(s, 0.9, 1.45, 8.3, 0.75,
     [[("Secure Messaging with Forward Secrecy: X3DH and the Double Ratchet, built and explained in the browser", {"bold": True})]],
     size=17, align=PP_ALIGN.CENTER, font=TITLE_FONT, color=NAVY)
text(s, 0.9, 2.2, 8.3, 0.35, "Cryptography Project Presentation", size=14, align=PP_ALIGN.CENTER,
     font=TITLE_FONT, color=MUTED)
rows = [("S.No", "Reg.No", "Name of the Student", "Branch"),
        ("1", "BL.EN.U4AIE23123", "Praanesh Balakrishnan Nair", "AIE"),
        ("2", "BL.EN.U4AIE23126", "Rishab Ramesh Nair", "AIE"),
        ("3", "BL.EN.U4AIE23130", "Sanjushree Rajan", "AIE"),
        ("4", "BL.EN.U4AIE23135", "Varun Adhitya G B", "AIE")]
tbl = s.shapes.add_table(5, 4, Inches(1.2), Inches(2.75), Inches(7.7), Inches(1.9)).table
for c, wdt in enumerate([0.7, 2.3, 3.7, 1.0]):
    tbl.columns[c].width = Inches(wdt)
for r_i, row in enumerate(rows):
    for c, val in enumerate(row):
        cell = tbl.cell(r_i, c)
        cell.text = ""
        cell.fill.solid(); cell.fill.fore_color.rgb = rgb(NAVY if r_i == 0 else ("FFFFFF" if r_i % 2 else "F2F2F2"))
        p = cell.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
        run = p.add_run(); run.text = val
        _font(run, 13, "FFFFFF" if r_i == 0 else INK, r_i == 0, font=TITLE_FONT)

# 2. The question
s = new_slide("What Can a Thief Read Tomorrow?",
              "Open with the story. Alice and Bob have chatted for months. Tomorrow Bob's phone is stolen and unlocked. "
              "With one fixed key, every old message falls. With our design, the thief gets almost nothing, "
              "and is locked out again after one reply. The rest of the talk shows how.")
text(s, 0.9, 1.45, 8.3, 0.6,
     [[("Alice and Bob have chatted for months. Tomorrow, Bob's phone is stolen and its keys copied. ", {}),
       ("Which messages can the thief read?", {"bold": True})]], size=14)
labels = ["Jan", "Mar", "May", "Yesterday", "Today", "Next reply", "Next week"]
def msg_row(y, title, title_color, states):
    text(s, 0.9, y, 8.3, 0.3, [[(title, {"bold": True, "color": title_color})]], size=13)
    for i, (lab, st) in enumerate(zip(labels, states)):
        x = 0.95 + i * 1.18
        fill, line, mark = {"read": (ATK_L, ATK, "READABLE"), "safe": (OK_L, OK, "SAFE")}[st]
        box(s, x, y + 0.35, 1.05, 0.72, [[(lab, {"bold": True, "size": 12})], [(mark, {"size": 10, "color": line, "bold": True})]],
            fill=fill, line=line, size=12)
msg_row(2.15, "One long-term key for everything (classic PGP-style)", ATK, ["read"] * 7)
msg_row(3.4, "This project: a new key for every message, old keys erased, fresh secrets each reply", OK,
        ["safe", "safe", "safe", "safe", "read", "safe", "safe"])
arrow(s, 5.8, 4.92, 5.8, 4.55, ATK, 1.5)
text(s, 4.6, 4.92, 2.4, 0.3, "phone stolen here", size=11, color=ATK, align=PP_ALIGN.CENTER)
box(s, 0.9, 5.4, 4.05, 1.15, [[b("Forward secrecy", NAVY)], "Past messages stay safe: their keys no longer exist anywhere."],
    fill="F2F2F2", size=12, align=PP_ALIGN.LEFT)
box(s, 5.15, 5.4, 4.05, 1.15, [[b("Post-compromise security", NAVY)], "The thief is locked out again after one round trip of fresh keys."],
    fill="F2F2F2", size=12, align=PP_ALIGN.LEFT)

# 3. Problem definition
s = new_slide("Problem Definition",
              "Six requirements. The first five are security properties taken from the literature; the sixth is what makes this an educational tool.")
text(s, 0.9, 1.45, 8.3, 0.45, "Build a one-to-one messenger, and an app that explains it, which must:", size=15)
reqs = [("Work offline", "Alice can start a chat while Bob's phone is switched off."),
        ("Resist a lying server", "The server can't slip its own keys in unnoticed."),
        ("One key per message", "Every message is locked with a brand-new key."),
        ("Erase what is used", "Used keys are deleted, so the past can't be reopened."),
        ("Heal after theft", "A stolen state stops working after one reply."),
        ("Show every step", "Each key, check and erasure is visible and explained.")]
for i, (h, d) in enumerate(reqs):
    col, row = i % 2, i // 2
    x, y = 0.95 + col * 4.2, 2.05 + row * 1.5
    circle(s, x, y + 0.15, 0.6, str(i + 1), NAVY, size=18)
    text(s, x + 0.75, y + 0.05, 3.3, 0.38, [[b(h, NAVY)]], size=15)
    text(s, x + 0.75, y + 0.45, 3.3, 0.85, d, size=13, color=INK)

# 4-5. Literature survey
lit = [
    ("Frosch et al. 2016", "Formal analysis of TextSecure; found an unknown key-share (identity mix-up) attack", "Bind both identities into every ciphertext"),
    ("Unger et al. 2015 (SoK)", "Prekeys + 3-DH handshake + ratchet is the best-balanced design; TOFU + fingerprints for trust", "Overall design; safety numbers"),
    ("Shen 2021", "PGP-signed DH gives forward secrecy but both users must be online", "Prekeys so Bob can be offline"),
    ("Ab Halim et al. 2025 (SAKTI)", "ECDHE with no authentication and a custom cipher: open to MITM", "Sign prekeys; standard ciphers only"),
    ("Afzal et al. 2021", "Packet sizes reveal what a Signal user is doing", "Length padding"),
    ("Canetti, Halevi, Katz 2003", "Forward-secure encryption: evolve the key, erase the old one; late messages are lost", "Erase every used key"),
    ("Green & Miers 2015", "Puncturable encryption: delete keys per message, keep late ones readable", "Skipped-key store for late messages"),
    ("Wei et al. 2021", "Constant-size forward-secure puncturable encryption", "Motivation; future work"),
    ("Onik et al. 2025", "Survey of deployed apps; Signal's ratchet is the reference, static-key apps are weaker", "Use the Double Ratchet"),
    ("Afreen & Ivaturi 2025", "SLR: Signal/MLS strongest; post-quantum and MLS are next", "Future work: PQXDH, MLS"),
    ("Adebayo 2025", "AES-GCM + ephemeral DH in Java; per-message cost of a few ms", "AES-GCM; performance baseline"),
]
def lit_slide(title, items):
    s = new_slide(title, "For each paper: what it found, and the exact mechanism we took from it.")
    tbl = s.shapes.add_table(len(items) + 1, 3, Inches(0.85), Inches(1.5), Inches(8.4), Inches(0.5)).table
    for c, wdt in enumerate([2.0, 3.9, 2.5]):
        tbl.columns[c].width = Inches(wdt)
    for r_i, row in enumerate([("Paper", "What it found", "What we took")] + items):
        for c, val in enumerate(row):
            cell = tbl.cell(r_i, c); cell.text = ""
            cell.margin_top = cell.margin_bottom = Inches(0.07)
            cell.fill.solid(); cell.fill.fore_color.rgb = rgb(NAVY if r_i == 0 else ("FFFFFF" if r_i % 2 else "F2F2F2"))
            cell.text_frame.paragraphs[0].alignment = PP_ALIGN.LEFT
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            run = cell.text_frame.paragraphs[0].add_run(); run.text = val
            _font(run, 14 if r_i == 0 else 13, "FFFFFF" if r_i == 0 else INK, r_i == 0 or c == 0)
    return s
lit_slide("Literature Survey (1/2)", lit[:6])
lit_slide("Literature Survey (2/2)", lit[6:])

# 6. Cast + running example
s = new_slide("The Running Example",
              "Introduce the four characters and the two messages. Every step slide follows these exact messages, with values from a real run of our code.")
cast = [("Alice", "Sends first. Her phone is online.", ALICE, ALICE_L),
        ("Bob", "Offline when Alice writes. Replies later.", BOB, BOB_L),
        ("Server", "Stores and forwards. Untrusted: may lie.", SRV, SRV_L),
        ("Mallory", "Attacker: swaps keys, edits, replays, steals.", ATK, ATK_L)]
for i, (n, d, c, l) in enumerate(cast):
    x = 0.9 + i * 2.1
    box(s, x, 1.55, 1.95, 1.55, [[(n, {"bold": True, "color": c, "size": 17})], d], fill=l, line=c, size=12)
text(s, 0.9, 3.3, 8.3, 0.35, [[b("The two messages we will follow from keyboard to screen", NAVY)]], size=15)
box(s, 0.9, 3.75, 3.6, 0.75, [[("Alice ", {"bold": True, "color": ALICE}), ("→ Bob (offline)", {"color": MUTED})],
                              [mono("\"Meet at the lab at 6.\"", INK, 13, True)]], fill=ALICE_L, line=ALICE, size=13)
box(s, 5.6, 3.75, 3.6, 0.75, [[("Bob ", {"bold": True, "color": BOB}), ("→ Alice, later", {"color": MUTED})],
                              [mono("\"On my way.\"", INK, 13, True)]], fill=BOB_L, line=BOB, size=13)
arrow(s, 4.55, 4.12, 5.55, 4.12, MUTED, 2, both=True)
text(s, 0.9, 4.75, 8.3, 1.9,
     [[b("How to read the step slides: ", NAVY), ("each one shows ", {}), b("INPUT", KEY), (" → ", {}), b("WHAT HAPPENS", NAVY),
       (" → ", {}), b("OUTPUT", OK), (", then how it fits the bigger picture. The bar at the top marks where we are in the pipeline.", {})],
      [("Key values are shown as short previews, e.g. ", {}), mono("+A7ij92+Bs...n/bvI="),
       (". Every value is real output from one run of our implementation.", {})]], size=13, space_after=8)

# 7. Crypto toolbox
s = new_slide("Five Tools, in Plain Language",
              "Before the protocol, the five building blocks. Each takes something in and gives something out. Analogies help: ECDH is like mixing paint.")
tools = [("ECDH", "key agreement", "my private key + your public key", "the same 32-byte secret on both sides", "Two people mix their own secret paint with the other's public paint and end up with the same colour."),
         ("ECDSA", "signature", "a message + my signing key", "a signature anyone can check with my public key", "A wax seal only I can make, anyone can recognise."),
         ("SHA-256", "hash", "any data", "a 32-byte fingerprint", "Change one bit of input and the fingerprint changes completely."),
         ("HKDF / HMAC", "key derivation", "a secret (+ a label)", "new, independent keys", "A one-way grinder: you can't turn the output back into the input."),
         ("AES-256-GCM", "authenticated encryption", "plaintext + key + IV + extra data", "ciphertext + 16-byte tag", "A locked box with a tamper seal: any change makes it refuse to open.")]
hdr_y = 1.45
for i, h in enumerate(["Tool", "Takes in", "Gives out", "Think of it as"]):
    xs = [0.85, 2.55, 4.6, 6.6][i]
    text(s, xs, hdr_y, 2.6, 0.3, [[b(h, NAVY)]], size=12)
for i, (n, kind, tin, tout, ana) in enumerate(tools):
    y = 1.8 + i * 0.97
    box(s, 0.85, y, 1.55, 0.85, [[(n, {"bold": True, "size": 13})], [(kind, {"size": 10, "color": MUTED})]],
        fill=KEY_L, line=KEY, size=13)
    box(s, 2.55, y, 1.9, 0.85, tin, fill="F7F7F7", size=11)
    arrow(s, 4.47, y + 0.42, 4.58, y + 0.42, NAVY, 1.5)
    box(s, 4.6, y, 1.85, 0.85, tout, fill=OK_L, size=11)
    text(s, 6.6, y, 2.6, 0.85, ana, size=11, color=MUTED, anchor=MSO_ANCHOR.MIDDLE)

# 8. Big picture pipeline
s = new_slide("The Big Picture: Five Stages",
              "This is the map for the whole talk. Every later slide lights up one of these five stages.")
stages = [("Authenticate", "Who is who?", "Identity keys, signed prekeys", "Fingerprints\n3DF0 78F5 …"),
          ("Establish key", "Agree a secret without meeting", "X3DH: 4 Diffie-Hellmans + HKDF", "Shared secret SK\n+A7ij92+Bs…"),
          ("Ratchet", "A new key for every message", "HMAC chain + DH ratchet", "Message key #0"),
          ("Encrypt", "Lock it with a tamper seal", "AES-256-GCM, identities as AAD", "80-byte ciphertext\ngm7t4XE+2z…"),
          ("Delete", "Throw the key away", "Erase message key, EK, one-time prekey", "Nothing left to steal")]
for i, (n, q, how, out) in enumerate(stages):
    x = 0.85 + i * 1.7
    circle(s, x + 0.5, 1.5, 0.5, str(i + 1), NAVY, size=15)
    box(s, x, 2.1, 1.5, 0.7, [[b(n)]], fill=NAVY, size=13, color="FFFFFF")
    if i < 4:
        arrow(s, x + 1.52, 2.45, x + 1.68, 2.45, NAVY, 2.25)
    text(s, x, 2.9, 1.5, 0.65, q, size=11, color=MUTED, align=PP_ALIGN.CENTER)
    box(s, x, 3.55, 1.5, 1.0, how, fill="F2F2F2", size=11)
    box(s, x, 4.7, 1.5, 0.9, [[mono(l, INK, 10)] if "…" in l else l for l in out.split("\n")],
        fill=OK_L, line=OK, size=11, line_w=0.75)
big_picture(s, 5.85, "Authentication makes sure the secret is shared with the right person; the ratchet and deletion make sure each secret protects one message only.", 0.75)

# 9. Step 1 Identity
s = new_slide("Step 1: Each Device Makes Its Identity",
              "Each phone generates two P-256 key pairs. The signing key signs the agreement key, then both are hashed into a fingerprint. Private keys never leave the phone.")
tracker(s, 0)
ipo(s, 1.95, 2.4,
    ["Random bytes from the browser's secure random generator", [("Done once, on each phone", {"color": MUTED})]],
    ["Make two P-256 key pairs:", [b("signing"), (" (ECDSA) and ", {}), b("agreement"), (" (ECDH)", {})],
     "Sign the agreement key; hash both public keys with SHA-256"],
    [[b("Alice  ", ALICE), mono("3DF0 78F5 844E 279E")], [mono("       C4A2 EC99 DFCD 58F7")],
     [b("Bob    ", BOB), mono("696D BFBE BDD3 E4BD")], [mono("       8FF7 D7DB E63D 811D")]], w_out=3.08, w_in=2.47, w_proc=2.26)
box(s, 0.85, 4.55, 4.05, 1.2, [[b("Why two key pairs?", NAVY)],
    "Web Crypto won't use one P-256 key for both signing and key agreement. The signature ties them together, so the server can't swap one."],
    fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
box(s, 5.15, 4.55, 4.05, 1.2, [[b("What stays where", NAVY)],
    "Private keys: only on the phone. Public keys + fingerprint: shared with anyone."],
    fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
big_picture(s, 5.95, "The fingerprint is 'who Bob is'. Every later check, signatures, safety numbers and identity binding, traces back to it.")

# 10. Step 2 Prekey bundle
s = new_slide("Step 2: Bob Leaves Keys at the Server",
              "Bob uploads public prekeys so others can start a chat while he is offline. This is the fix for Shen's 'both online' limitation.")
tracker(s, 0)
box(s, 0.85, 1.95, 2.3, 2.75, [[("Bob's phone", {"bold": True, "color": BOB, "size": 14})], "",
    [b("Keeps (private):")], "identity keys", "signed prekey #1", "one-time prekeys #1–#5"],
    fill=BOB_L, line=BOB, size=12)
arrow(s, 3.2, 3.3, 4.2, 3.3, BOB, 2.5)
text(s, 3.1, 2.85, 1.2, 0.4, "upload", size=11, color=BOB, align=PP_ALIGN.CENTER)
box(s, 4.25, 1.95, 4.95, 2.75, "", fill=SRV_L, line=SRV)
text(s, 4.4, 2.0, 4.7, 0.35, [[("Server stores Bob's public bundle", {"bold": True, "color": SRV})]], size=14)
items = [("Identity public keys", "fingerprint 696D BFBE …"),
         ("Signed prekey SPK #1", "MFkwEwYHKo...iOGg=="),
         ("Signature on SPK #1", "GlI6ZrKpvI...FhFw=="),
         ("One-time prekeys OPK #1–#5", "each handed out once")]
for i, (k, v) in enumerate(items):
    y = 2.45 + i * 0.55
    box(s, 4.4, y, 2.15, 0.45, k, fill="FFFFFF", size=11)
    text(s, 6.6, y, 2.55, 0.45, [mono(v, INK, 10)], anchor=MSO_ANCHOR.MIDDLE)
ipo(s, 4.9, 1.0, ["SPK #1 public key + Bob's signing key"], ["ECDSA sign(\"CIM-signed-prekey:1:\" + SPK)"],
    [[mono("GlI6ZrKpvI...FhFw==", INK, 10)], "Bob can now go offline"])
big_picture(s, 6.0, "The bundle lets Alice start the conversation without Bob online. The signature lets her check the server didn't swap it.")

# 11. Step 3 Verify
s = new_slide("Step 3: Alice Checks Before She Trusts",
              "Alice downloads Bob's bundle and checks the signature before using any key. Then she pins Bob's fingerprint (trust on first use). Show the tampered case on the right.")
tracker(s, 0)
ipo(s, 1.95, 2.0,
    [[mono("SPK #1  MFkwEwYHKo...iOGg==", INK, 10)], [mono("sig    GlI6ZrKpvI...FhFw==", INK, 10)], "+ Bob's identity public key"],
    ["ECDSA verify: was this prekey really signed by Bob's identity key?"],
    [[b("✓ Valid", OK)], "Bob's fingerprint is pinned:", [mono("696D BFBE BDD3 E4BD …", INK, 10)]])
box(s, 0.85, 4.15, 8.35, 1.6, "", fill=ATK_L, line=ATK)
text(s, 1.0, 4.2, 8.1, 0.35, [[("If Mallory flips a single bit of the prekey", {"bold": True, "color": ATK})]], size=13)
box(s, 1.0, 4.65, 2.5, 0.85, [[mono("MFkwEwYHKo...iOGg==", INK, 10)], [("1 bit changed", {"size": 10, "color": ATK})]], fill="FFFFFF", size=11)
arrow(s, 3.55, 5.07, 4.15, 5.07, ATK, 2)
box(s, 4.2, 4.65, 2.1, 0.85, "ECDSA verify", fill="FFFFFF", size=12)
arrow(s, 6.35, 5.07, 6.95, 5.07, ATK, 2)
box(s, 7.0, 4.65, 2.05, 0.85, [[b("✗ Rejected", ATK)], [("before any DH", {"size": 11})]], fill="FFFFFF", size=12)
big_picture(s, 5.95, "This is exactly what SAKTI lacked: an unauthenticated key exchange lets a middleman hand out his own keys.")

# 12. Step 4 X3DH
s = new_slide("Step 4: X3DH, Four Handshakes at Once",
              "Alice makes a fresh ephemeral key EK_A and does four ECDH operations with Bob's public keys. Bob can later compute the same four values with his private keys.")
tracker(s, 1)
def keybox(x, y, label, sub, c, l):
    return box(s, x, y, 1.7, 0.62, [[b(label, c)], [(sub, {"size": 10, "color": MUTED})]], fill=l, line=c, size=13)
text(s, 0.85, 1.85, 1.7, 0.3, [[b("Alice's private keys", ALICE)]], size=12, align=PP_ALIGN.CENTER)
text(s, 4.55, 1.85, 1.7, 0.3, [[b("Bob's public keys", BOB)]], size=12, align=PP_ALIGN.CENTER)
keybox(0.85, 2.35, "IK_A", "identity (long-term)", ALICE, ALICE_L)
keybox(0.85, 3.85, "EK_A", "ephemeral (fresh)", ALICE, ALICE_L)
keybox(4.55, 2.2, "SPK_B", "signed prekey", BOB, BOB_L)
keybox(4.55, 3.05, "IK_B", "identity", BOB, BOB_L)
keybox(4.55, 3.9, "OPK_B #1", "one-time prekey", BOB, BOB_L)
def dhline(x1, y1, x2, y2, lab, lx, ly):
    arrow(s, x1, y1, x2, y2, KEY, 1.75)
    lx, ly = x1 + 0.7 * (x2 - x1) - 0.3, y1 + 0.7 * (y2 - y1) - 0.14
    box(s, lx, ly, 0.6, 0.28, [[b(lab, KEY)]], fill="FFFFFF", line=KEY, size=10, margin=0, line_w=0.75)
dhline(2.57, 2.66, 4.53, 2.51, "DH1", 3.25, 2.34)
dhline(2.57, 4.1, 4.53, 3.36, "DH2", 3.05, 3.5)
dhline(2.57, 4.16, 4.53, 2.6, "DH3", 3.45, 3.02)
dhline(2.57, 4.2, 4.53, 4.21, "DH4", 3.25, 4.06)
expl = [[b("DH1", KEY), (" IK_A × SPK_B: proves it is Alice", {})],
        [b("DH2", KEY), (" EK_A × IK_B: only real Bob can match it", {})],
        [b("DH3", KEY), (" EK_A × SPK_B: fresh secret", {})],
        [b("DH4", KEY), (" EK_A × OPK_B: fresh, single-use secret", {})]]
text(s, 6.45, 2.15, 2.8, 2.3, expl, size=12, space_after=8)
box(s, 0.85, 4.75, 8.35, 1.0, "", fill="F2F2F2")
text(s, 1.0, 4.8, 8.1, 0.95,
     [[b("Output: "), ("four 32-byte secrets, hashed together for the trace: ", {}), mono("HC3Fzh976B...5WDWY=")],
      [("The magic of ECDH: ", {"bold": True}), ("Alice computes DH(her private, Bob's public); Bob later computes DH(his private, Alice's public). Same answer, never sent over the network.", {})]],
     size=12, space_after=5)
big_picture(s, 5.95, "Two outputs authenticate the people; two bring fresh randomness. Mallory, without Bob's private keys, can't compute any of them.")

# 13. Step 5 HKDF -> SK
s = new_slide("Step 5: Four Secrets Become One Key",
              "The four DH outputs go through HKDF to produce one 32-byte shared key SK. Then the raw DH values and EK_A's private key are wiped.")
tracker(s, 1)
ipo(s, 1.95, 2.15,
    [[mono("F", INK, 11), (" (32 × 0xFF)", {"size": 11})], [mono("‖ DH1 ‖ DH2 ‖ DH3 ‖ DH4", INK, 11)], "= 160 bytes",
     [("salt: 32 zero bytes, info: ", {"size": 11}), mono("\"CIM-X3DH-v1\"", INK, 10)]],
    ["HKDF-SHA256 squeezes the material into one uniform key and labels it for this purpose only"],
    [[b("SK", NAVY), (" (32 bytes)", {})], [mono("+A7ij92+Bs...n/bvI=", INK, 11)], "",
     [b("AD", NAVY), (" = Alice's fp ‖ Bob's fp", {})]])
box(s, 0.85, 4.3, 4.05, 1.45, [[b("Erased right now", ATK)], "DH1–DH4 buffers zero-filled", "EK_A private key dropped",
                               [("Later Bob also erases OPK #1", {"color": MUTED})]], fill=ATK_L, size=12, align=PP_ALIGN.LEFT, bullets=False)
box(s, 5.15, 4.3, 4.05, 1.45, [[b("AD: the anti-mix-up label", NAVY)],
    "Both identities are attached to every message. A message re-labelled as Mallory → Bob fails to open (Frosch et al.'s fix)."],
    fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
big_picture(s, 5.95, "SK is the seed of the whole conversation. It is never used to encrypt directly; the ratchet grows message keys from it.")

# 14. Step 6 Ratchet chain
s = new_slide("Step 6: The Ratchet Makes a Key per Message",
              "From SK, a DH step gives a root key and a sending chain key. Each message: HMAC with 0x01 gives the message key, HMAC with 0x02 gives the next chain key. HMAC is one-way, so it can only go forward.")
tracker(s, 2)
box(s, 0.85, 1.95, 1.45, 0.7, [[b("SK")], [mono("+A7ij92…", INK, 9)]], fill=KEY_L, line=KEY, size=12)
arrow(s, 2.33, 2.3, 2.75, 2.3, NAVY, 2)
box(s, 2.8, 1.85, 2.0, 0.9, [[b("KDF_RK")], [("HKDF with a fresh DH", {"size": 10})]], fill="E7ECF5", line=NAVY, size=12)
arrow(s, 4.83, 2.15, 5.3, 2.0, NAVY, 2)
arrow(s, 4.83, 2.45, 5.3, 2.6, NAVY, 2)
box(s, 5.35, 1.75, 1.75, 0.5, [[b("Root key "), mono("283CPez8…", INK, 9)]], fill="F2F2F2", size=11)
box(s, 5.35, 2.35, 1.75, 0.5, [[b("Chain CK0 ")]], fill=KEY_L, line=KEY, size=11)
text(s, 7.2, 1.8, 2.05, 1.0, [[("Root key: changes on every reply (Step 9)", {"size": 11, "color": MUTED})]])
# chain
ys, ym = 3.25, 4.35
for i in range(3):
    x = 0.95 + i * 2.85
    box(s, x, ys, 1.55, 0.6, [[b(f"Chain CK{i}")], [mono(["EQoukRd6U/…", "wJRwtAn3yv…", "…"][i], INK, 9)]],
        fill=KEY_L, line=KEY, size=11)
    arrow(s, x + 0.78, ys + 0.62, x + 0.78, ym - 0.03, NAVY, 1.75)
    text(s, x + 0.82, ys + 0.66, 1.2, 0.3, [mono("HMAC(·,1)", NAVY, 9)])
    box(s, x, ym, 1.55, 0.55, [[b(f"Message key MK{i}")]], fill=OK_L, line=OK, size=11)
    if i < 2:
        arrow(s, x + 1.58, ys + 0.3, x + 2.82, ys + 0.3, NAVY, 1.75)
        text(s, x + 1.7, ys - 0.02, 1.1, 0.3, [mono("HMAC(·,2)", NAVY, 9)], align=PP_ALIGN.CENTER)
text(s, 0.85, 5.0, 8.35, 0.75,
     [[b("Running example: "), ("\"Meet at the lab at 6.\" uses ", {}), b("MK0"), (". Alice's next message would use MK1. ", {}),
       ("Going backwards (CK1 → CK0) would mean reversing HMAC, which is infeasible.", {"color": MUTED})]], size=12)
big_picture(s, 5.95, "This is forward secrecy at message level: steal today's chain key and you still can't rebuild yesterday's message keys.")

# 15. Step 7 Encrypt
s = new_slide("Step 7: Locking \"Meet at the lab at 6.\"",
              "Walk through sizes: 21 bytes of text, padded to 64, encrypted to 80 with the 16-byte tag. The header and both identities are authenticated but not encrypted.")
tracker(s, 3)
ipo(s, 1.95, 2.05,
    [[mono("\"Meet at the lab at 6.\"", INK, 10)], "21 B → padded to 64 B", [b("MK0"), (" → HKDF → AES key (32 B) + IV (12 B)", {"size": 11})],
     [b("AAD"), (" = AD + header", {"size": 11})]],
    ["AES-256-GCM encrypts the padded text and computes a 16-byte tag over ciphertext + AAD", [("Then MK0 is erased", {"bold": True, "color": ATK})]],
    [[b("Ciphertext, 80 B")], [mono("gm7t4XE+2z...LBKKI=", INK, 10)], [("64 B data + 16 B tag", {"size": 11, "color": MUTED})]])
text(s, 0.85, 4.15, 8.35, 0.3, [[b("The envelope that goes to the server (593 bytes for this first message)", NAVY)]], size=13)
parts = [("Prekey header", "Alice's identity, EK_A, SPK #1, OPK #1", 3.0, ALICE_L, ALICE, "only until Bob replies"),
         ("Ratchet header", "dh key, pn = 0, n = 0", 2.45, "F2F2F2", SRV, "readable, but authenticated"),
         ("Ciphertext + tag", "gm7t4XE+2z…", 2.9, OK_L, OK, "unreadable without MK0")]
x = 0.85
for n, d, w, f, c, cap in parts:
    box(s, x, 4.5, w, 0.8, [[b(n, c)], [(d, {"size": 10})]], fill=f, line=c, size=12, shape=MSO_SHAPE.RECTANGLE)
    text(s, x, 5.32, w, 0.3, cap, size=10, color=MUTED, align=PP_ALIGN.CENTER)
    x += w
big_picture(s, 5.95, "Encrypted content plus authenticated context: changing one bit of the ciphertext, the header, or the names makes the tag check fail.")

# 16. Step 8 Bob online
s = new_slide("Step 8: Bob Comes Online and Reads It",
              "The server only ever saw the envelope. Bob uses his private keys to compute the mirror-image DHs, gets the same SK, erases the one-time prekey, and decrypts.")
tracker(s, [1, 3, 4])
box(s, 0.85, 1.95, 2.55, 2.3, [[("What the server saw", {"bold": True, "color": SRV})], "",
    "Alice → Bob", "593 bytes, at 14:02", "", [("Never: keys or text", {"bold": True, "color": ATK})]],
    fill=SRV_L, line=SRV, size=12)
steps8 = [("Mirror X3DH", "DH(SPK_B, IK_A), DH(IK_B, EK_A), DH(SPK_B, EK_A), DH(OPK_B, EK_A)"),
          ("Same SK ✓", "+A7ij92+Bs...n/bvI="),
          ("Erase OPK #1", "4 one-time prekeys left"),
          ("Decrypt MK0", "tag valid → \"Meet at the lab at 6.\"")]
for i, (h, d) in enumerate(steps8):
    y = 1.95 + i * 0.6
    circle(s, 3.65, y + 0.05, 0.42, str(i + 1), BOB, size=12)
    text(s, 4.15, y, 1.55, 0.5, [[b(h, BOB)]], size=12, anchor=MSO_ANCHOR.MIDDLE)
    text(s, 5.7, y, 3.5, 0.5, [mono(d, INK, 9)] if i in (1,) else d, size=11, anchor=MSO_ANCHOR.MIDDLE)
box(s, 0.85, 4.45, 4.05, 1.3, [[b("Why erase OPK #1?", NAVY)],
    "If Mallory replays Alice's first envelope, Bob no longer has the private key it needs, so the replay fails."],
    fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
box(s, 5.15, 4.45, 4.05, 1.3, [[b("Bob was never online with Alice", NAVY)],
    "Both reached the same SK independently. Nothing secret crossed the network."],
    fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
big_picture(s, 5.95, "Asynchronous, authenticated key agreement: the gap in Shen's PGP design is closed, and the key used is already gone.")

# 17. Step 9 DH ratchet
s = new_slide("Step 9: Every Reply Brings Fresh Keys",
              "Bob replies 'On my way.' with a brand-new ratchet key. Alice mixes a new DH into the root key. Each turn of the conversation does this. This is what heals a stolen state.")
tracker(s, 2)
lanes = [(ALICE, ALICE_L, "Alice", 2.0), (BOB, BOB_L, "Bob", 3.55)]
for c, l, n, y in lanes:
    text(s, 0.85, y + 0.12, 0.8, 0.4, [[b(n, c)]], size=14)
turns = [("A1", 0, "\"Meet at the lab at 6.\""), ("B1", 1, "\"On my way.\""), ("A2", 0, "next message"), ("B2", 1, "…")]
for i, (k, who, msgt) in enumerate(turns):
    x = 1.8 + i * 1.85
    c, l, _, y = lanes[who]
    box(s, x - 0.15, y, 1.65, 0.7, [[b(f"ratchet key {k}", c)], [(msgt, {"size": 10, "color": MUTED})]], fill=l, line=c, size=11)
    if i < 3:
        oc, ol, _, oy = lanes[1 - who]
        x2 = 1.8 + (i + 1) * 1.85
        arrow(s, x + 0.68, y + (0.72 if who == 0 else -0.02), x2 + 0.68, oy + (-0.02 if who == 0 else 0.72), NAVY, 1.75)
text(s, 1.8, 4.55, 7.3, 0.3, [[("Each arrow: new root key = KDF_RK(old root key, DH(my new private, your new public))", {"size": 12, "color": NAVY, "bold": True})]])
ipo(s, 4.95, 0.85, [[("Bob's new ratchet key ", {"size": 11}), mono("MFkw…Metg==", INK, 9)]],
    ["DH with Alice's ratchet key, HKDF into root key"], ["new receiving chain → \"On my way.\""], )
big_picture(s, 5.95, "A thief who copied the state before this DH doesn't know the new private keys, so after one round trip they are locked out.")

# 18. Sequence diagram
s = new_slide("The Whole Flow on One Page",
              "Recap the whole conversation as a sequence diagram. Point at where each of the five stages happens.")
cols = [("Alice", ALICE, ALICE_L, 1.6), ("Server", SRV, SRV_L, 5.05), ("Bob", BOB, BOB_L, 8.5)]
for n, c, l, x in cols:
    box(s, x - 0.7, 1.45, 1.4, 0.42, [[b(n, c)]], fill=l, line=c, size=13)
    lf = arrow(s, x, 1.9, x, 6.5, "BFBFBF", 1, dash=True)
    ln = lf.line._get_or_add_ln(); ln.remove(ln.find(qn("a:tailEnd")))
seq = [(8.5, 5.05, "1  Upload bundle: identity, SPK #1 + signature, OPK #1–5", BOB, 2.05),
       (5.05, 1.6, "2  Fetch bundle (gets OPK #1)", SRV, 2.5),
       (None, 1.6, "3  Verify signature · X3DH · SK · MK0 · encrypt", ALICE, 2.95),
       (1.6, 5.05, "4  Envelope: prekey hdr + hdr + 80 B ciphertext", ALICE, 3.45),
       (None, 5.05, "Bob offline: server stores it", SRV, 3.9),
       (5.05, 8.5, "5  Bob online: deliver envelope", SRV, 4.35),
       (None, 8.5, "6  Mirror X3DH · same SK · erase OPK #1 · decrypt", BOB, 4.8),
       (8.5, 1.6, "7  \"On my way.\" with new ratchet key (via server)", BOB, 5.3),
       (None, 1.6, "8  DH ratchet step · decrypt · erase MK", ALICE, 5.8)]
for x1, x2, lab, c, y in seq:
    if x1 is None:
        lx = x2 - 1.3 if x2 > 5 else x2 + 0.1
        if x2 == 8.5: lx = 5.2
        if x2 == 5.05: lx = 5.15
        box(s, lx, y - 0.02, 3.2 if x2 != 5.05 else 2.6, 0.36, lab, fill=SRV_L if c == SRV else (ALICE_L if c == ALICE else BOB_L),
            size=10, align=PP_ALIGN.LEFT, margin=0.05)
    else:
        arrow(s, x1, y + 0.3, x2, y + 0.3, c, 1.75)
        text(s, min(x1, x2) + 0.1, y, abs(x2 - x1) - 0.2, 0.3, lab, size=10, align=PP_ALIGN.CENTER)
text(s, 0.9, 6.3, 2.4, 0.3, "", size=10)

# 19. Late messages
s = new_slide("Late and Out-of-Order Messages",
              "Networks reorder messages. If message 2 is late, Bob derives MK2 when message 3 arrives, stores it, and uses then erases it when message 2 finally shows up. At most 50 keys are stored.")
tracker(s, [2, 4])
text(s, 0.85, 1.9, 8.35, 0.35, [[("Alice sends #1, #2, #3. The network delivers #1, #3, then #2.", {"bold": True})]], size=13)
events = [("#1 arrives", "Chain step → MK1 → decrypt → erase MK1", OK_L, OK),
          ("#3 arrives", "Expected #2! Derive MK2 and store it. Derive MK3 → decrypt #3 → erase MK3", KEY_L, KEY),
          ("#2 arrives", "Found MK2 in the store → decrypt → erase MK2. Store is empty again", OK_L, OK)]
for i, (h, d, f, c) in enumerate(events):
    y = 2.4 + i * 0.85
    box(s, 0.85, y, 1.6, 0.68, [[b(h, c)]], fill=f, line=c, size=13)
    arrow(s, 2.48, y + 0.34, 2.85, y + 0.34, NAVY, 1.75)
    box(s, 2.9, y, 4.1, 0.68, d, fill="FFFFFF", line="D9D9D9", size=11, align=PP_ALIGN.LEFT)
    box(s, 7.25, y, 1.95, 0.68, [[b("store: "), ("{ }" if i != 1 else "{ MK2 }", {"font": MONO})]], fill="F2F2F2", size=12)
box(s, 0.85, 5.0, 4.05, 0.8, [[b("Bounded", NAVY)], "MAX_SKIP = 50: a forged n = 1,000,000 can't make Bob compute a million keys."],
    fill="FFFFFF", line="D9D9D9", size=11, align=PP_ALIGN.LEFT)
box(s, 5.15, 5.0, 4.05, 0.8, [[b("Safe on failure", NAVY)], "Decryption works on a copy of the state; a forged message changes nothing."],
    fill="FFFFFF", line="D9D9D9", size=11, align=PP_ALIGN.LEFT)
big_picture(s, 5.95, "Canetti et al.'s period keys lose late messages; puncturable encryption is heavy. A per-message skipped-key store is the practical middle.")

# 20. Attack 1 key swap
s = new_slide("Attack 1: The Server Swaps Bob's Keys",
              "Two cases. If Alice already pinned Bob, the new fingerprint is caught and sending is blocked. On first contact, TOFU accepts it, and only comparing safety numbers reveals Mallory.")
box(s, 0.85, 1.45, 8.35, 0.55, [[("Mallory, running the server, hands Alice ", {}), b("Mallory's", ATK), (" bundle when she asks for Bob's.", {})]],
    fill=ATK_L, line=ATK, size=13)
box(s, 0.85, 2.2, 4.05, 2.15, [[b("Case A: Alice already knows Bob", NAVY)], "",
    [("Pinned: ", {}), mono("696D BFBE …", INK, 10)], [("Offered: ", {}), mono("D2D7 17D6 …", ATK, 10)], "",
    [b("✗ Key-change warning. Sending blocked.", ATK)]], fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
box(s, 5.15, 2.2, 4.05, 2.15, [[b("Case B: first contact", NAVY)], "",
    "Nothing pinned yet, so trust-on-first-use accepts Mallory's key.", "",
    [b("Only the safety number can expose it", KEY)]], fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
text(s, 0.85, 4.5, 8.35, 0.3, [[b("Safety number: SHA-256 of both fingerprints, 60 digits, compared in person or on a call", NAVY)]], size=12)
box(s, 0.85, 4.85, 4.05, 0.95, [[b("Genuine", OK)], [mono("18237 82745 92842 78094 …", INK, 10)], [mono("18237 82745 92842 78094 …", INK, 10)]],
    fill=OK_L, line=OK, size=12)
box(s, 5.15, 4.85, 4.05, 0.95, [[b("Mallory in the middle", ATK)], [("Alice's screen and Bob's screen show ", {}), b("different", ATK), (" digits", {})],
     [("each computed it with Mallory's key", {"size": 10, "color": MUTED})]],
    fill=ATK_L, line=ATK, size=12)
big_picture(s, 5.95, "Signatures stop the server editing a key; they can't stop it inventing a whole new identity. Trust establishment (Unger's SoK) is a separate layer.")

# 21. Attack 2 phone seized
s = new_slide("Attack 2: Bob's Phone Is Seized",
              "The attacker copies Bob's entire current state. Old messages: keys gone, unreadable. Messages on the current chain: readable. After one round trip with new DH keys: locked out again.")
text(s, 0.85, 1.45, 8.35, 0.35, [[("The attacker copies everything on Bob's phone at the red line.", {"bold": True})]], size=13)
msgs = [("m1", "safe"), ("m2", "safe"), ("m3", "safe"), ("m4", "read"), ("m5", "read"), ("m6", "safe"), ("m7", "safe")]
for i, (m, st) in enumerate(msgs):
    x = 0.95 + i * 1.18
    f, c, lab = (OK_L, OK, "unreadable") if st == "safe" else (ATK_L, ATK, "readable")
    box(s, x, 2.0, 1.0, 0.8, [[b(m)], [(lab, {"size": 10, "color": c, "bold": True})]], fill=f, line=c, size=13)
arrow(s, 4.38, 1.85, 4.38, 3.05, ATK, 2.5)
text(s, 3.6, 3.05, 1.6, 0.3, "state copied", size=11, color=ATK, align=PP_ALIGN.CENTER)
arrow(s, 6.75, 1.85, 6.75, 3.05, OK, 2.5)
text(s, 5.95, 3.05, 1.6, 0.3, "Bob replies (new DH)", size=11, color=OK, align=PP_ALIGN.CENTER)
cols3 = [("Before the theft", "Message keys erased; chain keys only run forward. Nothing on the phone can reopen m1–m3.", "Forward secrecy", OK),
         ("On the stolen chain", "The attacker holds the current chain key, so m4–m5 can be derived.", "The unavoidable window", ATK),
         ("After one round trip", "A new DH secret enters the root key. The attacker never saw its private half.", "Post-compromise healing", OK)]
for i, (h, d, tag, c) in enumerate(cols3):
    x = 0.85 + i * 2.83
    box(s, x, 3.55, 2.65, 2.2, [[b(h, c)], "", d, "", [(tag, {"italic": True, "color": c, "bold": True})]],
        fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP)
big_picture(s, 5.95, "Tested in code: a copied state fails on every earlier ciphertext and on every message after the next DH ratchet step.")

# 22. Attack 3 tamper/replay
s = new_slide("Attack 3: Tampering and Replay",
              "Four attacks from the Key Gen trace. Each must fail, and each fails at a specific check. Session state is never damaged.")
rows3 = [("Flip 1 bit of Bob's signed prekey", "ECDSA verify", "Signature mismatch: rejected before any DH"),
         ("Flip 1 bit of the ciphertext", "AES-GCM tag", "Tag mismatch; Bob's session untouched"),
         ("Re-label message as Mallory → Bob", "AAD (both identities)", "Identities are authenticated: rejected"),
         ("Replay Alice's first envelope", "One-time prekey + MK erasure", "Keys it needs no longer exist")]
text(s, 0.85, 1.5, 3.0, 0.3, [[b("Mallory tries", ATK)]], size=12)
text(s, 4.2, 1.5, 2.0, 0.3, [[b("Caught by", NAVY)]], size=12)
text(s, 6.55, 1.5, 2.6, 0.3, [[b("Result", OK)]], size=12)
for i, (a, cby, res) in enumerate(rows3):
    y = 1.85 + i * 0.95
    box(s, 0.85, y, 3.0, 0.78, a, fill=ATK_L, line=ATK, size=12)
    arrow(s, 3.88, y + 0.39, 4.17, y + 0.39, NAVY, 1.75)
    box(s, 4.2, y, 2.05, 0.78, [[b(cby)]], fill="E7ECF5", line=NAVY, size=11)
    arrow(s, 6.28, y + 0.39, 6.52, y + 0.39, NAVY, 1.75)
    box(s, 6.55, y, 2.65, 0.78, [[b("✗ ", ATK), (res, {})]], fill="FFFFFF", line="D9D9D9", size=11, align=PP_ALIGN.LEFT)
big_picture(s, 5.75, "Every check sits before the state is updated: the attacker can make a message fail, but can't desynchronise or corrupt the session.", 0.8)

# 23. Padding chart
s = new_slide("What Encryption Doesn't Hide: Length",
              "Afzal et al. showed packet sizes reveal user activity. Padding to 64-byte blocks makes 'ok' and 'Meet at the lab at 6.' the same 80 bytes.")
cd = CategoryChartData()
cd.categories = ["1 B", "10 B", "50 B", "63 B", "64 B", "100 B", "200 B"]
cd.add_series("Unpadded", (17, 26, 66, 79, 80, 116, 216))
cd.add_series("Padded to 64 B", (80, 80, 80, 80, 144, 144, 272))
gf = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.85), Inches(1.45), Inches(5.4), Inches(4.3), cd)
ch = gf.chart
ch.has_legend = True; ch.legend.position = XL_LEGEND_POSITION.TOP; ch.legend.include_in_layout = False
ch.legend.font.size = Pt(11); ch.legend.font.name = BODY_FONT
ch.has_title = True; ch.chart_title.text_frame.text = "Ciphertext size (bytes) vs plaintext length"
tr = ch.chart_title.text_frame.paragraphs[0].runs[0]; _font(tr, 12, INK, True)
for ser, col in zip(ch.plots[0].series, [SRV, NAVY]):
    ser.format.fill.solid(); ser.format.fill.fore_color.rgb = rgb(col)
pl = ch.plots[0]; pl.has_data_labels = True; pl.data_labels.font.size = Pt(9); pl.data_labels.position = XL_LABEL_POSITION.OUTSIDE_END
pl.gap_width = 60
ch.value_axis.has_major_gridlines = True
ch.value_axis.major_gridlines.format.line.color.rgb = rgb("E0E0E0")
ch.value_axis.tick_labels.font.size = Pt(10); ch.category_axis.tick_labels.font.size = Pt(10)
ch.value_axis.format.line.fill.background()
box(s, 6.5, 1.55, 2.7, 1.55, [[b("Running example", NAVY)], [mono("\"ok\"", INK, 11), (" 2 B → 80 B", {})],
    [mono("\"Meet at…6.\"", INK, 11), (" 21 B → 80 B", {})], [("Same size on the wire", {"bold": True, "color": OK})]],
    fill="F2F2F2", size=12, align=PP_ALIGN.LEFT)
box(s, 6.5, 3.3, 2.7, 1.2, [[b("Cost", NAVY)], "Up to 63 extra bytes per message"], fill="FFFFFF", line="D9D9D9", size=12, align=PP_ALIGN.LEFT)
box(s, 6.5, 4.7, 2.7, 1.05, [[b("Still visible", ATK)], "Timing, message count, who talks to whom"], fill=ATK_L, size=12, align=PP_ALIGN.LEFT)
big_picture(s, 5.95, "Content security and metadata privacy are different problems; this project addresses length only and is honest about the rest.")

# 24. Architecture
s = new_slide("System Architecture",
              "All crypto runs in the browser. The relay is a small Next.js route that only stores public bundles and forwards ciphertext. It logs everything it sees so users can inspect it.")
for xx, n, c, l in [(0.85, "Device A (Alice's browser)", ALICE, ALICE_L), (6.35, "Device B (Bob's browser)", BOB, BOB_L)]:
    box(s, xx, 1.45, 2.85, 4.3, "", fill=l, line=c)
    text(s, xx + 0.1, 1.5, 2.65, 0.35, [[b(n, c)]], size=12, align=PP_ALIGN.CENTER)
    box(s, xx + 0.15, 1.9, 2.55, 0.55, [[b("React UI")], [("3 modes + explanations", {"size": 10})]], fill="FFFFFF", size=11)
    layers = ["device.ts  sessions, TOFU", "ratchet.ts  Double Ratchet", "x3dh.ts  handshake", "identity.ts  keys, fingerprints", "primitives.ts  Web Crypto"]
    for j, lay in enumerate(layers):
        box(s, xx + 0.15, 2.6 + j * 0.5, 2.55, 0.42, [mono(lay, INK, 9)], fill="FFFFFF", line="D9D9D9", size=10, line_w=0.75)
    text(s, xx + 0.1, 5.15, 2.65, 0.5, [[("private keys never leave", {"italic": True, "size": 10, "color": c})]], align=PP_ALIGN.CENTER)
box(s, 3.95, 2.3, 2.15, 2.5, [[b("Relay server", SRV)], [mono("/api/relay", INK, 9)], "", "public bundles", "mailboxes of envelopes", "server log", "",
    [("HTTPS on the LAN; 4-letter room code; 1 s polling", {"size": 9, "color": MUTED})]], fill=SRV_L, line=SRV, size=11)
arrow(s, 3.72, 3.3, 3.93, 3.3, ALICE, 2, both=True)
arrow(s, 6.12, 3.3, 6.33, 3.3, BOB, 2, both=True)
text(s, 3.95, 4.9, 2.15, 0.7, [[("ciphertext + public keys only", {"size": 10, "bold": True, "color": SRV})]], align=PP_ALIGN.CENTER)
big_picture(s, 5.95, "TypeScript + Next.js; no custom crypto: ECDH/ECDSA P-256, HKDF and HMAC-SHA256, AES-256-GCM, all from the browser's Web Crypto API.")

# 25. App modes
s = new_slide("The App: Three Ways to Learn It",
              "Chat Mode for the attack lab, Two Devices for a real conversation over Wi-Fi, Key Gen for the step-by-step trace.")
modes = [("Chat Mode", ALICE, ["Alice and Bob on one screen", "Bob can be offline", "Hold a message to deliver it late", "Padding toggle",
                               "Attack lab: key swap, reinstall, phone seizure", "'What just happened' narration"]),
         ("Two Devices", BOB, ["Two real phones/laptops on Wi-Fi", "Join with a 4-letter code", "Each device keeps its own keys",
                               "'What the server sees' panel", "Reload = new keys → warning"]),
         ("Key Gen Process", NAVY, ["22-step trace of one real run", "Algorithm, input, output, check, failure mode",
                                    "4 attacks that must fail", "Forward-secrecy and safety-number checks", "Paper behind each step"])]
for i, (n, c, its) in enumerate(modes):
    x = 0.85 + i * 2.83
    box(s, x, 1.45, 2.65, 0.6, [[b(n)]], fill=c, color="FFFFFF", size=15)
    box(s, x, 2.15, 2.65, 3.6, its, fill="FFFFFF", line="D9D9D9", size=14, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP,
        bullets=True, space_after=6, margin=0.12)
big_picture(s, 5.95, "Every action is narrated in plain language: what the app did, why it matters, and what to try next.")

# 26. Results
s = new_slide("Results",
              "19 of 19 automated tests pass. Timings are medians over 200 sessions on a Ryzen 7 7735HS laptop in Node.js 20, same Web Crypto API as the browser.")
stats = [("19/19", "tests pass", OK), ("1.79 ms", "start a chat (X3DH)", NAVY), ("0.23 ms", "each later message", NAVY), ("593 B", "first message on the wire", SRV)]
for i, (v, l, c) in enumerate(stats):
    x = 0.85 + i * 2.12
    box(s, x, 1.45, 1.95, 1.15, [[(v, {"bold": True, "size": 26, "color": c})], [(l, {"size": 11, "color": MUTED})]], fill="F2F2F2", size=12)
cd = CategoryChartData()
cd.categories = ["Identity", "Device setup", "First send", "First receive", "Receive + DH step", "Send (chain)", "Receive (chain)"]
cd.add_series("Median ms", (0.47, 1.50, 1.79, 1.62, 0.82, 0.23, 0.23))
gf = s.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED, Inches(0.85), Inches(2.75), Inches(4.6), Inches(3.05), cd)
ch = gf.chart; ch.has_legend = False
ch.has_title = True; ch.chart_title.text_frame.text = "Median time per operation (ms)"
_font(ch.chart_title.text_frame.paragraphs[0].runs[0], 12, INK, True)
ser = ch.plots[0].series[0]; ser.format.fill.solid(); ser.format.fill.fore_color.rgb = rgb(NAVY)
pl = ch.plots[0]; pl.has_data_labels = True; pl.data_labels.font.size = Pt(9); pl.data_labels.position = XL_LABEL_POSITION.OUTSIDE_END
pl.gap_width = 50
ch.category_axis.reverse_order = True
ch.category_axis.tick_labels.font.size = Pt(10); ch.value_axis.tick_labels.font.size = Pt(9)
ch.value_axis.has_major_gridlines = True; ch.value_axis.major_gridlines.format.line.color.rgb = rgb("E0E0E0")
tests = [("Identity + prekeys", 3), ("X3DH", 2), ("Double Ratchet", 6), ("Compromise", 1), ("Trust", 2), ("Walkthrough", 1), ("Relay", 4)]
text(s, 5.65, 2.75, 3.55, 0.3, [[b("Test groups (all passing)", NAVY)]], size=12)
for i, (n, k) in enumerate(tests):
    y = 3.1 + i * 0.38
    text(s, 5.65, y, 2.3, 0.32, n, size=11, anchor=MSO_ANCHOR.MIDDLE)
    for j in range(k):
        box(s, 7.95 + j * 0.2, y + 0.07, 0.16, 0.18, "", fill=OK, shape=MSO_SHAPE.RECTANGLE)
text(s, 5.65, 5.8 - 0.05, 3.55, 0.35, "", size=9)
big_picture(s, 5.95, "Security costs well under a millisecond per message, far below the 5–12 ms per message reported for the Java (JCA) implementation.")

# 27. Limitations & future work
s = new_slide("Limitations and Future Work")
box(s, 0.85, 1.45, 4.05, 0.5, [[b("Limitations")]], fill=ATK_L, line=ATK, size=15, color=ATK)
box(s, 0.85, 2.05, 4.05, 3.7, ["Educational prototype; not audited", "Keys and relay are in memory only; reload = new device",
                               "P-256 instead of X25519/Ed25519, so not Signal-compatible", "JavaScript can't guarantee erased memory is gone",
                               "Signed prekeys not rotated; one-time prekeys not refilled", "Padding hides length, not timing or count"],
    fill="FFFFFF", line="D9D9D9", size=14, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, bullets=True, space_after=8, margin=0.12)
box(s, 5.15, 1.45, 4.05, 0.5, [[b("Future work")]], fill=OK_L, line=OK, size=15, color=OK)
box(s, 5.15, 2.05, 4.05, 3.7, ["Persistent, non-extractable key storage", "Prekey rotation and replenishment",
                               "X25519 / Ed25519 once supported everywhere", "Post-quantum hybrid handshake (PQXDH)",
                               "Group chats with MLS (TreeKEM)", "Formal verification with ProVerif or Tamarin"],
    fill="FFFFFF", line="D9D9D9", size=14, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, bullets=True, space_after=8, margin=0.12)
big_picture(s, 5.95, "The protocol core is complete; what remains is production engineering and the next generation of primitives.")

# 28. Conclusion
s = new_slide("Conclusion",
              "Return to the opening question: the thief reads only the current chain window and is locked out after one reply.")
recap = [("Authenticate", "signed prekeys + identity certificates stop a lying server; safety numbers catch first-contact MITM"),
         ("Establish key", "X3DH gives the same SK to Alice and an offline Bob, with nothing secret on the wire"),
         ("Ratchet", "one key per message; every reply mixes in fresh DH secrets"),
         ("Encrypt", "AES-256-GCM with both identities as AAD: no tampering, no identity mix-up"),
         ("Delete", "message keys, ephemeral keys and one-time prekeys are erased after use")]
for i, (h, d) in enumerate(recap):
    y = 1.5 + i * 0.75
    circle(s, 0.9, y + 0.05, 0.5, str(i + 1), NAVY, size=14)
    text(s, 1.55, y, 1.9, 0.6, [[b(h, NAVY)]], size=14, anchor=MSO_ANCHOR.MIDDLE)
    text(s, 3.45, y, 5.75, 0.6, d, size=12, anchor=MSO_ANCHOR.MIDDLE)
box(s, 0.85, 5.35, 8.35, 1.15, [[b("Answer to the opening question: ", NAVY),
    ("a thief who steals Bob's phone reads only the messages on the current chain, nothing from before, and nothing after the next reply. All of it is visible and testable in the app.", {})]],
    fill="F2F2F2", size=13, align=PP_ALIGN.LEFT)

# 29. References
s = new_slide("References")
refs = ["T. Frosch et al., \"How Secure is TextSecure?,\" IEEE EuroS&P, 2016.",
        "N. Unger et al., \"SoK: Secure Messaging,\" IEEE S&P, 2015.",
        "Y. Shen, \"End-to-End Encrypted Messaging Based on PGP with Forward Secrecy,\" J. Phys.: Conf. Ser., 2021.",
        "Ab Halim et al., \"SAKTI©: Secured Chatting Tool Through Forward Secrecy,\" J. Adv. Res. Appl. Sci. Eng. Technol., 2025.",
        "A. Afzal et al., \"Encrypted Network Traffic Analysis of ... Signal Messenger App,\" Applied Sciences, 2021.",
        "R. Canetti, S. Halevi, J. Katz, \"A Forward-Secure Public-Key Encryption Scheme,\" EUROCRYPT, 2003.",
        "M. Green, I. Miers, \"Forward Secure Asynchronous Messaging from Puncturable Encryption,\" IEEE S&P, 2015.",
        "J. Wei et al., \"Communication-Efficient and Fine-Grained Forward-Secure Asynchronous Messaging,\" IEEE/ACM ToN, 2021.",
        "A. R. Onik et al., \"A Systematic Literature Review of Secure Instant Messaging Applications ...,\" ACM CSUR, 2025.",
        "Afreen and Ivaturi, \"A Systematic Literature Review on E2E Cryptographic Protocols in Secure Messaging,\" 2025.",
        "Adebayo, \"End-to-End Secure Messaging with PFS in JCA,\" 2025.",
        "M. Marlinspike, T. Perrin, \"The X3DH Key Agreement Protocol\" and \"The Double Ratchet Algorithm,\" Signal, 2016."]
text(s, 0.95, 1.5, 8.2, 5.2, [[(f"[{i+1}] ", {"bold": True}), (r, {})] for i, r in enumerate(refs)], size=13, space_after=7)

# 30. Thank you
s = new_slide("")
text(s, 0.9, 3.4, 8.3, 0.9, [[("THANK YOU", {"size": 32})]], font=TITLE_FONT, align=PP_ALIGN.CENTER)

prs.save(OUT)
print("saved", OUT, len(prs.slides), "slides")
