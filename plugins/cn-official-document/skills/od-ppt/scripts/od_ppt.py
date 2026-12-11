#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""od_ppt.py —— 党政机关与政务培训 16:9 PPTX 生成器（含真母版 + 双主题 + 自动校验 + 可选 Word 讲稿）

用法：
  python3 od_ppt.py deck.json -o out.pptx
  cat deck.json | python3 od_ppt.py - -o out.pptx
  python3 od_ppt.py deck.json -o out.pptx --notes-docx out_notes.docx --json
  python3 od_ppt.py --master-only -t red-gold -o master.pptx
"""
import argparse
import copy
import json
import os
import re
import sys

try:
    from lxml import etree
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    from pptx.oxml.ns import qn
    from pptx.util import Inches, Pt
    _PPTX_IMPORT_ERR = None
except ImportError as exc:
    etree = None
    Presentation = None
    RGBColor = None
    MSO_SHAPE = None
    MSO_ANCHOR = None
    PP_ALIGN = None
    RT = None
    qn = None
    Inches = None
    Pt = None
    _PPTX_IMPORT_ERR = exc

VALID_PAGE_TYPES = (
    'cover', 'toc', 'section', 'quote', 'bullets', 'content',
    'two_col', 'stats', 'timeline', 'table', 'steps', 'closing', 'thanks',
)

NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
W = 13.333

THEMES = {
    'red-gold': {
        'primary': 'C00000',     # 中国红
        'dark': '8E0000',        # 暗红
        'mid': 'A80000',
        'accent': 'C9A25B',      # 庄重金
        'light_accent': 'F2D9A0',
        'cream': 'F7F1E6',       # 宣纸米
        'bg': 'FFFFFF',
        'card_line': 'E3D5B8',
        'ink': '262626',
        'gray': '6E6E6E',
        'footer_line': 'D9C9A3',
    },
    'gov-blue': {
        'primary': '0F3A7D',     # 深政蓝
        'dark': '082552',        # 藏青深蓝
        'mid': '1B5E9E',         # 政务蓝
        'accent': 'C9A25B',      # 点缀金
        'light_accent': 'F2D9A0',
        'cream': 'F4F7FB',       # 政务浅蓝灰
        'bg': 'FFFFFF',
        'card_line': 'D2DCEB',
        'ink': '1F2937',
        'gray': '64748B',
        'footer_line': 'CBD5E1',
    },
}

FONTS = {
    'windows': {'title': '微软雅黑', 'body': '微软雅黑', 'serif': '方正小标宋简体'},
    'macos': {'title': 'PingFang SC', 'body': 'PingFang SC', 'serif': 'STSong'},
}


def rgb(hex_str):
    return RGBColor.from_string(hex_str)


def deco(target, items, font_name):
    tmp = Presentation()
    tmp.slide_width, tmp.slide_height = Inches(W), Inches(7.5)
    tslide = tmp.slides.add_slide(tmp.slide_layouts[6])
    tree = target.shapes._spTree
    pos = 2
    for it in items:
        if it[0] == 'rect':
            _, x, y, w, h, c = it
            s = tslide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
            s.fill.solid()
            s.fill.fore_color.rgb = rgb(c)
            s.line.fill.background()
            s.shadow.inherit = False
        else:
            _, x, y, w, h, c, t, sz, al, b = it
            s = tslide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
            p = s.text_frame.paragraphs[0]
            p.alignment = al
            r = p.add_run()
            r.text = t
            r.font.size = Pt(sz)
            r.font.bold = b
            r.font.color.rgb = rgb(c)
            r.font.name = font_name
        el = s._element
        el.getparent().remove(el)
        tree.insert(pos, el)
        pos += 1


def set_bg(layout, color):
    cs = layout._element.find(qn('p:cSld'))
    for old in cs.findall(qn('p:bg')):
        cs.remove(old)
    bg = etree.fromstring(
        '<p:bg xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="%s">'
        '<p:bgPr><a:solidFill><a:srgbClr val="%s"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' % (NS, color)
    )
    cs.insert(0, bg)


def lst(ph, sz, color, bold=False, algn='l', anchor=None):
    tx = ph._element.find(qn('p:txBody'))
    ls = tx.find(qn('a:lstStyle'))
    for c in list(ls):
        ls.remove(c)
    ls.append(etree.fromstring(
        '<a:lvl1pPr xmlns:a="%s" marL="0" indent="0" algn="%s"><a:buNone/>'
        '<a:defRPr sz="%d" b="%d"><a:solidFill><a:srgbClr val="%s"/></a:solidFill></a:defRPr>'
        '</a:lvl1pPr>' % (NS, algn, sz * 100, 1 if bold else 0, color)
    ))
    if anchor:
        tx.find(qn('a:bodyPr')).set('anchor', anchor)


def place(ph, x, y, w, h):
    ph.left, ph.top, ph.width, ph.height = Inches(x), Inches(y), Inches(w), Inches(h)


def build_master(theme_name='red-gold', font_profile='windows', footer_text='专题培训课件'):
    th = THEMES[theme_name]
    fn = FONTS[font_profile]
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(W), Inches(7.5)
    master = prs.slide_master

    tp = master.part.part_related_by(RT.THEME)
    xml = tp.blob.decode('utf8')
    xml = re.sub(r'(<a:majorFont>\s*<a:latin typeface=")[^"]*"', r'\g<1>' + fn['title'] + '"', xml)
    xml = re.sub(r'(<a:minorFont>\s*<a:latin typeface=")[^"]*"', r'\g<1>' + fn['body'] + '"', xml)
    xml = re.sub(r'(<a:majorFont>.*?<a:ea typeface=")[^"]*"', r'\g<1>' + fn['title'] + '"', xml, count=1, flags=re.S)
    xml = re.sub(r'(<a:minorFont>.*?<a:ea typeface=")[^"]*"', r'\g<1>' + fn['body'] + '"', xml, count=1, flags=re.S)
    tp._blob = xml.encode('utf8')

    keep = [0, 1, 2, 3, 5, 6, 7]
    lays = list(prs.slide_layouts)
    for i, lay in reversed(list(enumerate(lays))):
        if i not in keep:
            prs.slide_layouts.remove(lay)

    L = list(prs.slide_layouts)
    names = ['封面页', '标题加正文', '篇章页', '左右双栏', '仅标题（自由版式）', '空白页', '引文页']
    for lay, n in zip(L, names):
        lay._element.find(qn('p:cSld')).set('name', n)

    for p in master.placeholders:
        i = p.placeholder_format.idx
        if i == 0:
            place(p, 0.85, 0.40, 11.8, 0.92)
        elif i == 1:
            place(p, 0.85, 1.62, 11.65, 5.05)
        elif i == 2:
            place(p, 0.85, 7.0, 3.0, 0.35)
        elif i == 3:
            place(p, 4.5, 7.0, 4.3, 0.35)
        elif i == 4:
            place(p, 11.2, 7.0, 1.3, 0.35)

    deco(master, [
        ('rect', 0, 0, W, 0.14, th['primary']),
        ('rect', 0, 0.14, W, 0.035, th['accent']),
        ('rect', 0.55, 0.52, 0.09, 0.70, th['primary']),
        ('rect', 0.85, 6.92, 11.65, 0.012, th['footer_line']),
        ('text', 0.80, 6.97, 8.5, 0.38, th['gray'], footer_text, 11, PP_ALIGN.LEFT, False),
    ], fn['body'])

    ts = master._element.find(qn('p:txStyles'))
    t1 = ts.find(qn('p:titleStyle')).find(qn('a:lvl1pPr'))
    t1.set('algn', 'l')
    d = t1.find(qn('a:defRPr'))
    d.set('sz', '2800')
    d.set('b', '1')
    for c in list(d):
        if c.tag == qn('a:solidFill'):
            d.remove(c)
    d.insert(0, etree.fromstring('<a:solidFill xmlns:a="%s"><a:srgbClr val="%s"/></a:solidFill>' % (NS, th['dark'])))

    bs = ts.find(qn('p:bodyStyle'))
    for lvl, (sz, ind) in enumerate([(21, 342900), (19, 685800), (17, 1028700)], 1):
        e = bs.find(qn('a:lvl%dpPr' % lvl))
        dd = e.find(qn('a:defRPr'))
        for c in list(e):
            if c.tag != qn('a:defRPr'):
                e.remove(c)
        e.set('marL', str(ind))
        e.set('indent', '-342900')
        e.insert(0, etree.fromstring('<a:buChar xmlns:a="%s" char="&#167;"/>' % NS))
        e.insert(0, etree.fromstring('<a:buFont xmlns:a="%s" typeface="Wingdings"/>' % NS))
        e.insert(0, etree.fromstring('<a:buClr xmlns:a="%s"><a:srgbClr val="%s"/></a:buClr>' % (NS, th['primary'])))
        e.insert(0, etree.fromstring('<a:spcBef xmlns:a="%s"><a:spcPts val="800"/></a:spcBef>' % NS))
        dd.set('sz', str(sz * 100))
        for c in list(dd):
            if c.tag == qn('a:solidFill'):
                dd.remove(c)
        dd.insert(0, etree.fromstring('<a:solidFill xmlns:a="%s"><a:srgbClr val="%s"/></a:solidFill>' % (NS, th['ink'])))

    for p in master.placeholders:
        if p.placeholder_format.idx in (2, 3, 4):
            tx = p._element.find(qn('p:txBody'))
            ls = tx.find(qn('a:lstStyle'))
            for c in list(ls):
                ls.remove(c)
            ls.append(etree.fromstring(
                '<a:lvl1pPr xmlns:a="%s" algn="%s"><a:defRPr sz="1100">'
                '<a:solidFill><a:srgbClr val="%s"/></a:solidFill></a:defRPr></a:lvl1pPr>'
                % (NS, 'r' if p.placeholder_format.idx == 4 else 'l', th['gray'])
            ))

    cover, content, section, two, tonly, blank, quote = L
    for lay in (cover, section, quote):
        lay._element.set('showMasterSp', '0')

    set_bg(cover, th['primary'])
    deco(cover, [
        ('rect', 0, 5.75, W, 1.75, th['dark']),
        ('rect', 0, 5.75, W, 0.05, th['accent']),
        ('rect', 1.0, 3.65, 1.6, 0.06, th['accent']),
        ('rect', 0, 0, 0.35, 7.5, th['dark']),
    ], fn['body'])
    for p in cover.placeholders:
        i = p.placeholder_format.idx
        if i == 0:
            place(p, 1.0, 1.45, 11.3, 2.05)
            lst(p, 42, 'FFFFFF', True, 'l', 'b')
        elif i == 1:
            place(p, 1.0, 3.92, 11.3, 1.3)
            lst(p, 22, th['light_accent'], False, 'l', 't')

    set_bg(section, th['dark'])
    deco(section, [
        ('rect', 1.0, 2.45, 0.10, 2.45, th['accent']),
        ('rect', 0, 7.20, W, 0.30, th['primary']),
    ], fn['body'])
    for p in section.placeholders:
        i = p.placeholder_format.idx
        if i == 0:
            place(p, 1.45, 2.35, 10.8, 1.5)
            lst(p, 38, 'FFFFFF', True, 'l', 'b')
        elif i == 1:
            place(p, 1.45, 4.00, 10.8, 0.95)
            lst(p, 20, th['light_accent'], False, 'l', 't')

    for p in two.placeholders:
        i = p.placeholder_format.idx
        if i == 1:
            place(p, 0.85, 1.62, 5.65, 5.05)
        elif i == 2:
            place(p, 6.85, 1.62, 5.65, 5.05)

    set_bg(quote, th['cream'])
    deco(quote, [
        ('rect', 0, 0, W, 0.14, th['primary']),
        ('rect', 0, 0.14, W, 0.035, th['accent']),
        ('rect', 1.0, 1.55, 0.08, 3.5, th['accent']),
        ('text', 1.3, 0.72, 2.0, 1.8, th['accent'], '\u201c', 120, PP_ALIGN.LEFT, True),
    ], fn['serif'])
    for p in list(quote.placeholders):
        i = p.placeholder_format.idx
        if i == 0:
            place(p, 1.5, 1.9, 10.5, 2.9)
            lst(p, 30, th['dark'], True, 'l', 'ctr')
        elif i == 1:
            p._element.getparent().remove(p._element)
        elif i == 2:
            place(p, 1.5, 5.2, 10.5, 0.7)
            lst(p, 18, th['gray'], False, 'r', 't')

    return prs, L, th, fn


class JsonFriendlyParser(argparse.ArgumentParser):
    def __init__(self, *args, json_mode=False, **kwargs):
        self._json_mode = json_mode
        super().__init__(*args, **kwargs)

    def error(self, message):
        if self._json_mode:
            print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
            sys.exit(2)
        super().error(message)


def _to_str(val):
    return '' if val is None else str(val)


def _pick(mapping, keys, default=''):
    for k in keys:
        if k in mapping and mapping[k] is not None:
            return str(mapping[k])
    return default


def _norm_pair(item, keys1, keys2, context):
    if isinstance(item, dict):
        return _pick(item, keys1), _pick(item, keys2)
    if isinstance(item, (list, tuple)):
        return (_to_str(item[0]) if len(item) > 0 else '', _to_str(item[1]) if len(item) > 1 else '')
    if isinstance(item, (str, int, float)):
        return str(item), ''
    raise ValueError(f'{context} 项格式无效（应为数组 [标题, 说明] 或对象 {{"title": ..., "desc": ...}}）')


def _norm_triple(item, keys1, keys2, keys3, context):
    if isinstance(item, dict):
        return _pick(item, keys1), _pick(item, keys2), _pick(item, keys3)
    if isinstance(item, (list, tuple)):
        return (
            _to_str(item[0]) if len(item) > 0 else '',
            _to_str(item[1]) if len(item) > 1 else '',
            _to_str(item[2]) if len(item) > 2 else '',
        )
    if isinstance(item, (str, int, float)):
        return str(item), '', ''
    raise ValueError(f'{context} 项格式无效（应为三元组数组或对象）')


def _norm_bullet(item, context):
    if isinstance(item, dict):
        txt = _pick(item, ('text', 'title', 'content', 'label', 'name'))
        raw_lvl = item.get('level', item.get('indent', item.get('lvl', 0)))
        try:
            lvl = max(0, int(raw_lvl))
        except (TypeError, ValueError):
            lvl = 0
        return txt, lvl
    if isinstance(item, (list, tuple)):
        txt = _to_str(item[0]) if len(item) > 0 else ''
        try:
            lvl = max(0, int(item[1])) if len(item) > 1 else 0
        except (TypeError, ValueError):
            lvl = 0
        return txt, lvl
    if isinstance(item, (str, int, float)):
        return str(item), 0
    raise ValueError(f'{context} 项格式无效（应为字符串、[文字, 层级] 或对象）')


TOP_KEYS = frozenset({'topic', 'theme', 'footer', 'expect_pages', 'pages'})
PAGE_KEYS = {
    'cover': frozenset({'t', 'kicker', 'title', 'subtitle', 'meta', 'script'}),
    'toc': frozenset({'t', 'title', 'items', 'script'}),
    'section': frozenset({'t', 'part', 'title', 'subtitle', 'script'}),
    'quote': frozenset({'t', 'quote', 'source', 'script'}),
    'bullets': frozenset({'t', 'title', 'items', 'note', 'script'}),
    'content': frozenset({'t', 'chapter', 'title', 'cards', 'note', 'script'}),
    'two_col': frozenset({'t', 'chapter', 'title', 'left_title', 'left_items', 'right_title', 'right_items', 'script'}),
    'stats': frozenset({'t', 'chapter', 'title', 'numbers', 'metrics', 'note', 'script'}),
    'timeline': frozenset({'t', 'chapter', 'title', 'events', 'flow', 'nodes', 'script'}),
    'table': frozenset({'t', 'chapter', 'title', 'rows', 'note', 'script'}),
    'steps': frozenset({'t', 'chapter', 'title', 'steps', 'layers', 'script'}),
    'closing': frozenset({'t', 'title', 'subtitle', 'meta', 'script'}),
    'thanks': frozenset({'t', 'title', 'subtitle', 'meta', 'script'}),
}


def validate_deck_config(cfg):
    if not isinstance(cfg, dict):
        raise ValueError('JSON 顶层必须是对象（包含 pages 列表）')
    unknown_top = [k for k in cfg if k not in TOP_KEYS]
    if unknown_top:
        raise ValueError(f'JSON 顶层存在不支持的字段: {", ".join(unknown_top)}（可选字段: {", ".join(sorted(TOP_KEYS))}）')
    theme_name = cfg.get('theme') or 'red-gold'
    if theme_name not in THEMES:
        raise ValueError(f'未知主题 "{theme_name}"，可选值: {", ".join(THEMES.keys())}')
    expect = cfg.get('expect_pages')
    if expect is not None and (isinstance(expect, bool) or not isinstance(expect, int) or expect <= 0):
        raise ValueError(f'expect_pages 必须为正整数，当前值: {expect}')
    pages = cfg.get('pages')
    if not isinstance(pages, list) or not pages:
        raise ValueError('配置缺少非空 pages 列表')
    valid_list = ', '.join(VALID_PAGE_TYPES)
    for idx, pg in enumerate(pages, 1):
        if not isinstance(pg, dict):
            raise ValueError(f'第 {idx} 页配置必须是对象')
        ptype = pg.get('t')
        if ptype not in VALID_PAGE_TYPES:
            raise ValueError(f'第 {idx} 页存在不支持的页面类型 t={ptype!r}，可选值: {valid_list}')
        allowed = PAGE_KEYS[ptype]
        unknown_pg = [k for k in pg if k not in allowed]
        if unknown_pg:
            hints = []
            for k in unknown_pg:
                if ptype == 'timeline' and k == 'items':
                    hints.append('items -> 请改用 events')
                elif ptype == 'content' and k == 'items':
                    hints.append('items -> 请改用 cards')
                elif ptype == 'table' and k == 'headers':
                    hints.append('headers -> 请将表头作为 rows[0] 放在 rows 中')
                else:
                    hints.append(k)
            raise ValueError(f'第 {idx} 页 ({ptype}) 存在不支持的字段: {", ".join(hints)}（允许字段: {", ".join(sorted(allowed))}）')
        if ptype in ('cover', 'section') and not _to_str(pg.get('title')).strip():
            raise ValueError(f'第 {idx} 页 ({ptype}) 缺少非空 title')
        elif ptype == 'quote' and not _to_str(pg.get('quote')).strip():
            raise ValueError(f'第 {idx} 页 (quote) 缺少非空 quote')
        elif ptype == 'toc':
            items = pg.get('items')
            if not isinstance(items, list) or not items:
                raise ValueError(f'第 {idx} 页 (toc) 缺少非空 items 列表')
            for it in items:
                _norm_pair(it, ('title', 'name', 'label', 'heading'), ('desc', 'description', 'subtitle', 'summary', 'detail', 'text'), f'第 {idx} 页 toc.items')
        elif ptype == 'bullets':
            items = pg.get('items')
            if not isinstance(items, list) or not items:
                raise ValueError(f'第 {idx} 页 (bullets) 缺少非空 items 列表')
            for it in items:
                _norm_bullet(it, f'第 {idx} 页 bullets.items')
        elif ptype == 'content':
            cards = pg.get('cards')
            if not isinstance(cards, list) or not cards:
                raise ValueError(f'第 {idx} 页 (content) 缺少非空 cards 列表')
            for c in cards:
                _norm_pair(c, ('title', 'name', 'heading', 'label'), ('desc', 'description', 'body', 'content', 'text', 'detail'), f'第 {idx} 页 content.cards')
        elif ptype == 'two_col':
            li = pg.get('left_items')
            ri = pg.get('right_items')
            if (li is not None and not isinstance(li, list)) or (ri is not None and not isinstance(ri, list)):
                raise ValueError(f'第 {idx} 页 (two_col) left_items/right_items 必须为列表')
            if not (li or ri):
                raise ValueError(f'第 {idx} 页 (two_col) 至少需要 left_items 或 right_items 非空')
        elif ptype == 'stats':
            nums = pg.get('numbers') if pg.get('numbers') is not None else pg.get('metrics')
            if not isinstance(nums, list) or not nums:
                raise ValueError(f'第 {idx} 页 (stats) 缺少非空 numbers（或 metrics）列表')
            for it in nums:
                _norm_triple(it, ('value', 'val', 'num', 'number', 'metric', 'stat'), ('label', 'title', 'name'), ('desc', 'description', 'detail', 'note'), f'第 {idx} 页 stats.numbers')
        elif ptype == 'timeline':
            ev = pg.get('events') if pg.get('events') is not None else (pg.get('flow') if pg.get('flow') is not None else pg.get('nodes'))
            if not isinstance(ev, list) or not ev:
                raise ValueError(f'第 {idx} 页 (timeline) 缺少非空 events（或 flow/nodes）列表')
            for it in ev:
                _norm_triple(it, ('node', 'stage', 'phase', 'step', 'time', 'date', 'period'), ('title', 'name', 'label', 'heading'), ('desc', 'description', 'detail', 'content', 'text'), f'第 {idx} 页 timeline.events')
        elif ptype == 'table':
            rows = pg.get('rows')
            if not isinstance(rows, list) or not rows or not all(isinstance(r, (list, tuple, dict)) for r in rows):
                raise ValueError(f'第 {idx} 页 (table) 的 rows 必须为非空二维数组或对象列表')
        elif ptype == 'steps':
            st = pg.get('steps') if pg.get('steps') is not None else pg.get('layers')
            if not isinstance(st, list) or not st:
                raise ValueError(f'第 {idx} 页 (steps) 缺少非空 steps（或 layers）列表')
            for it in st:
                _norm_triple(it, ('level', 'layer', 'tier', 'step', 'stage', 'label'), ('title', 'name', 'heading'), ('desc', 'description', 'detail', 'content', 'text'), f'第 {idx} 页 steps.steps')
    return theme_name


def build_deck(cfg, out_pptx, notes_docx=None, font_profile='windows'):
    theme_name = validate_deck_config(cfg)
    if Presentation is None:
        raise RuntimeError(f'缺少依赖 python-pptx，请先安装: pip install python-pptx ({_PPTX_IMPORT_ERR})')

    prs, L, th, fn = build_master(
        theme_name=theme_name,
        font_profile=font_profile,
        footer_text=_to_str(cfg.get('footer') or cfg.get('topic') or '专题培训课件'),
    )
    cover, content, section, two, tonly, blank, quote = L

    def add_slide(layout):
        s = prs.slides.add_slide(layout)
        for p in layout.placeholders:
            if p.placeholder_format.idx == 4:
                el = copy.deepcopy(p._element)
                sp = el.find(qn('p:spPr'))
                for c in list(sp):
                    sp.remove(c)
                s.shapes._spTree.append(el)
        return s

    def setph(s, idx, text):
        for p in s.placeholders:
            if p.placeholder_format.idx == idx:
                p.text_frame.text = _to_str(text)
                return p
        return None

    def tb(s, x, y, w, h, text, sz, color=None, bold=False, al=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, font=None):
        t = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = t.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = anchor
        p = tf.paragraphs[0]
        p.alignment = al
        r = p.add_run()
        r.text = _to_str(text)
        r.font.size = Pt(sz)
        r.font.bold = bold
        r.font.name = font or fn['body']
        r.font.color.rgb = rgb(color or th['ink'])
        return t

    def box(s, x, y, w, h, fill, line=None):
        b = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
        b.fill.solid()
        b.fill.fore_color.rgb = rgb(fill)
        if line:
            b.line.color.rgb = rgb(line)
            b.line.width = Pt(1)
        else:
            b.line.fill.background()
        b.shadow.inherit = False
        return b

    def add_kicker(s, kicker):
        if kicker:
            tb(s, 0.85, 1.32, 11.6, 0.32, kicker, 13, th['gray'])

    pages = cfg.get('pages', [])
    notes_records = []

    for idx, pg in enumerate(pages, 1):
        ptype = pg.get('t')
        if ptype == 'cover':
            s = add_slide(cover)
            title_txt = _to_str(pg.get('title', ''))
            if pg.get('kicker'):
                tb(s, 1.0, 0.95, 11.0, 0.45, pg['kicker'], 18, th['light_accent'], True)
            setph(s, 0, title_txt)
            setph(s, 1, pg.get('subtitle', ''))
            meta_line = _to_str(pg.get('meta', ''))
            if meta_line:
                tb(s, 1.0, 6.10, 11.2, 0.85, meta_line, 16, 'FFFFFF')

        elif ptype == 'toc':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', '目  录'))
            raw_items = pg.get('items', [])
            items = [_norm_pair(it, ('title', 'name', 'label', 'heading'), ('desc', 'description', 'subtitle', 'summary', 'detail', 'text'), f'第 {idx} 页 toc.items') for it in raw_items]
            n = len(items)
            if n <= 4:
                gap = 0.28
                cw = (11.65 - gap * (n - 1)) / max(1, n)
                for k, (it_title, it_desc) in enumerate(items):
                    x = 0.85 + k * (cw + gap)
                    num = f'{k + 1:02d}'
                    box(s, x, 2.05, cw, 4.05, 'FFFFFF', line=th['card_line'])
                    box(s, x, 2.05, cw, 0.10, th['primary'])
                    tb(s, x + 0.24, 2.35, cw - 0.48, 0.85, num, 38, th['accent'], True)
                    tb(s, x + 0.24, 3.30, cw - 0.48, 0.65, it_title, 21, th['dark'], True)
                    box(s, x + 0.26, 4.05, 0.68, 0.04, th['accent'])
                    tb(s, x + 0.24, 4.25, cw - 0.48, 1.65, it_desc, 15, th['gray'])
            else:
                cols = 2 if n <= 6 else 3
                rows = -(-n // cols)
                gap_x, gap_y = 0.35, 0.28
                cw = (11.65 - gap_x * (cols - 1)) / cols
                ch = (4.7 - gap_y * (rows - 1)) / rows
                for k, (it_title, it_desc) in enumerate(items):
                    r_i, c_i = divmod(k, cols)
                    x = 0.85 + c_i * (cw + gap_x)
                    y = 1.85 + r_i * (ch + gap_y)
                    box(s, x, y, cw, ch, 'FFFFFF', line=th['card_line'])
                    box(s, x, y, 0.10, ch, th['primary'])
                    tb(s, x + 0.25, y + 0.18, 0.8, 0.55, f'{k + 1:02d}', 24, th['accent'], True)
                    tb(s, x + 1.05, y + 0.18, cw - 1.25, 0.48, it_title, 19, th['dark'], True)
                    tb(s, x + 1.05, y + 0.70, cw - 1.25, ch - 0.82, it_desc, 14, th['gray'])

        elif ptype == 'section':
            s = add_slide(section)
            if pg.get('part'):
                tb(s, 1.45, 1.28, 5.0, 0.9, pg['part'], 22, th['light_accent'], True)
            setph(s, 0, pg.get('title', ''))
            setph(s, 1, pg.get('subtitle', ''))

        elif ptype == 'quote':
            s = add_slide(quote)
            setph(s, 0, pg.get('quote', ''))
            setph(s, 2, pg.get('source', ''))

        elif ptype == 'bullets':
            s = add_slide(content)
            setph(s, 0, pg.get('title', ''))
            raw_items = pg.get('items', [])
            items = [_norm_bullet(it, f'第 {idx} 页 bullets.items') for it in raw_items]
            if items:
                first_txt, first_lvl = items[0]
                ph = setph(s, 1, first_txt)
                ph.text_frame.paragraphs[0].level = first_lvl
                for txt, lvl in items[1:]:
                    p = ph.text_frame.add_paragraph()
                    p.text = txt
                    p.level = lvl
            if pg.get('note'):
                box(s, 0.85, 6.18, 11.65, 0.52, th['cream'], line=th['card_line'])
                tb(s, 1.05, 6.24, 11.25, 0.40, pg['note'], 15, th['dark'], True)

        elif ptype == 'content':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', ''))
            add_kicker(s, pg.get('chapter'))
            raw_cards = pg.get('cards', [])
            cards = [_norm_pair(c, ('title', 'name', 'heading', 'label'), ('desc', 'description', 'body', 'content', 'text', 'detail'), f'第 {idx} 页 content.cards') for c in raw_cards]
            n = len(cards)
            gap = 0.30
            cw = (11.65 - gap * (n - 1)) / max(1, n)
            top_y = 1.85
            card_h = 4.05 if not pg.get('note') else 3.70
            for k, (ct, cd) in enumerate(cards):
                x = 0.85 + k * (cw + gap)
                box(s, x, top_y, cw, card_h, 'FFFFFF', line=th['card_line'])
                box(s, x, top_y, cw, 0.08, th['primary'] if k % 2 == 0 else th['mid'])
                tb(s, x + 0.22, top_y + 0.25, cw - 0.44, 0.65, ct, 21, th['dark'], True)
                box(s, x + 0.22, top_y + 0.96, 0.60, 0.04, th['accent'])
                tb(s, x + 0.22, top_y + 1.15, cw - 0.44, card_h - 1.35, cd, 16, th['ink'])
            if pg.get('note'):
                box(s, 0.85, 5.85, 11.65, 0.65, th['cream'], line=th['card_line'])
                tb(s, 1.05, 5.96, 11.25, 0.45, pg['note'], 16, th['dark'], True)

        elif ptype == 'two_col':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', ''))
            add_kicker(s, pg.get('chapter'))
            cols = [
                (0.85, pg.get('left_title', ''), pg.get('left_items', []), th['primary']),
                (6.85, pg.get('right_title', ''), pg.get('right_items', []), th['dark']),
            ]
            for x, ctitle, citems, bar_c in cols:
                box(s, x, 1.82, 5.65, 4.70, 'FFFFFF', line=th['card_line'])
                box(s, x, 1.82, 5.65, 0.58, bar_c)
                tb(s, x + 0.25, 1.90, 5.15, 0.44, ctitle, 20, 'FFFFFF', True)
                y = 2.60
                step = 3.70 / max(1, len(citems))
                for item in citems:
                    if isinstance(item, (list, tuple, dict)):
                        head, desc = _norm_pair(item, ('title', 'name', 'head', 'heading', 'label'), ('desc', 'description', 'body', 'content', 'text', 'detail'), f'第 {idx} 页 two_col')
                        tb(s, x + 0.28, y, 5.1, 0.42, '▪ ' + head, 18, th['dark'], True)
                        if desc:
                            tb(s, x + 0.52, y + 0.38, 4.85, step - 0.42, desc, 15, th['gray'])
                    else:
                        tb(s, x + 0.28, y, 5.1, step - 0.08, '▪ ' + _to_str(item), 16, th['ink'])
                    y += step

        elif ptype == 'stats':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', ''))
            add_kicker(s, pg.get('chapter'))
            raw_nums = pg.get('numbers') if pg.get('numbers') is not None else (pg.get('metrics') or [])
            nums = [_norm_triple(it, ('value', 'val', 'num', 'number', 'metric', 'stat'), ('label', 'title', 'name'), ('desc', 'description', 'detail', 'note'), f'第 {idx} 页 stats.numbers') for it in raw_nums]
            n = len(nums)
            gap = 0.30
            cw = (11.65 - gap * (n - 1)) / max(1, n)
            for k, (val, lbl, desc) in enumerate(nums):
                x = 0.85 + k * (cw + gap)
                box(s, x, 2.0, cw, 3.85, th['cream'], line=th['card_line'])
                box(s, x, 2.0, cw, 0.10, th['primary'])
                tb(s, x + 0.2, 2.35, cw - 0.4, 1.1, val, 42, th['primary'], True, PP_ALIGN.CENTER)
                tb(s, x + 0.2, 3.55, cw - 0.4, 0.55, lbl, 20, th['dark'], True, PP_ALIGN.CENTER)
                box(s, x + cw / 2 - 0.35, 4.18, 0.70, 0.04, th['accent'])
                tb(s, x + 0.22, 4.40, cw - 0.44, 1.25, desc, 15, th['gray'], False, PP_ALIGN.CENTER)
            if pg.get('note'):
                tb(s, 0.85, 6.10, 11.65, 0.55, pg['note'], 16, th['dark'], True)

        elif ptype == 'timeline':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', ''))
            add_kicker(s, pg.get('chapter'))
            raw_events = pg.get('events') if pg.get('events') is not None else (pg.get('flow') or pg.get('nodes') or [])
            events = [_norm_triple(it, ('node', 'stage', 'phase', 'step', 'time', 'date', 'period'), ('title', 'name', 'label', 'heading'), ('desc', 'description', 'detail', 'content', 'text'), f'第 {idx} 页 timeline.events') for it in raw_events]
            n = len(events)
            box(s, 1.2, 3.32, 10.9, 0.06, th['accent'])
            span = 11.3 / max(1, n)
            for k, (node, etitle, edesc) in enumerate(events):
                cx = 1.0 + span * k + span / 2
                w_box = min(2.35, span - 0.18)
                x0 = cx - w_box / 2
                box(s, cx - 0.72, 2.35, 1.44, 0.62, th['primary'])
                tb(s, cx - 0.72, 2.40, 1.44, 0.52, node, 18, 'FFFFFF', True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
                box(s, cx - 0.14, 3.21, 0.28, 0.28, th['dark'])
                box(s, x0, 3.82, w_box, 2.55, 'FFFFFF', line=th['card_line'])
                tb(s, x0 + 0.12, 3.96, w_box - 0.24, 0.55, etitle, 18, th['dark'], True, PP_ALIGN.CENTER)
                tb(s, x0 + 0.12, 4.58, w_box - 0.24, 1.65, edesc, 14, th['gray'], False, PP_ALIGN.CENTER)

        elif ptype == 'table':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', ''))
            add_kicker(s, pg.get('chapter'))
            rows = pg.get('rows', [])
            if rows:
                norm_rows = []
                for r in rows:
                    if isinstance(r, dict):
                        norm_rows.append([_to_str(v) for v in r.values()])
                    elif isinstance(r, (list, tuple)):
                        norm_rows.append([_to_str(c) for c in r])
                    else:
                        norm_rows.append([_to_str(r)])
                ncols = max(len(r) for r in norm_rows)
                th_h = min(4.2, 0.78 * len(norm_rows))
                gt = s.shapes.add_table(len(norm_rows), ncols, Inches(0.85), Inches(1.85), Inches(11.65), Inches(th_h))
                tbl = gt.table
                for r_i, row in enumerate(norm_rows):
                    for c_i in range(ncols):
                        cell = tbl.cell(r_i, c_i)
                        cell.text = row[c_i] if c_i < len(row) else ''
                        cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                        cell.fill.solid()
                        cell.fill.fore_color.rgb = rgb(
                            th['primary'] if r_i == 0 else ('FFFFFF' if r_i % 2 else th['cream'])
                        )
                        para = cell.text_frame.paragraphs[0]
                        para.alignment = PP_ALIGN.CENTER
                        run = para.runs[0] if para.runs else para.add_run()
                        f = run.font
                        f.name = fn['body']
                        f.size = Pt(18)
                        f.bold = (r_i == 0 or c_i == 0)
                        f.color.rgb = rgb('FFFFFF' if r_i == 0 else th['ink'])
            if pg.get('note'):
                box(s, 0.85, 6.18, 11.65, 0.52, th['cream'], line=th['card_line'])
                tb(s, 1.05, 6.25, 11.25, 0.40, pg['note'], 16, th['dark'], True)

        elif ptype == 'steps':
            s = add_slide(tonly)
            setph(s, 0, pg.get('title', ''))
            add_kicker(s, pg.get('chapter'))
            raw_steps = pg.get('steps') if pg.get('steps') is not None else (pg.get('layers') or [])
            steps = [_norm_triple(it, ('level', 'layer', 'tier', 'step', 'stage', 'label'), ('title', 'name', 'heading'), ('desc', 'description', 'detail', 'content', 'text'), f'第 {idx} 页 steps.steps') for it in raw_steps]
            n = len(steps)
            gap = 0.35
            cw = (11.65 - gap * (n - 1)) / max(1, n)
            shades = [th['primary'], th['mid'], th['dark'], th['dark']]
            for k, (lv, stitle, sdesc) in enumerate(steps):
                x = 0.85 + k * (cw + gap)
                hh = 2.65 + k * (1.75 / max(1, n - 1))
                top = 6.55 - hh
                box(s, x, top, cw, hh, 'FFFFFF', line=th['card_line'])
                box(s, x, top, cw, 0.12, shades[min(k, len(shades) - 1)])
                tb(s, x + 0.24, top + 0.28, cw - 0.48, 0.45, lv, 16, th['accent'], True)
                tb(s, x + 0.24, top + 0.78, cw - 0.48, 0.62, stitle, 23, th['dark'], True)
                tb(s, x + 0.24, top + 1.48, cw - 0.48, hh - 1.65, sdesc, 15, th['gray'])

        elif ptype in ('closing', 'thanks'):
            s = add_slide(cover)
            setph(s, 0, pg.get('title', '感谢聆听'))
            setph(s, 1, pg.get('subtitle', '欢迎批评指正、交流探讨'))
            if pg.get('meta'):
                tb(s, 1.0, 6.10, 11.2, 0.85, pg['meta'], 16, 'FFFFFF')

        script = _to_str(pg.get('script', '')).strip()
        if script:
            s.notes_slide.notes_text_frame.text = script
        notes_records.append((idx, _to_str(pg.get('title') or ptype), script))

    os.makedirs(os.path.dirname(os.path.abspath(out_pptx)), exist_ok=True)
    prs.save(out_pptx)

    notes_path = None
    if notes_docx:
        from docx import Document
        from docx.shared import Pt as DPt
        ndoc = Document()
        ndoc.add_heading(_to_str(cfg.get('topic') or '演示文稿逐页讲稿'), level=1)
        for p_idx, p_title, p_script in notes_records:
            ndoc.add_heading(f'第 {p_idx} 页：{p_title}', level=2)
            para = ndoc.add_paragraph(p_script or '（本页未填写讲稿）')
            for r in para.runs:
                r.font.size = DPt(12)
        os.makedirs(os.path.dirname(os.path.abspath(notes_docx)), exist_ok=True)
        ndoc.save(notes_docx)
        notes_path = os.path.abspath(notes_docx)

    return {
        'ok': True,
        'output': os.path.abspath(out_pptx),
        'slides': len(prs.slides),
        'theme': theme_name,
        'notes_docx': notes_path,
    }


def _load_od_ppt_check():
    scripts_dir = os.path.dirname(os.path.abspath(__file__))
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    import od_ppt_check
    return od_ppt_check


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
    ap = JsonFriendlyParser(description='党政风格 16:9 PPTX 生成器（含自动校验）', json_mode=json_mode)
    ap.add_argument('cfg', nargs='?', help='JSON 配置文件路径，或使用 - 从标准输入读取')
    ap.add_argument('-o', '--out', help='输出 .pptx 路径（除 --validate-only 外必填）')
    ap.add_argument('-t', '--theme', choices=list(THEMES.keys()), default='red-gold', help='仅生成母版时的主题')
    ap.add_argument('--master-only', action='store_true', help='仅生成空白 7 版式母版文件')
    ap.add_argument('--notes-docx', help='同步输出逐页演讲稿 .docx 路径')
    ap.add_argument('--font-profile', choices=list(FONTS.keys()), default='windows', help='字体方案')
    ap.add_argument('--no-check', action='store_true', help='跳过生成后的结构与溢出风险校验')
    ap.add_argument('--validate-only', action='store_true', help='仅校验 JSON 页面结构，不生成 .pptx 文件')
    ap.add_argument('--json', action='store_true', help='输出 JSON 结果')
    args = ap.parse_args()

    try:
        if not args.validate_only and not args.out:
            _fail('请指定输出路径 -o/--out（或传入 --validate-only 仅做结构校验）', args.json, code=2)
        if args.out and not args.out.lower().endswith('.pptx'):
            _fail(f'输出路径须以 .pptx 结尾，当前为: {args.out}', args.json)
        if args.master_only:
            if Presentation is None:
                raise RuntimeError(f'缺少依赖 python-pptx，请先安装: pip install python-pptx ({_PPTX_IMPORT_ERR})')
            prs, _, _, _ = build_master(theme_name=args.theme, font_profile=args.font_profile)
            os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
            prs.save(args.out)
            res = {
                'ok': True,
                'output': os.path.abspath(args.out),
                'layouts': len(prs.slide_layouts),
                'theme': args.theme,
                'master_only': True,
            }
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                print(f'OK {res["output"]} (master-only, {res["layouts"]} layouts, theme {res["theme"]})')
            return

        if not args.cfg:
            _fail('请提供 JSON 配置文件路径（或使用 - 从标准输入读取），或指定 --master-only', args.json)

        if args.cfg == '-':
            raw = sys.stdin.read()
            if not raw.strip():
                _fail('标准输入为空，无法解析 JSON 配置', args.json)
            try:
                cfg = json.loads(raw)
            except json.JSONDecodeError as exc:
                _fail(f'JSON 解析失败: {exc}', args.json)
        else:
            if not os.path.isfile(args.cfg):
                _fail(f'配置文件不存在: {args.cfg}', args.json)
            with open(args.cfg, encoding='utf-8') as fh:
                try:
                    cfg = json.load(fh)
                except json.JSONDecodeError as exc:
                    _fail(f'JSON 解析失败: {exc}', args.json)

        if args.validate_only:
            theme_name = validate_deck_config(cfg)
            res = {
                'ok': True,
                'validate_only': True,
                'slides': len(cfg['pages']),
                'theme': theme_name,
            }
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                print(f'VALID {_plural(res["slides"], "slide")} (theme {theme_name})')
            return
        res = build_deck(cfg, args.out, notes_docx=args.notes_docx, font_profile=args.font_profile)
        warnings = []
        expect = cfg.get('expect_pages')
        if expect and res['slides'] != expect:
            msg = f'页数不匹配：配置 expect_pages={expect}，实际生成 {res["slides"]} 页'
            res['warning'] = msg
            warnings.append({'code': 'EXPECT_PAGES', 'message': msg})

        check_res = None
        if not args.no_check:
            od_ppt_check = _load_od_ppt_check()
            check_res = od_ppt_check.check_pptx(res['output'])
            if not check_res['ok']:
                res['ok'] = False

        res['warnings'] = warnings
        res['check'] = check_res
    except SystemExit:
        raise
    except Exception as exc:
        _fail(str(exc), args.json)

    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        status = 'OK' if res['ok'] else 'ERR'
        parts = [_plural(res['slides'], 'slide'), f'theme {res["theme"]}']
        if check_res:
            s = check_res['summary']
            parts.extend([
                f'notes {check_res["notes_coverage"]}',
                _plural(s['errors'], 'error'),
                _plural(s['warnings'] + len(warnings), 'warning'),
            ])
        else:
            parts.append('check skipped')
            if warnings:
                parts.append(_plural(len(warnings), 'warning'))
        print(f'{status} {res["output"]} ({", ".join(parts)})')
        if res.get('notes_docx'):
            print(f'  notes: {res["notes_docx"]}')
        for w in warnings:
            print(f'  [WARNING] {w["code"]}: {w["message"]}')
        if check_res:
            for it in check_res['issues']:
                print(f'  [{it["severity"].upper()}] {it["code"]}: {it["message"]}')

    sys.exit(0 if res['ok'] else 1)


if __name__ == '__main__':
    main()
