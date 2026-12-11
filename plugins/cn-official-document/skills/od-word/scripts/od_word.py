#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""od_word.py —— 将带元数据的 Markdown 文稿排版为符合 GB/T 9704-2012 的党政机关公文 .docx（内置合规校验）

用法：
  python3 od_word.py 文稿.md -o 输出.docx
  cat 文稿.md | python3 od_word.py - -o 输出.docx
  python3 od_word.py 文稿.md -o 输出.docx --font-profile macos --json
"""
import argparse
import json
import os
import re
import sys

try:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_LINE_SPACING, WD_TAB_ALIGNMENT
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt, RGBColor
    _DOCX_IMPORT_ERR = None
except ImportError as exc:
    Document = None
    WD_ALIGN_PARAGRAPH = None
    WD_BREAK = None
    WD_LINE_SPACING = None
    WD_TAB_ALIGNMENT = None
    OxmlElement = None
    qn = None
    Mm = None
    Pt = None
    RGBColor = None
    _DOCX_IMPORT_ERR = exc

VALID_FORMATS = ('standard', 'letter', 'command', 'minutes')
KNOWN_META_KEYS = frozenset({
    'type', 'format', 'org', 'suffix', 'mark', 'mark_size', 'header',
    'copy_no', 'secret', 'urgency', 'number', 'signer', 'title', 'to',
    'attachments', 'attendees', 'absent', 'observers', 'sign', 'sign_org',
    'seal', 'date', 'note', 'to_banji', 'cc', 'printer', 'print_date',
    'attachment',
})
META_KEY_ALIASES = {
    'doc_type': 'type',
    'doctype': 'type',
    'doc_no': 'number',
    'author': 'org',
    'recipient': 'to',
    'to_org': 'to',
}

FONT_PROFILES = {
    'gb2312': {
        'fs': '仿宋_GB2312',
        'hei': '黑体',
        'kai': '楷体_GB2312',
        'xbs': '方正小标宋简体',
        'song': '宋体',
        'latin': 'Times New Roman',
    },
    'macos': {
        'fs': 'STFangsong',
        'hei': 'STHeiti',
        'kai': 'STKaiti',
        'xbs': 'STSong',
        'song': 'Songti SC',
        'latin': 'Times New Roman',
    },
}

SZ3, SZ2, SZ4 = 16, 22, 14  # 3号 / 2号 / 4号（磅）
LINE = 28                   # 固定行距 28 磅（每面 22 行）
TEXT_W = 442.2              # 版心宽 156 mm（磅）
RED = 'FF0000'
ALIGN = {
    'left': WD_ALIGN_PARAGRAPH.LEFT,
    'center': WD_ALIGN_PARAGRAPH.CENTER,
    'right': WD_ALIGN_PARAGRAPH.RIGHT,
    'both': WD_ALIGN_PARAGRAPH.JUSTIFY,
} if WD_ALIGN_PARAGRAPH is not None else {}

HEAD = [
    re.compile(r'^[一二三四五六七八九十]+、'),
    re.compile(r'^（[一二三四五六七八九十]+）'),
    re.compile(r'^\d+[\.．]'),
    re.compile(r'^（\d+）'),
]


def style_run(r, east, size, bold=False, color=None, latin='Times New Roman'):
    r.font.size = Pt(size)
    r.font.bold = bold
    if color:
        r.font.color.rgb = RGBColor.from_string(color)
    rPr = r._element.get_or_add_rPr()
    rf = rPr.find(qn('w:rFonts'))
    if rf is None:
        rf = OxmlElement('w:rFonts')
        rPr.insert(0, rf)
    for attr in ('w:ascii', 'w:hAnsi', 'w:cs'):
        rf.set(qn(attr), latin)
    rf.set(qn('w:eastAsia'), east)


def para(container, align='left', first=None, left=0, right=0, before=0, after=0,
         line=LINE, border=None, tabs=None, first_chars=None, keep_next=False, reuse=False):
    p = container.paragraphs[0] if reuse else container.add_paragraph()
    if border:
        pPr = p._p.get_or_add_pPr()
        b = OxmlElement('w:pBdr')
        for side in ('top', 'bottom'):
            if side in border:
                val, sz, space = border[side]
                e = OxmlElement('w:' + side)
                e.set(qn('w:val'), val)
                e.set(qn('w:sz'), str(sz))
                e.set(qn('w:space'), str(space))
                e.set(qn('w:color'), RED)
                b.append(e)
        pPr.append(b)
    pf = p.paragraph_format
    pf.alignment = ALIGN[align]
    if first is not None:
        pf.first_line_indent = Pt(first)
    if left:
        pf.left_indent = Pt(left)
    if right:
        pf.right_indent = Pt(right)
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing = Pt(line)
    pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY
    pf.widow_control = False
    pf.keep_with_next = keep_next
    if tabs:
        for t in tabs:
            pf.tab_stops.add_tab_stop(Pt(t), WD_TAB_ALIGNMENT.RIGHT)
    if first_chars:
        ind = p._p.get_or_add_pPr().find(qn('w:ind'))
        if ind is not None:
            ind.set(qn('w:firstLineChars'), str(first_chars))
    return p


def runs(p, segs, size=SZ3, color=None, latin='Times New Roman'):
    for text, east, bold in segs:
        if text == '\t':
            p.add_run('\t')
            continue
        r = p.add_run(text)
        style_run(r, east, size, bold, color, latin)


def text_w(s, sz=SZ3):
    return sum(sz if ord(c) > 255 else sz * 0.5 for c in s)


def norm_date(s):
    m = re.match(r'^\s*(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$', s or '')
    return '%s年%d月%d日' % (m.group(1), int(m.group(2)), int(m.group(3))) if m else (s or '').strip()


def norm_doc_no(s):
    s = (s or '').strip()
    s = re.sub(r'[\[\(【（](\d{4})[\]\)】）]', r'〔\1〕', s)
    return s


def split_title(t, limit=22):
    if '|' in t:
        return [s.strip() for s in t.split('|') if s.strip()]
    if len(t) <= limit:
        return [t]
    k = -(-len(t) // limit)
    lines = []
    start = 0
    total = len(t)
    for j in range(1, k):
        target = round(total * j / k)
        best = None
        for d in range(0, 6):
            for pos in (target - d, target + d):
                if start < pos < total and t[pos - 1] in '的于和与及、，':
                    best = pos
                    break
                if start < pos < total - 1 and t[pos:pos + 2] in ('关于', '对于', '为了'):
                    best = pos
                    break
            if best:
                break
        pos = best or target
        lines.append(t[start:pos])
        start = pos
    lines.append(t[start:])
    return lines


class JsonFriendlyParser(argparse.ArgumentParser):
    def __init__(self, *args, json_mode=False, **kwargs):
        self._json_mode = json_mode
        super().__init__(*args, **kwargs)

    def error(self, message):
        if self._json_mode:
            print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
            sys.exit(2)
        super().error(message)


def parse(text):
    meta = {}
    lines = text.replace('\r\n', '\n').split('\n')
    i = 0
    if lines and lines[0].strip() == '---':
        i = 1
        closed = False
        while i < len(lines):
            if lines[i].strip() == '---':
                closed = True
                break
            if ':' in lines[i] and not lines[i].lstrip().startswith('#'):
                k, v = lines[i].split(':', 1)
                key = k.strip()
                raw_val = v.strip()
                if (raw_val.startswith('[') and not raw_val.endswith(']')) or (raw_val.startswith('{') and not raw_val.endswith('}')):
                    raise ValueError(f'YAML frontmatter 第 {i + 1} 行 "{key}" 存在未闭合的括号语法: {raw_val}')
                meta[key] = raw_val.strip('"').strip("'")
            i += 1
        if not closed:
            raise ValueError('YAML frontmatter 缺少结束分隔符 ---')
        i += 1
    return meta, lines[i:]


def validate_input(raw, meta, body):
    if not raw.strip():
        raise ValueError('输入文稿为空')
    unknown = [k for k in meta if k not in KNOWN_META_KEYS]
    if unknown:
        hints = [
            f'{k} -> 请改用 {META_KEY_ALIASES[k]}' if k in META_KEY_ALIASES else k
            for k in unknown
        ]
        raise ValueError(f'YAML frontmatter 存在不支持的字段: {", ".join(hints)}（支持字段: {", ".join(sorted(KNOWN_META_KEYS))}）')
    fmt = (meta.get('format') or 'standard').strip()
    if fmt not in VALID_FORMATS:
        raise ValueError(f'无效的 format "{fmt}"，可选值: {", ".join(VALID_FORMATS)}')
    if meta.get('mark_size'):
        try:
            ms = int(meta['mark_size'])
        except ValueError:
            raise ValueError(f'mark_size 必须为正整数，当前值: {meta["mark_size"]}')
        if ms <= 0:
            raise ValueError(f'mark_size 必须为正整数，当前值: {meta["mark_size"]}')
    is_att = bool(meta.get('attachment'))
    if not is_att and not meta.get('title'):
        raise ValueError('缺少必需元数据 title（请在 YAML frontmatter 中提供 title）')
    if is_att and not meta.get('title') and not body:
        raise ValueError('附件文稿为空（请提供正文内容或 title）')
    return fmt


def collect_build_warnings(meta, body):
    warnings = []
    is_att = bool(meta.get('attachment'))
    if not is_att and not meta.get('org') and meta.get('header', '') != 'none':
        warnings.append({
            'code': 'MISSING_ORG',
            'message': '未提供 org，已跳过红头版头生成（如需无红头文稿可显式设置 header: none）',
        })
    non_empty_body = [ln for ln in body if ln.strip()]
    if not non_empty_body:
        warnings.append({
            'code': 'EMPTY_BODY',
            'message': '正文内容为空，仅生成公文版头/标题框架',
        })
        return warnings

    bold_lines, heading_lines, list_lines, other_md_lines = [], [], [], []
    for idx, raw_ln in enumerate(body, 1):
        s = raw_ln.strip()
        if not s or s.startswith('|') or s == '\\newpage' or re.match(r'^\[\[附件\s*\d*\s*.*?\]\]$', s):
            continue
        if re.search(r'(\*\*.+?\*\*|__.+?__)', s):
            bold_lines.append(idx)
        if re.match(r'^#+\s+', s):
            heading_lines.append(idx)
        if re.match(r'^[-*+]\s+', s):
            list_lines.append(idx)
        if re.match(r'^>\s+', s) or re.search(r'`[^`]+`', s) or re.search(r'\[[^\]]+\]\([^)]+\)', s):
            other_md_lines.append(idx)

    if bold_lines:
        warnings.append({
            'code': 'MARKDOWN_BOLD',
            'lines': bold_lines,
            'message': f'正文第 {bold_lines} 行包含 Markdown 加粗（** / __），已自动剥离（公文正文不使用加粗）',
        })
    if heading_lines:
        warnings.append({
            'code': 'MARKDOWN_HEADING',
            'lines': heading_lines,
            'message': f'正文第 {heading_lines} 行包含 Markdown 标题（#），已剥离井号（请改用 一、/（一）/1./（1））',
        })
    if list_lines:
        warnings.append({
            'code': 'MARKDOWN_LIST',
            'lines': list_lines,
            'message': f'正文第 {list_lines} 行包含 Markdown 无序列表（-/ * / +），未作列表转换（请改用 1. /（1））',
        })
    if other_md_lines:
        warnings.append({
            'code': 'MARKDOWN_SYNTAX',
            'lines': other_md_lines,
            'message': f'正文第 {other_md_lines} 行包含引用/代码/链接等 Markdown 语法，公文排版将原样保留字符',
        })
    return warnings


def setup_page(doc, fmt, fonts):
    st = doc.styles['Normal']
    st.font.name = fonts['latin']
    st.font.size = Pt(SZ3)
    st.element.rPr.rFonts.set(qn('w:eastAsia'), fonts['fs'])
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    sec.top_margin, sec.bottom_margin = Mm(37), Mm(35)
    sec.left_margin, sec.right_margin = Mm(28), Mm(26)
    sec.header_distance = Mm(15)
    sec.footer_distance = Mm(21)
    dg = sec._sectPr.find(qn('w:docGrid'))
    if dg is None:
        dg = OxmlElement('w:docGrid')
        sec._sectPr.append(dg)
    dg.set(qn('w:type'), 'linesAndChars')
    dg.set(qn('w:linePitch'), '579')
    dg.set(qn('w:charSpace'), '-849')
    doc.settings.odd_and_even_pages_header_footer = True

    def pagenum(footer, align, indent_side):
        p = footer.paragraphs[0]
        pf = p.paragraph_format
        pf.alignment = ALIGN[align]
        if indent_side == 'right':
            pf.right_indent = Pt(SZ4)
        else:
            pf.left_indent = Pt(SZ4)
        pf.line_spacing = Pt(20)
        pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY
        for t in ('— ', None, ' —'):
            if t:
                r = p.add_run(t)
                style_run(r, fonts['song'], SZ4, latin=fonts['song'])
            else:
                for kind in ('begin', 'instr', 'end'):
                    r = p.add_run()
                    style_run(r, fonts['song'], SZ4, latin=fonts['song'])
                    if kind == 'instr':
                        it = OxmlElement('w:instrText')
                        it.set(qn('xml:space'), 'preserve')
                        it.text = ' PAGE '
                        r._r.append(it)
                    else:
                        fc = OxmlElement('w:fldChar')
                        fc.set(qn('w:fldCharType'), kind)
                        r._r.append(fc)

    sec.footer.is_linked_to_previous = False
    pagenum(sec.footer, 'right', 'right')
    pagenum(sec.even_page_footer, 'left', 'left')
    if fmt == 'letter':
        sec.different_first_page_header_footer = True
        p = sec.first_page_footer.paragraphs[0]
        pPr = p._p.get_or_add_pPr()
        b = OxmlElement('w:pBdr')
        e = OxmlElement('w:top')
        e.set(qn('w:val'), 'thinThickSmallGap')
        e.set(qn('w:sz'), '12')
        e.set(qn('w:space'), '1')
        e.set(qn('w:color'), RED)
        b.append(e)
        pPr.append(b)
        p.paragraph_format.left_indent = Pt(-20)
        p.paragraph_format.right_indent = Pt(-20)
        sec.first_page_footer.is_linked_to_previous = False
    return sec


def build_header(doc, m, fmt, fonts):
    used = 0
    for key in ('copy_no', 'secret', 'urgency'):
        if m.get(key):
            p = para(doc, 'left')
            runs(p, [(m[key], fonts['hei'], False)], latin=fonts['latin'])
            used += 1
    typ = m.get('type', '')
    if m.get('mark'):
        mark = m['mark']
    elif typ == '纪要' or fmt == 'minutes':
        mark = m['org'] if m['org'].endswith('纪要') else m['org'] + '纪要'
    elif fmt == 'command':
        mark = m['org'] if m['org'].endswith(('命令', '令')) else m['org'] + '命令'
    elif fmt == 'letter':
        mark = m['org']
    else:
        mark = m['org'] + m.get('suffix', '文件')

    mlines = [s.strip() for s in mark.split('|') if s.strip()]
    size = int(m['mark_size']) if m.get('mark_size') else min(42, max(26, int(TEXT_W / max(len(s) for s in mlines))))
    doc_no = norm_doc_no(m.get('number'))
    has_no = bool(doc_no)

    for idx, ml in enumerate(mlines):
        last = idx == len(mlines) - 1
        border = None
        if fmt == 'letter' and last:
            border = {'bottom': ('thickThinSmallGap', 18, 11)}
        elif fmt != 'command' and last and not has_no and not m.get('signer'):
            border = {'bottom': ('single', 12, 11)}

        before = 0
        if idx == 0:
            if fmt == 'letter':
                before = 0
            elif fmt == 'command':
                before = max(0, 56 - used * LINE)
            else:
                before = max(0, 99 - used * LINE)

        p = para(
            doc, 'center', before=before, border=border, line=size + 14,
            left=-20 if (fmt == 'letter' and last) else 0,
            right=-20 if (fmt == 'letter' and last) else 0,
        )
        runs(p, [(ml, fonts['xbs'], False)], size=size, color=RED, latin=fonts['latin'])

    if fmt == 'command':
        if has_no:
            p = para(doc, 'center', before=2 * LINE)
            runs(p, [(doc_no, fonts['fs'], False)], latin=fonts['latin'])
        return

    if has_no:
        signer = m.get('signer')
        if fmt == 'letter':
            p = para(doc, 'right', before=0)
            runs(p, [(doc_no, fonts['fs'], False)], latin=fonts['latin'])
        elif signer:
            p = para(doc, 'left', before=2 * LINE, left=SZ3, tabs=[TEXT_W - SZ3],
                     border={'bottom': ('single', 12, 11)})
            runs(p, [(doc_no, fonts['fs'], False), ('\t', fonts['fs'], False),
                     ('签发人：', fonts['fs'], False), (signer, fonts['kai'], False)],
                 latin=fonts['latin'])
        else:
            p = para(doc, 'center', before=2 * LINE, border={'bottom': ('single', 12, 11)})
            runs(p, [(doc_no, fonts['fs'], False)], latin=fonts['latin'])
    elif m.get('signer') and fmt != 'letter':
        p = para(doc, 'right', before=2 * LINE, right=SZ3, border={'bottom': ('single', 12, 11)})
        runs(p, [('签发人：', fonts['fs'], False), (m['signer'], fonts['kai'], False)], latin=fonts['latin'])


def add_title(doc, m, has_header, fmt, fonts):
    lines = split_title(m['title'])
    for i, t in enumerate(lines):
        before = (2 * LINE if has_header else 0) if i == 0 else 0
        if fmt == 'command' and i == 0 and has_header:
            before = 2 * LINE
        p = para(doc, 'center', before=before, line=30, keep_next=True)
        runs(p, [(t, fonts['xbs'], False)], size=SZ2, latin=fonts['latin'])


def add_body_line(doc, line, fonts):
    s = re.sub(r'\*\*|__', '', line.strip())
    s = re.sub(r'^#+\s*', '', s)
    lvl = next((i + 1 for i, rx in enumerate(HEAD) if rx.match(s)), 0)
    p = para(doc, 'both', first=2 * SZ3, first_chars=200, keep_next=(lvl in (1, 2)))
    if lvl in (1, 2):
        font = fonts['hei'] if lvl == 1 else fonts['kai']
        mm = re.match(r'^(.{1,42}?[。：:])(.+)$', s)
        if mm:
            runs(p, [(mm.group(1), font, False), (mm.group(2), fonts['fs'], False)], latin=fonts['latin'])
        elif len(s) <= 42 and not s.endswith('。'):
            runs(p, [(s, font, False)], latin=fonts['latin'])
        else:
            runs(p, [(s, fonts['fs'], False)], latin=fonts['latin'])
    else:
        runs(p, [(s, fonts['fs'], False)], latin=fonts['latin'])


def add_table(doc, rows, fonts):
    n = max(len(r) for r in rows)
    t = doc.add_table(rows=len(rows), cols=n)
    t.autofit = False
    for ri, r in enumerate(rows):
        for ci in range(n):
            c = t.cell(ri, ci)
            c.width = Pt(TEXT_W / n)
            tcPr = c._tc.get_or_add_tcPr()
            b = OxmlElement('w:tcBorders')
            for side in ('top', 'left', 'bottom', 'right'):
                e = OxmlElement('w:' + side)
                e.set(qn('w:val'), 'single')
                e.set(qn('w:sz'), '4')
                e.set(qn('w:color'), '000000')
                b.append(e)
            tcPr.append(b)
            p = para(c, 'center', line=22, reuse=True)
            val = r[ci] if ci < len(r) else ''
            runs(p, [(val, fonts['hei'] if ri == 0 else fonts['fs'], False)],
                 size=SZ4, latin=fonts['latin'])
    para(doc, 'left', line=14)


def attachment_page(doc, no, title, fonts):
    p = doc.add_paragraph()
    p.add_run().add_break(WD_BREAK.PAGE)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = Pt(1)
    p = para(doc, 'left')
    runs(p, [('附件' + (no or ''), fonts['hei'], False)], latin=fonts['latin'])
    para(doc, 'left')
    for t in split_title(title or ''):
        q = para(doc, 'center', line=30, keep_next=True)
        runs(q, [(t, fonts['xbs'], False)], size=SZ2, latin=fonts['latin'])
    para(doc, 'left')


def hanging(doc, label, items, fonts, before=LINE):
    lw = text_w(label)
    for i, t in enumerate(items):
        p = para(doc, 'left', before=before if i == 0 else 0,
                 left=2 * SZ3 + lw, first=-lw if i == 0 else 0)
        if i == 0:
            lbl_font = fonts['hei'] if label[:2] in ('出席', '请假', '列席') else fonts['fs']
            runs(p, [(label, lbl_font, False), (t, fonts['fs'], False)], latin=fonts['latin'])
        else:
            runs(p, [(t, fonts['fs'], False)], latin=fonts['latin'])


def add_banji(doc, m, fonts):
    to_bj, cc, pr = m.get('to_banji'), m.get('cc'), m.get('printer')
    if not to_bj and not cc and not pr:
        return
    upper_lines = []
    if to_bj:
        upper_lines.append(('主送：', to_bj.rstrip('。；;') + '。'))
    if cc:
        upper_lines.append(('抄送：', cc.rstrip('。；;') + '。'))
    rows = (1 if upper_lines else 0) + (1 if pr else 0)
    t = doc.add_table(rows=rows, cols=1)
    t.autofit = False
    tblPr = t._tbl.tblPr
    pp = OxmlElement('w:tblpPr')
    for k, v in (
        ('w:leftFromText', '0'), ('w:rightFromText', '0'),
        ('w:vertAnchor', 'margin'), ('w:horzAnchor', 'margin'),
        ('w:tblpXSpec', 'center'), ('w:tblpYSpec', 'bottom'),
    ):
        pp.set(qn(k), v)
    tblPr.insert(1 if tblPr.find(qn('w:tblStyle')) is not None else 0, pp)
    mar = OxmlElement('w:tblCellMar')
    for side in ('left', 'right'):
        e = OxmlElement('w:' + side)
        e.set(qn('w:w'), '0')
        e.set(qn('w:type'), 'dxa')
        mar.append(e)
    look = tblPr.find(qn('w:tblLook'))
    if look is not None:
        look.addprevious(mar)
    else:
        tblPr.append(mar)

    def borders(cell, top, bottom):
        cell.width = Pt(TEXT_W)
        tcPr = cell._tc.get_or_add_tcPr()
        b = OxmlElement('w:tcBorders')
        for side, v in (('top', top), ('bottom', bottom)):
            e = OxmlElement('w:' + side)
            if v:
                e.set(qn('w:val'), 'single')
                e.set(qn('w:sz'), str(v))
                e.set(qn('w:color'), '000000')
            else:
                e.set(qn('w:val'), 'nil')
            b.append(e)
        tcPr.append(b)

    r_idx = 0
    if upper_lines:
        c = t.cell(r_idx, 0)
        borders(c, 8, None)
        for li, (lbl, val) in enumerate(upper_lines):
            p = para(c, 'left', left=SZ4 + text_w(lbl, SZ4), first=-text_w(lbl, SZ4),
                     right=SZ4, line=LINE, reuse=(li == 0))
            runs(p, [(lbl + val, fonts['fs'], False)], size=SZ4, latin=fonts['latin'])
        r_idx += 1
    if pr:
        c = t.cell(r_idx, 0)
        borders(c, 6 if upper_lines else 8, 8)
        p = para(c, 'left', left=SZ4, right=SZ4, tabs=[TEXT_W - SZ4], line=LINE, reuse=True)
        pd = norm_date(m.get('print_date') or m.get('date', ''))
        runs(p, [(pr, fonts['fs'], False), ('\t', fonts['fs'], False),
                 (pd + '印发', fonts['fs'], False)], size=SZ4, latin=fonts['latin'])
    a = doc.add_paragraph()
    a.paragraph_format.line_spacing = Pt(1)
    a.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
    a.paragraph_format.space_after = Pt(0)


def build(meta, body, out, font_profile='gb2312'):
    if Document is None:
        raise RuntimeError(f'缺少依赖 python-docx，请先安装: pip install python-docx ({_DOCX_IMPORT_ERR})')
    fonts = FONT_PROFILES[font_profile]
    m = meta
    fmt = (m.get('format') or 'standard').strip()
    if fmt not in VALID_FORMATS:
        raise ValueError(f'无效的 format "{fmt}"，可选值: {", ".join(VALID_FORMATS)}')
    if fmt == 'standard' and m.get('type') == '纪要':
        fmt = 'minutes'
    doc = Document()
    setup_page(doc, fmt, fonts)
    if doc.paragraphs and not doc.paragraphs[0].text:
        doc.element.body.remove(doc.paragraphs[0]._p)

    is_att = bool(m.get('attachment'))
    has_header = bool(m.get('org')) and m.get('header', '') != 'none' and not is_att

    if is_att:
        attach_no = re.sub(r'^附件', '', m['attachment'])
        p = para(doc, 'left')
        runs(p, [('附件' + attach_no, fonts['hei'], False)], latin=fonts['latin'])
        para(doc, 'left')
        if m.get('title'):
            add_title(doc, m, False, fmt, fonts)
            para(doc, 'left')
    else:
        if has_header:
            build_header(doc, m, fmt, fonts)
        if m.get('title'):
            add_title(doc, m, has_header, fmt, fonts)
        if m.get('to'):
            to = m['to'] if m['to'].endswith(('：', ':')) else m['to'] + '：'
            p = para(doc, 'left', before=LINE)
            runs(p, [(to.replace(':', '：'), fonts['fs'], False)], latin=fonts['latin'])

    i = 0
    while i < len(body):
        ln = body[i].rstrip()
        if not ln.strip():
            i += 1
            continue
        mm = re.match(r'^\[\[附件\s*(\d*)\s*(.*?)\]\]$', ln.strip())
        if mm:
            attachment_page(doc, mm.group(1), mm.group(2), fonts)
            i += 1
            continue
        if ln.strip() == '\\newpage':
            p = doc.add_paragraph()
            p.add_run().add_break(WD_BREAK.PAGE)
            i += 1
            continue
        if ln.lstrip().startswith('|'):
            rows = []
            while i < len(body) and body[i].lstrip().startswith('|'):
                cells = [c.strip() for c in body[i].strip().strip('|').split('|')]
                if not all(re.match(r'^:?-{2,}:?$', c) for c in cells):
                    rows.append(cells)
                i += 1
            add_table(doc, rows, fonts)
            continue
        add_body_line(doc, ln, fonts)
        i += 1

    atts = [a.strip().rstrip('。；;') for a in m.get('attachments', '').split('|') if a.strip()]
    if atts and not is_att:
        if len(atts) == 1:
            hanging(doc, '附件：', atts, fonts)
        else:
            hanging(doc, '附件：', ['1. ' + atts[0]], fonts)
            for k, a in enumerate(atts[1:], 2):
                hanging(doc, '', [f'{k}. {a}'], fonts, before=0)

    for key, label in (('attendees', '出席：'), ('absent', '请假：'), ('observers', '列席：')):
        if m.get(key):
            hanging(doc, label, [m[key]], fonts, before=LINE if key == 'attendees' else 0)

    do_sign = m.get('sign', 'no' if (m.get('type') == '纪要' or fmt == 'minutes') else 'yes') != 'no'
    date = norm_date(m.get('date', ''))
    if do_sign and date and not is_att:
        seal = m.get('seal', 'yes') != 'no'
        rind = 4 * SZ3 if seal else 2 * SZ3
        orgs = [s.strip() for s in (m.get('sign_org') or re.sub(r'文件$', '', m.get('org', ''))).split('|') if s.strip()]
        dw = text_w(date)
        for k, org in enumerate(orgs):
            ow = text_w(org)
            p = para(doc, 'right', before=(2 * LINE if seal else LINE) if k == 0 else 0,
                     right=max(0, rind + (dw - ow) / 2), keep_next=True)
            runs(p, [(org, fonts['fs'], False)], latin=fonts['latin'])
        p = para(doc, 'right', right=rind, keep_next=bool(m.get('note')))
        runs(p, [(date, fonts['fs'], False)], latin=fonts['latin'])
        if m.get('note'):
            note = m['note'] if m['note'].startswith('（') else '（' + m['note'] + '）'
            p = para(doc, 'left', left=2 * SZ3)
            runs(p, [(note, fonts['fs'], False)], latin=fonts['latin'])

    if fmt != 'letter':
        add_banji(doc, m, fonts)

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    doc.core_properties.title = m.get('title', '')
    doc.core_properties.author = m.get('org', '')
    doc.save(out)
    return out


def _load_od_check():
    scripts_dir = os.path.dirname(os.path.abspath(__file__))
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    import od_check
    return od_check


def _plural(n, singular, plural=None):
    return f'{n} {singular if n == 1 else (plural or singular + "s")}'


def _fail(msg, json_mode, code=1):
    if json_mode:
        print(json.dumps({'ok': False, 'error': msg}, ensure_ascii=False))
    else:
        print(f'ERROR: {msg}', file=sys.stderr)
    sys.exit(code)


def main():
    json_mode = '--json' in sys.argv[1:]
    ap = JsonFriendlyParser(description='Markdown 文稿 -> GB/T 9704-2012 公文 .docx（含自动校验）', json_mode=json_mode)
    ap.add_argument('src', help='输入 Markdown 文稿路径，或使用 - 从标准输入读取')
    ap.add_argument('-o', '--out', help='输出 .docx 路径（默认同名 .docx；使用 - 时必填）')
    ap.add_argument('--font-profile', choices=list(FONT_PROFILES.keys()), default='gb2312',
                    help='字体配置：gb2312（国标默认）或 macos（本地预览兼容）')
    ap.add_argument('--no-check', action='store_true', help='跳过生成后的 GB/T 9704 合规校验')
    ap.add_argument('--validate-only', action='store_true', help='仅校验 frontmatter 与文稿结构，不生成 .docx 文件')
    ap.add_argument('--json', action='store_true', help='以 JSON 格式输出生成结果')
    args = ap.parse_args()

    try:
        if args.src == '-':
            if not args.out and not args.validate_only:
                _fail('使用标准输入 (-) 时必须通过 -o/--out 指定输出 .docx 路径', args.json)
            raw = sys.stdin.read()
        else:
            if not os.path.isfile(args.src):
                _fail(f'输入文件不存在: {args.src}', args.json)
            with open(args.src, encoding='utf-8') as fh:
                raw = fh.read()

        meta, body = parse(raw)
        fmt = validate_input(raw, meta, body)
        build_warnings = collect_build_warnings(meta, body)

        if args.validate_only:
            placeholders = sorted(set(re.findall(r'\[待[补核确认][^\]]*\]', raw)))
            res = {
                'ok': True,
                'validate_only': True,
                'title': meta.get('title', ''),
                'type': meta.get('type', ''),
                'format': fmt,
                'placeholders': placeholders,
                'warnings': build_warnings,
            }
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                print(f'VALID {args.src} (format {fmt}, {_plural(len(build_warnings), "warning")})')
                for w in build_warnings:
                    print(f'  [WARNING] {w["code"]}: {w["message"]}')
            return

        out = args.out or os.path.splitext(args.src)[0] + '.docx'
        if not out.lower().endswith('.docx'):
            _fail(f'输出路径须以 .docx 结尾，当前为: {out}', args.json)
        path = build(meta, body, out, font_profile=args.font_profile)
        placeholders = sorted(set(re.findall(r'\[待[补核确认][^\]]*\]', raw)))

        check_res = None
        if not args.no_check:
            od_check = _load_od_check()
            check_res = od_check.check_doc(path)
            para_count = check_res['paragraphs']
        else:
            para_count = len(Document(path).paragraphs)

        err_cnt = check_res['summary']['errors'] if check_res else 0
        check_warn_cnt = check_res['summary']['warnings'] if check_res else (1 if placeholders else 0)
        total_warns = len(build_warnings) + check_warn_cnt
        ok = err_cnt == 0

        res = {
            'ok': ok,
            'output': os.path.abspath(path),
            'title': meta.get('title', ''),
            'type': meta.get('type', ''),
            'format': fmt,
            'font_profile': args.font_profile,
            'paragraphs': para_count,
            'placeholders': placeholders,
            'warnings': build_warnings,
            'check': check_res,
        }
    except SystemExit:
        raise
    except Exception as exc:
        _fail(str(exc), args.json)

    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        status = 'OK' if res['ok'] else 'ERR'
        if check_res:
            meta_str = f'{_plural(para_count, "paragraph")}, {_plural(err_cnt, "error")}, {_plural(total_warns, "warning")}'
        else:
            meta_str = f'{_plural(para_count, "paragraph")}, check skipped'
            if build_warnings or placeholders:
                meta_str += f', {_plural(total_warns, "warning")}'
        print(f'{status} {res["output"]} ({meta_str})')
        for w in build_warnings:
            print(f'  [WARNING] {w["code"]}: {w["message"]}')
        if check_res:
            for it in check_res['issues']:
                print(f'  [{it["severity"].upper()}] {it["code"]}: {it["message"]}')
        elif placeholders:
            print(f'  [WARNING] PLACEHOLDERS: 文稿中存在未替换的占位符: {", ".join(placeholders)}')

    sys.exit(0 if res['ok'] else 1)


if __name__ == '__main__':
    main()
