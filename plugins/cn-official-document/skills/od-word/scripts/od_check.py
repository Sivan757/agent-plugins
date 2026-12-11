#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""od_check.py —— 检查（并可选自动修复）.docx 公文是否符合 GB/T 9704-2012 关键格式要求

用法：
  python3 od_check.py 公文.docx
  python3 od_check.py 公文.docx --fix -o 公文_已修复.docx
  python3 od_check.py 公文.docx --fix --in-place --json
"""
import argparse
import json
import os
import re
import sys
import zipfile

try:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt
    _DOCX_IMPORT_ERR = None
except ImportError as exc:
    Document = None
    WD_ALIGN_PARAGRAPH = None
    WD_LINE_SPACING = None
    qn = None
    Mm = None
    Pt = None
    _DOCX_IMPORT_ERR = exc

BODY_FONTS = {'仿宋_GB2312', '仿宋', 'STFangsong', 'FangSong'}
TITLE_FONTS = {'方正小标宋简体', '方正小标宋_GBK', '华文中宋', 'STSong', 'FZXiaoBiaoSong-B05S', '宋体'}
HEI_FONTS = {'黑体', 'SimHei', 'STHeiti'}
KAI_FONTS = {'楷体_GB2312', '楷体', 'KaiTi', 'STKaiti'}


class JsonFriendlyParser(argparse.ArgumentParser):
    def __init__(self, *args, json_mode=False, **kwargs):
        self._json_mode = json_mode
        super().__init__(*args, **kwargs)

    def error(self, message):
        if self._json_mode:
            print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
            sys.exit(2)
        super().error(message)


def _plural(n, singular, plural=None):
    return f'{n} {singular if n == 1 else (plural or singular + "s")}'


def _fmt_paras(paras, max_show=20):
    if len(paras) <= max_show:
        return '[' + ', '.join(str(x) for x in paras) + ']'
    head = ', '.join(str(x) for x in paras[:max_show])
    return f'[{head}, ... +{len(paras) - max_show}]'


def get_east_font(run):
    rPr = run._element.rPr
    if rPr is not None:
        rf = rPr.find(qn('w:rFonts'))
        if rf is not None:
            ea = rf.get(qn('w:eastAsia'))
            if ea:
                return ea
    return run.font.name


def group_issues(raw_issues):
    grouped = []
    buckets = {}
    for it in raw_issues:
        para_idx = it.get('paragraph')
        if para_idx is None:
            grouped.append({
                'code': it['code'],
                'severity': it['severity'],
                'message': it['message'],
                'fixable': it['fixable'],
            })
            continue
        key = (it['code'], it['severity'], it['fixable'])
        if key not in buckets:
            buckets[key] = {
                'code': it['code'],
                'severity': it['severity'],
                'base_message': it['base_message'],
                'fixable': it['fixable'],
                'paragraphs': [],
                'details': [],
            }
            grouped.append(buckets[key])
        b = buckets[key]
        b['paragraphs'].append(para_idx)
        detail = it.get('detail')
        if detail and detail not in b['details']:
            b['details'].append(detail)

    result = []
    for item in grouped:
        if 'paragraphs' not in item:
            result.append(item)
            continue
        paras_str = _fmt_paras(item['paragraphs'])
        details = item['details'][:3]
        detail_suffix = f' ({"; ".join(details)})' if details else ''
        if len(item['details']) > 3:
            detail_suffix = f' ({"; ".join(details)}; ...)'
        result.append({
            'code': item['code'],
            'severity': item['severity'],
            'message': f'paragraphs {paras_str} {item["base_message"]}{detail_suffix}',
            'fixable': item['fixable'],
            'paragraphs': item['paragraphs'],
        })
    return result


def check_doc(path, fix=False, out_path=None, in_place=False):
    if Document is None:
        raise RuntimeError(f'缺少依赖 python-docx，请先安装: pip install python-docx ({_DOCX_IMPORT_ERR})')
    if fix and not out_path and not in_place:
        raise ValueError('使用 fix=True 时必须指定 out_path 或 in_place=True')
    if fix and out_path and in_place:
        raise ValueError('不能同时指定 out_path 与 in_place=True')

    if os.path.isfile(path) and not zipfile.is_zipfile(path):
        raise ValueError(f'文件存在但不是有效的 .docx 压缩包（可能已损坏或格式错误）: {path}')
    doc = Document(path)
    raw_issues = []
    fixes = []
    skipped_fixes = []

    sec = doc.sections[0]
    w_mm = round(sec.page_width.mm, 1)
    h_mm = round(sec.page_height.mm, 1)
    if abs(w_mm - 210) > 1.5 or abs(h_mm - 297) > 1.5:
        if fix:
            sec.page_width, sec.page_height = Mm(210), Mm(297)
            fixes.append(f'已将纸张从 {w_mm}×{h_mm} mm 调整为 A4（210×297 mm）')
        else:
            raw_issues.append({
                'code': 'PAGE_SIZE', 'severity': 'error',
                'message': f'纸张尺寸为 {w_mm}×{h_mm} mm，国标要求 A4（210×297 mm）',
                'fixable': True,
            })

    margins = [
        ('top_margin', '上边距', 37, 1.5),
        ('bottom_margin', '下边距', 35, 1.5),
        ('left_margin', '左边距', 28, 1.5),
        ('right_margin', '右边距', 26, 1.5),
    ]
    for attr, label, target, tol in margins:
        actual = round(getattr(sec, attr).mm, 1)
        if abs(actual - target) > tol:
            if fix:
                setattr(sec, attr, Mm(target))
                fixes.append(f'已将{label}从 {actual} mm 调整为 {target} mm')
            else:
                raw_issues.append({
                    'code': f'MARGIN_{attr.upper()}', 'severity': 'error',
                    'message': f'{label}为 {actual} mm，国标要求 {target}±1 mm',
                    'fixable': True,
                })

    full_text = '\n'.join(p.text for p in doc.paragraphs)
    placeholders = sorted(set(re.findall(r'\[待[补核确认][^\]]*\]', full_text)))
    if placeholders:
        raw_issues.append({
            'code': 'PLACEHOLDERS', 'severity': 'warning',
            'message': f'文稿中存在未替换的占位符: {", ".join(placeholders)}',
            'fixable': False,
        })

    # 页码检查
    has_page_field = False
    for ftr in (sec.footer, sec.even_page_footer):
        for p in ftr.paragraphs:
            if 'PAGE' in p._element.xml:
                has_page_field = True
                break
        if has_page_field:
            break
    if not has_page_field:
        raw_issues.append({
            'code': 'NO_PAGE_NUMBER', 'severity': 'warning',
            'message': '页脚未检测到页码域（PAGE），正式印发公文应编排页码',
            'fixable': False,
        })

    # 逐段检查发文字号、附件说明、成文日期、正文行距与字体
    for idx, p in enumerate(doc.paragraphs, 1):
        txt = p.text.strip()
        if not txt:
            continue

        # 发文字号检查（年份括号与“第”字、前导零）
        if re.search(r'[\[\(【（]\d{4}[\]\)）】]\s*第?\d+号', txt) or re.search(r'〔\d{4}〕(?:第\d+|0\d+)号', txt):
            if fix and len(p.runs) == 1:
                fixed_txt = re.sub(r'[\[\(【（](\d{4})[\]\)）】]', r'〔\1〕', txt)
                fixed_txt = re.sub(r'(〔\d{4}〕)第?0*(\d+号)', r'\1\2', fixed_txt)
                p.runs[0].text = fixed_txt
                fixes.append(f'已规范第 {idx} 段发文字号: {fixed_txt}')
            else:
                can_fix = len(p.runs) == 1
                if fix:
                    skipped_msg = (
                        f'第 {idx} 段发文字号含 {len(p.runs)} 个文本切片（runs），'
                        f'为避免破坏同行其他样式，已跳过自动修复: {txt}'
                    )
                    skipped_fixes.append(skipped_msg)
                raw_issues.append({
                    'code': 'DOC_NO_FORMAT', 'severity': 'error',
                    'paragraph': idx,
                    'base_message': '发文字号格式不规范（应使用六角括号〔〕，不加“第”字、不编虚位）',
                    'detail': txt if can_fix else f'{txt} [multi-run: {len(p.runs)} runs, skipped]',
                    'fixable': can_fix,
                })

        # 附件说明末尾标点检查
        if txt.startswith('附件：') and txt[-1] in '。；;，,':
            if fix and p.runs:
                p.runs[-1].text = p.runs[-1].text.rstrip('。；;，,')
                fixes.append(f'已去除第 {idx} 段附件说明末尾标点')
            else:
                if fix:
                    skipped_fixes.append(f'第 {idx} 段附件说明无可用文本切片（runs），已跳过自动修复')
                raw_issues.append({
                    'code': 'ATT_PUNCTUATION', 'severity': 'error',
                    'paragraph': idx,
                    'base_message': '附件说明末尾不应加标点符号',
                    'detail': txt,
                    'fixable': bool(p.runs),
                })

        # 成文日期检查（汉字日期或前导零）
        if re.match(r'^[二〇一二三四五六七八九十零]+年.+月.+日$', txt) or re.match(r'^\d{4}年0\d月|\d{4}年\d+月0\d日$', txt):
            raw_issues.append({
                'code': 'DATE_FORMAT', 'severity': 'warning',
                'paragraph': idx,
                'base_message': '日期应使用全称阿拉伯数字且月、日不编虚位（如 2026年3月5日）',
                'detail': txt,
                'fixable': False,
            })

        # 正文段落行距与首行缩进抽查（排除居中/右对齐标题落款、附件说明等）
        pf = p.paragraph_format
        is_body_candidate = (
            len(txt) > 25
            and pf.alignment not in (WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.RIGHT)
            and not txt.startswith(('附件：', '主送：', '抄送：', '签发人：'))
        )
        if is_body_candidate:
            line_spacing = pf.line_spacing
            is_multiple = isinstance(line_spacing, float)
            if line_spacing is None or is_multiple or abs(line_spacing.pt - 28) > 1.5:
                actual_ls = (
                    '未设置' if line_spacing is None else
                    f'{line_spacing:g} 倍' if is_multiple else
                    f'{round(line_spacing.pt, 1)} pt'
                )
                if fix:
                    pf.line_spacing = Pt(28)
                    pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY
                    fixes.append(f'已将第 {idx} 段行距设为 28 pt')
                else:
                    raw_issues.append({
                        'code': 'BODY_LINE_SPACING', 'severity': 'warning',
                        'paragraph': idx,
                        'base_message': '正文行距非固定值 28 pt',
                        'detail': actual_ls,
                        'fixable': True,
                    })

            left_ind = pf.left_indent.pt if pf.left_indent else 0
            first_ind = pf.first_line_indent.pt if pf.first_line_indent else 0
            effective_first = left_ind + first_ind
            if effective_first < 20 and not txt.endswith('：'):
                if fix:
                    pf.first_line_indent = Pt(32)
                    fixes.append(f'已将第 {idx} 段首行缩进设为 32 pt')
                else:
                    raw_issues.append({
                        'code': 'BODY_INDENT', 'severity': 'warning',
                        'paragraph': idx,
                        'base_message': '首行缩进不足（国标要求左空二字约 32 pt）',
                        'detail': f'{round(effective_first, 1)} pt',
                        'fixable': True,
                    })

            # 检查字体与字号
            for r in p.runs:
                if not r.text.strip():
                    continue
                if r.font.size and abs(r.font.size.pt - 16) > 0.6:
                    raw_issues.append({
                        'code': 'BODY_FONT_SIZE', 'severity': 'warning',
                        'paragraph': idx,
                        'base_message': '正文字号非 3 号（16 pt）',
                        'detail': f'{round(r.font.size.pt, 1)} pt',
                        'fixable': False,
                    })
                    break
                ea = get_east_font(r)
                if ea and ea not in (BODY_FONTS | HEI_FONTS | KAI_FONTS):
                    raw_issues.append({
                        'code': 'BODY_FONT_NAME', 'severity': 'info',
                        'paragraph': idx,
                        'base_message': '使用非常规公文字体，请确认是否符合发文机关字体要求',
                        'detail': ea,
                        'fixable': False,
                    })
                    break

    issues = group_issues(raw_issues)

    saved_to = None
    if fix:
        saved_to = out_path if out_path else path
        parent = os.path.dirname(os.path.abspath(saved_to))
        if parent:
            os.makedirs(parent, exist_ok=True)
        doc.save(saved_to)

    err_cnt = sum(1 for x in issues if x['severity'] == 'error')
    warn_cnt = sum(1 for x in issues if x['severity'] == 'warning')
    info_cnt = sum(1 for x in issues if x['severity'] == 'info')
    return {
        'ok': err_cnt == 0,
        'file': os.path.abspath(path),
        'fixed_file': os.path.abspath(saved_to) if saved_to else None,
        'paragraphs': len(doc.paragraphs),
        'summary': {
            'errors': err_cnt,
            'warnings': warn_cnt,
            'infos': info_cnt,
            'fixes_applied': len(fixes),
            'fixes_skipped': len(skipped_fixes),
        },
        'issues': issues,
        'fixes': fixes,
        'skipped_fixes': skipped_fixes,
    }


def format_compact_report(report):
    s = report['summary']
    status = 'OK' if report['ok'] else 'ERR'
    target = report['fixed_file'] or report['file']
    parts = [
        _plural(report['paragraphs'], 'paragraph'),
        _plural(s['errors'], 'error'),
        _plural(s['warnings'], 'warning'),
    ]
    if s['fixes_applied']:
        parts.append(f'{s["fixes_applied"]} fixed')
    if s['fixes_skipped']:
        parts.append(f'{s["fixes_skipped"]} skipped')
    lines = [f'{status} {target} ({", ".join(parts)})']
    for it in report['issues']:
        lines.append(f'  [{it["severity"].upper()}] {it["code"]}: {it["message"]}')
    for fx in report['fixes']:
        lines.append(f'  [FIXED] {fx}')
    for sk in report['skipped_fixes']:
        lines.append(f'  [SKIPPED] {sk}')
    return '\n'.join(lines)


def _fail(msg, json_mode, code=1):
    if json_mode:
        print(json.dumps({'ok': False, 'error': msg}, ensure_ascii=False))
    else:
        print(f'ERROR: {msg}', file=sys.stderr)
    sys.exit(code)


def main():
    json_mode = '--json' in sys.argv[1:]
    ap = JsonFriendlyParser(description='GB/T 9704-2012 公文格式校验与修复工具', json_mode=json_mode)
    ap.add_argument('docx', help='待检查的 .docx 文件')
    ap.add_argument('--fix', action='store_true', help='自动修复可安全处理的格式问题（须配合 -o 或 --in-place）')
    ap.add_argument('-o', '--out', help='修复后输出路径')
    ap.add_argument('--in-place', action='store_true', help='允许使用 --fix 原地覆盖输入文件')
    ap.add_argument('--json', action='store_true', help='输出 JSON 格式报告')
    args = ap.parse_args()

    try:
        if not os.path.isfile(args.docx):
            _fail(f'文件不存在: {args.docx}', args.json)
        if args.fix and not args.out and not args.in_place:
            _fail('使用 --fix 时必须指定 -o <输出路径> 或 --in-place（禁止无参数静默覆盖原文件）', args.json)
        if args.fix and args.out and args.in_place:
            _fail('不能同时指定 -o/--out 和 --in-place', args.json)

        report = check_doc(args.docx, fix=args.fix, out_path=args.out, in_place=args.in_place)
    except SystemExit:
        raise
    except Exception as exc:
        _fail(str(exc), args.json)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(format_compact_report(report))

    sys.exit(0 if report['ok'] else 1)


if __name__ == '__main__':
    main()
