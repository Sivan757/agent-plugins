#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""od_ppt_check.py —— 检查 PPTX 尺寸、标题、文本溢出风险、连续版式与讲稿覆盖情况

用法：
  python3 od_ppt_check.py deck.pptx
  python3 od_ppt_check.py deck.pptx --json
"""
import argparse
import json
import os
import sys
import zipfile

try:
    from pptx import Presentation
    _PPTX_IMPORT_ERR = None
except ImportError as exc:
    Presentation = None
    _PPTX_IMPORT_ERR = exc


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


def _fmt_slides(slides, max_show=20):
    if len(slides) <= max_show:
        return '[' + ', '.join(str(x) for x in slides) + ']'
    head = ', '.join(str(x) for x in slides[:max_show])
    return f'[{head}, ... +{len(slides) - max_show}]'


def group_issues(raw_issues):
    grouped = []
    buckets = {}
    for it in raw_issues:
        slide_idx = it.get('slide')
        if not slide_idx:
            grouped.append({k: v for k, v in it.items() if k != 'base_message'})
            continue
        key = (it['code'], it['severity'])
        if key not in buckets:
            buckets[key] = {
                'code': it['code'],
                'severity': it['severity'],
                'base_message': it['base_message'],
                'slides': [],
                'details': [],
            }
            grouped.append(buckets[key])
        b = buckets[key]
        if slide_idx not in b['slides']:
            b['slides'].append(slide_idx)
        detail = it.get('detail')
        if detail and detail not in b['details']:
            b['details'].append(detail)

    result = []
    for item in grouped:
        if 'slides' not in item or 'base_message' not in item:
            result.append(item)
            continue
        slides_str = _fmt_slides(item['slides'])
        details = item['details'][:3]
        detail_suffix = f' ({"; ".join(details)})' if details else ''
        if len(item['details']) > 3:
            detail_suffix = f' ({"; ".join(details)}; ...)'
        result.append({
            'code': item['code'],
            'severity': item['severity'],
            'message': f'slides {slides_str} {item["base_message"]}{detail_suffix}',
            'slides': item['slides'],
        })
    return result


def check_pptx(path):
    if Presentation is None:
        raise RuntimeError(f'缺少依赖 python-pptx，请先安装: pip install python-pptx ({_PPTX_IMPORT_ERR})')

    if os.path.isfile(path) and not zipfile.is_zipfile(path):
        raise ValueError(f'文件存在但不是有效的 .pptx 压缩包（可能已损坏或格式错误）: {path}')
    prs = Presentation(path)
    raw_issues = []

    if len(prs.slides) == 0:
        raw_issues.append({
            'slide': 0, 'code': 'EMPTY_DECK', 'severity': 'error',
            'message': '演示文稿不含任何幻灯片（0 slides）',
        })

    w_in = round(prs.slide_width.inches, 2)
    h_in = round(prs.slide_height.inches, 2)
    if abs(w_in - 13.33) > 0.2 or abs(h_in - 7.5) > 0.2:
        raw_issues.append({
            'slide': 0, 'code': 'SLIDE_SIZE', 'severity': 'warning',
            'message': f'页面尺寸为 {w_in}×{h_in} in，建议使用 16:9 宽屏（13.33×7.5 in）',
        })

    prev_layout = None
    streak = 0
    notes_missing = []

    for idx, slide in enumerate(prs.slides, 1):
        lname = slide.slide_layout.name
        if lname == prev_layout:
            streak += 1
            if streak >= 3 and lname not in ('仅标题（自由版式）', 'Title Only'):
                raw_issues.append({
                    'slide': idx, 'code': 'REPEATED_LAYOUT', 'severity': 'info',
                    'base_message': '连续 3 页及以上使用相同版式，建议穿插双栏/表格/时间轴',
                    'detail': f'"{lname}"×{streak}',
                })
        else:
            prev_layout = lname
            streak = 1

        title_text = ''
        if slide.shapes.title and slide.shapes.title.has_text_frame:
            title_text = slide.shapes.title.text_frame.text.strip()
        if not title_text and lname not in ('空白页', 'Blank'):
            raw_issues.append({
                'slide': idx, 'code': 'MISSING_TITLE', 'severity': 'warning',
                'base_message': '未检测到主标题',
            })

        # 文本框溢出风险粗检：字数过多或极小字号
        dense_flagged = False
        tiny_flagged = False
        for sh in slide.shapes:
            if not sh.has_text_frame:
                continue
            txt = sh.text_frame.text.strip()
            if not txt:
                continue
            area_in2 = (sh.width.inches or 0) * (sh.height.inches or 0)
            if not dense_flagged and area_in2 > 0 and len(txt) / area_in2 > 38:
                raw_issues.append({
                    'slide': idx, 'code': 'DENSE_TEXT', 'severity': 'warning',
                    'base_message': '存在高密度文本框，可能溢出或字号偏小',
                    'detail': f'{len(txt)}字/{round(area_in2, 1)}in²',
                })
                dense_flagged = True
            if not tiny_flagged:
                for p in sh.text_frame.paragraphs:
                    for r in p.runs:
                        if r.font.size and r.font.size.pt < 11:
                            raw_issues.append({
                                'slide': idx, 'code': 'TINY_FONT', 'severity': 'warning',
                                'base_message': '存在小于 11 pt 的正文，投屏清晰度不足',
                                'detail': f'{round(r.font.size.pt, 1)}pt',
                            })
                            tiny_flagged = True
                            break
                    if tiny_flagged:
                        break

        notes = ''
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame.text.strip()
        if not notes:
            notes_missing.append(idx)

    if notes_missing and len(notes_missing) < len(prs.slides):
        raw_issues.append({
            'slide': 0, 'code': 'PARTIAL_NOTES', 'severity': 'info',
            'slides': notes_missing,
            'message': f'slides {_fmt_slides(notes_missing)} 缺少演讲者备注',
        })

    issues = group_issues(raw_issues)
    err_cnt = sum(1 for x in issues if x['severity'] == 'error')
    warn_cnt = sum(1 for x in issues if x['severity'] == 'warning')
    info_cnt = sum(1 for x in issues if x['severity'] == 'info')
    return {
        'ok': err_cnt == 0,
        'file': os.path.abspath(path),
        'slides': len(prs.slides),
        'notes_coverage': f'{len(prs.slides) - len(notes_missing)}/{len(prs.slides)}',
        'summary': {'errors': err_cnt, 'warnings': warn_cnt, 'infos': info_cnt},
        'issues': issues,
    }


def format_compact_report(rep):
    s = rep['summary']
    status = 'OK' if rep['ok'] else 'ERR'
    parts = [
        _plural(rep['slides'], 'slide'),
        f'notes {rep["notes_coverage"]}',
        _plural(s['errors'], 'error'),
        _plural(s['warnings'], 'warning'),
    ]
    lines = [f'{status} {rep["file"]} ({", ".join(parts)})']
    for it in rep['issues']:
        lines.append(f'  [{it["severity"].upper()}] {it["code"]}: {it["message"]}')
    return '\n'.join(lines)


def _fail(msg, json_mode, code=1):
    if json_mode:
        print(json.dumps({'ok': False, 'error': msg}, ensure_ascii=False))
    else:
        print(f'ERROR: {msg}', file=sys.stderr)
    sys.exit(code)


def main():
    json_mode = '--json' in sys.argv[1:]
    ap = JsonFriendlyParser(description='党政培训 PPTX 结构与版面风险检查', json_mode=json_mode)
    ap.add_argument('pptx', help='待检查的 .pptx 文件')
    ap.add_argument('--json', action='store_true', help='以 JSON 格式输出')
    args = ap.parse_args()

    try:
        if not os.path.isfile(args.pptx):
            _fail(f'文件不存在: {args.pptx}', args.json)
        rep = check_pptx(args.pptx)
    except SystemExit:
        raise
    except Exception as exc:
        _fail(str(exc), args.json)

    if args.json:
        print(json.dumps(rep, ensure_ascii=False, indent=2))
    else:
        print(format_compact_report(rep))

    sys.exit(0 if rep['ok'] else 1)


if __name__ == '__main__':
    main()
