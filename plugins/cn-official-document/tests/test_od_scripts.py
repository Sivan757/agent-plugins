#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
OD_WORD = PLUGIN_ROOT / 'skills' / 'od-word' / 'scripts' / 'od_word.py'
OD_CHECK = PLUGIN_ROOT / 'skills' / 'od-word' / 'scripts' / 'od_check.py'
OD_PPT = PLUGIN_ROOT / 'skills' / 'od-ppt' / 'scripts' / 'od_ppt.py'
OD_PPT_CHECK = PLUGIN_ROOT / 'skills' / 'od-ppt' / 'scripts' / 'od_ppt_check.py'
WORD_EXAMPLES = PLUGIN_ROOT / 'skills' / 'od-word' / 'examples'
PPT_EXAMPLES = PLUGIN_ROOT / 'skills' / 'od-ppt' / 'examples'

HAS_DOCX = importlib.util.find_spec('docx') is not None
HAS_PPTX = importlib.util.find_spec('pptx') is not None


def run_cli(script, args, stdin_text=None):
    return subprocess.run(
        [sys.executable, str(script), *args],
        input=stdin_text,
        text=True,
        capture_output=True,
        check=False,
    )


class TestCliValidationAndJsonErrors(unittest.TestCase):
    def test_od_word_missing_file_json_no_traceback(self):
        r = run_cli(OD_WORD, ['/nonexistent/draft.md', '--json'])
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn('Traceback', r.stderr + r.stdout)
        data = json.loads(r.stdout)
        self.assertFalse(data['ok'])
        self.assertIn('不存在', data['error'])

    def test_od_word_stdin_requires_out_json(self):
        r = run_cli(OD_WORD, ['-', '--json'], stdin_text='---\ntitle: 测试\n---\n正文')
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn('Traceback', r.stderr + r.stdout)
        data = json.loads(r.stdout)
        self.assertFalse(data['ok'])
        self.assertIn('-o', data['error'])

    def test_od_word_invalid_format_lists_valid_choices(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'out.docx')
            md = '---\nformat: flyer\ntitle: 测试通知\n---\n正文内容。'
            r = run_cli(OD_WORD, ['-', '-o', out, '--json'], stdin_text=md)
            self.assertNotEqual(r.returncode, 0)
            self.assertNotIn('Traceback', r.stderr + r.stdout)
            data = json.loads(r.stdout)
            self.assertFalse(data['ok'])
            for fmt in ('standard', 'letter', 'command', 'minutes'):
                self.assertIn(fmt, data['error'])

    def test_od_word_missing_title_fails_fast_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'out.docx')
            md = '---\norg: 某某单位\n---\n只有正文没有标题。'
            r = run_cli(OD_WORD, ['-', '-o', out, '--json'], stdin_text=md)
            self.assertNotEqual(r.returncode, 0)
            data = json.loads(r.stdout)
            self.assertFalse(data['ok'])
            self.assertIn('title', data['error'])

    def test_od_word_argparse_error_under_json(self):
        r = run_cli(OD_WORD, ['--json'])
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn('Traceback', r.stderr + r.stdout)
        data = json.loads(r.stdout)
        self.assertFalse(data['ok'])

    def test_od_check_missing_file_json(self):
        r = run_cli(OD_CHECK, ['/nonexistent/doc.docx', '--json'])
        self.assertNotEqual(r.returncode, 0)
        data = json.loads(r.stdout)
        self.assertFalse(data['ok'])

    def test_od_ppt_invalid_json_returns_json_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'out.pptx')
            r = run_cli(OD_PPT, ['-', '-o', out, '--json'], stdin_text='{bad json')
            self.assertNotEqual(r.returncode, 0)
            self.assertNotIn('Traceback', r.stderr + r.stdout)
            data = json.loads(r.stdout)
            self.assertFalse(data['ok'])

    def test_od_ppt_check_missing_file_json(self):
        r = run_cli(OD_PPT_CHECK, ['/nonexistent/deck.pptx', '--json'])
        self.assertNotEqual(r.returncode, 0)
        data = json.loads(r.stdout)
        self.assertFalse(data['ok'])

    def test_invalid_slide_type_and_theme_fail_fast_with_choices(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'bad.pptx')
            bad_t = {'theme': 'red-gold', 'pages': [{'t': 'hero_banner', 'title': 'X'}]}
            r = run_cli(OD_PPT, ['-', '-o', out, '--json'], stdin_text=json.dumps(bad_t))
            self.assertNotEqual(r.returncode, 0)
            self.assertFalse(os.path.exists(out))
            data = json.loads(r.stdout)
            self.assertFalse(data['ok'])
            self.assertIn('hero_banner', data['error'])
            self.assertIn('cover', data['error'])
            self.assertIn('timeline', data['error'])

            bad_theme = {'theme': 'neon-pink', 'pages': [{'t': 'cover', 'title': 'X'}]}
            r2 = run_cli(OD_PPT, ['-', '-o', out, '--json'], stdin_text=json.dumps(bad_theme))
            self.assertNotEqual(r2.returncode, 0)
            data2 = json.loads(r2.stdout)
            self.assertIn('red-gold', data2['error'])
            self.assertIn('gov-blue', data2['error'])


@unittest.skipUnless(HAS_DOCX, 'python-docx not installed in this Python interpreter')
class TestOdWordAndCheck(unittest.TestCase):
    def test_examples_generate_and_pass_auto_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            for md_path in sorted(WORD_EXAMPLES.glob('*.md')):
                out_path = os.path.join(tmp, md_path.stem + '.docx')
                r = run_cli(OD_WORD, [str(md_path), '-o', out_path, '--json'])
                self.assertEqual(r.returncode, 0, msg=f'{md_path.name}: {r.stdout} {r.stderr}')
                data = json.loads(r.stdout)
                self.assertTrue(data['ok'])
                self.assertIsNotNone(data['check'])
                self.assertEqual(data['check']['summary']['errors'], 0)

    def test_stdin_and_compact_plain_text_and_no_check(self):
        md = (
            '---\n'
            'type: 通知\n'
            'org: 测试机关\n'
            'number: 测发〔2026〕1号\n'
            'title: 关于测试标准输入与提示的通知\n'
            'to: 各下属单位\n'
            'date: 2026年5月1日\n'
            '---\n'
            '一、工作安排\n\n'
            '**加粗段落**请认真落实[待补：具体数字]项任务。\n'
            '- 无序列表项一\n'
            '## 二级井号标题\n'
        )
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'stdin.docx')
            r = run_cli(OD_WORD, ['-', '-o', out], stdin_text=md)
            self.assertEqual(r.returncode, 0, msg=r.stdout + r.stderr)
            self.assertTrue(r.stdout.startswith('OK '))
            self.assertIn('paragraphs', r.stdout)
            self.assertIn('MARKDOWN_BOLD', r.stdout)
            self.assertIn('MARKDOWN_LIST', r.stdout)
            self.assertIn('MARKDOWN_HEADING', r.stdout)
            self.assertIn('PLACEHOLDERS', r.stdout)

            out_nc = os.path.join(tmp, 'nocheck.docx')
            r2 = run_cli(OD_WORD, ['-', '-o', out_nc, '--no-check', '--json'], stdin_text=md)
            self.assertEqual(r2.returncode, 0)
            data2 = json.loads(r2.stdout)
            self.assertIsNone(data2['check'])
            codes = {w['code'] for w in data2['warnings']}
            self.assertTrue({'MARKDOWN_BOLD', 'MARKDOWN_LIST', 'MARKDOWN_HEADING'}.issubset(codes))

    def test_od_check_exit_code_grouping_and_safe_fix(self):
        from docx import Document
        from docx.shared import Mm, Pt

        with tempfile.TemporaryDirectory() as tmp:
            bad = os.path.join(tmp, 'bad.docx')
            doc = Document()
            sec = doc.sections[0]
            sec.top_margin = Mm(10)
            p_no = doc.add_paragraph('测发[2026]第03号')
            p_att = doc.add_paragraph('附件：工作方案。')
            for i in range(3):
                bp = doc.add_paragraph('这是一段用于测试段落问题归组与字号检测的正文内容，长度需要超过二十五个汉字才能触发检查。')
                bp.runs[0].font.size = Pt(12)
            doc.save(bad)

            # Check returns exit code 1 and grouped BODY_FONT_SIZE
            r = run_cli(OD_CHECK, [bad, '--json'])
            self.assertEqual(r.returncode, 1)
            rep = json.loads(r.stdout)
            self.assertFalse(rep['ok'])
            self.assertGreater(rep['summary']['errors'], 0)
            font_issues = [it for it in rep['issues'] if it['code'] == 'BODY_FONT_SIZE']
            self.assertEqual(len(font_issues), 1)
            self.assertEqual(font_issues[0]['paragraphs'], [3, 4, 5])

            # --fix without -o or --in-place must fail fast without modifying input
            before_bytes = Path(bad).read_bytes()
            r_refuse = run_cli(OD_CHECK, [bad, '--fix', '--json'])
            self.assertNotEqual(r_refuse.returncode, 0)
            self.assertFalse(json.loads(r_refuse.stdout)['ok'])
            self.assertEqual(Path(bad).read_bytes(), before_bytes)

            # --fix -o fixes fixable errors and exits 0
            fixed = os.path.join(tmp, 'fixed.docx')
            r_fix = run_cli(OD_CHECK, [bad, '--fix', '-o', fixed, '--json'])
            self.assertEqual(r_fix.returncode, 0, msg=r_fix.stdout + r_fix.stderr)
            rep_fix = json.loads(r_fix.stdout)
            self.assertTrue(rep_fix['ok'])
            self.assertGreater(rep_fix['summary']['fixes_applied'], 0)

            # --fix --in-place works explicitly
            r_ip = run_cli(OD_CHECK, [bad, '--fix', '--in-place'])
            self.assertEqual(r_ip.returncode, 0, msg=r_ip.stdout + r_ip.stderr)
            self.assertTrue(r_ip.stdout.startswith('OK '))

    def test_od_check_multiple_line_spacing_check_and_fix(self):
        from docx import Document
        from docx.enum.text import WD_LINE_SPACING
        from docx.shared import Mm, Pt

        with tempfile.TemporaryDirectory() as tmp:
            for spacing in (1.5, 2.0):
                with self.subTest(spacing=spacing):
                    source = os.path.join(tmp, f'spacing_{spacing}.docx')
                    fixed = os.path.join(tmp, f'spacing_{spacing}_fixed.docx')
                    doc = Document()
                    sec = doc.sections[0]
                    sec.page_width, sec.page_height = Mm(210), Mm(297)
                    sec.top_margin, sec.bottom_margin = Mm(37), Mm(35)
                    sec.left_margin, sec.right_margin = Mm(28), Mm(26)
                    for line_spacing in (spacing, Pt(28)):
                        p = doc.add_paragraph('这是一段用于检验外部公文倍数行距的正文内容，长度超过二十五个汉字。')
                        p.paragraph_format.line_spacing = line_spacing
                        p.paragraph_format.first_line_indent = Pt(32)
                        p.runs[0].font.size = Pt(16)
                    doc.save(source)
                    original = Path(source).read_bytes()

                    checked = run_cli(OD_CHECK, [source, '--json'])
                    self.assertEqual(checked.returncode, 0, msg=checked.stdout + checked.stderr)
                    report = json.loads(checked.stdout)
                    issues = [it for it in report['issues'] if it['code'] == 'BODY_LINE_SPACING']
                    self.assertEqual(len(issues), 1)
                    self.assertEqual(issues[0]['paragraphs'], [1])
                    self.assertIn(f'{spacing:g} 倍', issues[0]['message'])
                    self.assertTrue(issues[0]['fixable'])

                    repaired = run_cli(OD_CHECK, [source, '--fix', '-o', fixed, '--json'])
                    self.assertEqual(repaired.returncode, 0, msg=repaired.stdout + repaired.stderr)
                    self.assertTrue(json.loads(repaired.stdout)['ok'])
                    self.assertEqual(Path(source).read_bytes(), original)
                    for p in Document(fixed).paragraphs:
                        self.assertEqual(p.paragraph_format.line_spacing_rule, WD_LINE_SPACING.EXACTLY)
                        self.assertAlmostEqual(p.paragraph_format.line_spacing.pt, 28)
                    rechecked = run_cli(OD_CHECK, [fixed, '--json'])
                    self.assertEqual(rechecked.returncode, 0, msg=rechecked.stdout + rechecked.stderr)
                    self.assertFalse(any(it['code'] == 'BODY_LINE_SPACING' for it in json.loads(rechecked.stdout)['issues']))

    def test_od_check_fix_reports_skipped_multi_run_doc_no(self):
        from docx import Document

        with tempfile.TemporaryDirectory() as tmp:
            doc_path = os.path.join(tmp, 'multirun.docx')
            doc = Document()
            p = doc.add_paragraph()
            p.add_run('测发[2026]5号')
            p.add_run('\t签发人：张三')
            doc.save(doc_path)

            out_path = os.path.join(tmp, 'multirun_fixed.docx')
            r = run_cli(OD_CHECK, [doc_path, '--fix', '-o', out_path, '--json'])
            self.assertEqual(r.returncode, 1)
            rep = json.loads(r.stdout)
            self.assertFalse(rep['ok'])
            self.assertEqual(rep['summary']['fixes_skipped'], 1)
            self.assertTrue(any('runs' in s for s in rep['skipped_fixes']))
            doc_no_issues = [it for it in rep['issues'] if it['code'] == 'DOC_NO_FORMAT']
            self.assertEqual(len(doc_no_issues), 1)
            self.assertFalse(doc_no_issues[0]['fixable'])


@unittest.skipUnless(HAS_PPTX, 'python-pptx not installed in this Python interpreter')
class TestOdPptAndCheck(unittest.TestCase):
    def test_examples_generate_and_pass_auto_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            for cfg_path in sorted(PPT_EXAMPLES.glob('*.json')):
                out_pptx = os.path.join(tmp, cfg_path.stem + '.pptx')
                r = run_cli(OD_PPT, [str(cfg_path), '-o', out_pptx, '--json'])
                self.assertEqual(r.returncode, 0, msg=f'{cfg_path.name}: {r.stdout} {r.stderr}')
                data = json.loads(r.stdout)
                self.assertTrue(data['ok'])
                self.assertIsNotNone(data['check'])
                self.assertEqual(data['check']['summary']['errors'], 0)

    def test_dict_and_tuple_shapes_stdin_and_aliases(self):
        deck = {
            'topic': '字典结构兼容测试',
            'theme': 'gov-blue',
            'pages': [
                {'t': 'cover', 'title': '测试封面', 'subtitle': '兼容验证', 'script': '开场'},
                {
                    't': 'toc',
                    'title': '目录',
                    'items': [{'title': '第一项', 'desc': '字典形式'}, ['第二项', '元组形式']],
                    'script': '目录说明',
                },
                {
                    't': 'content',
                    'title': '卡片兼容测试',
                    'cards': [
                        {'title': '字典卡片', 'desc': '支持 title 与 desc'},
                        ['元组卡片', '支持二元组'],
                    ],
                    'script': '卡片讲解',
                },
                {
                    't': 'stats',
                    'title': '指标兼容测试',
                    'metrics': [
                        {'value': 98, 'label': '完成率', 'desc': '数值自动转字符串'},
                        ['120项', '任务数', '位置元组'],
                    ],
                    'script': '指标讲解',
                },
                {
                    't': 'timeline',
                    'title': '流程兼容测试',
                    'flow': [
                        {'stage': '阶段一', 'title': '启动', 'desc': '完成准备'},
                        ['阶段二', '推进', '全面落地'],
                    ],
                    'script': '流程讲解',
                },
                {
                    't': 'steps',
                    'title': '层级兼容测试',
                    'layers': [
                        {'layer': 'L1', 'title': '基础层', 'desc': '基础设施'},
                        ['L2', '应用层', '业务场景'],
                    ],
                    'script': '层级讲解',
                },
                {
                    't': 'table',
                    'title': '表格数字兼容',
                    'rows': [['项目', '数量'], ['任务A', 15]],
                    'script': '表格讲解',
                },
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, 'mixed.pptx')
            r = run_cli(OD_PPT, ['-', '-o', out], stdin_text=json.dumps(deck, ensure_ascii=False))
            self.assertEqual(r.returncode, 0, msg=r.stdout + r.stderr)
            self.assertTrue(r.stdout.startswith('OK '))
            self.assertIn('7 slides', r.stdout)

    def test_table_empty_cells_and_ragged_rows_generate(self):
        from pptx import Presentation

        cases = [
            [['项目', '负责人'], ['任务A', '']],
            [['项目', ''], ['任务A', '甲']],
            [['项目', '负责人'], ['任务A'], []],
        ]
        with tempfile.TemporaryDirectory() as tmp:
            for idx, rows in enumerate(cases):
                with self.subTest(rows=rows):
                    out = os.path.join(tmp, f'table_{idx}.pptx')
                    cfg = {'pages': [{'t': 'table', 'title': '工作安排', 'rows': rows}]}
                    r = run_cli(OD_PPT, ['-', '-o', out, '--json'], stdin_text=json.dumps(cfg, ensure_ascii=False))
                    self.assertEqual(r.returncode, 0, msg=r.stdout + r.stderr)
                    self.assertTrue(json.loads(r.stdout)['ok'])
                    prs = Presentation(out)
                    self.assertEqual(len(prs.slides), 1)
                    tables = [sh.table for sh in prs.slides[0].shapes if sh.has_table]
                    self.assertEqual(len(tables), 1)
                    table = tables[0]
                    self.assertEqual(len(table.rows), len(rows))
                    self.assertEqual(len(table.columns), 2)
                    for ri, row in enumerate(rows):
                        for ci in range(2):
                            cell = table.cell(ri, ci)
                            self.assertEqual(cell.text, row[ci] if ci < len(row) else '')
                            run = cell.text_frame.paragraphs[0].runs[0]
                            self.assertEqual(run.font.size.pt, 18)
                            self.assertEqual(run.font.bold, ri == 0 or ci == 0)

    def test_od_ppt_check_empty_deck_exits_nonzero_and_grouping(self):
        from pptx import Presentation
        from pptx.util import Inches

        with tempfile.TemporaryDirectory() as tmp:
            empty_pptx = os.path.join(tmp, 'empty.pptx')
            prs = Presentation()
            prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
            prs.save(empty_pptx)
            r = run_cli(OD_PPT_CHECK, [empty_pptx, '--json'])
            self.assertEqual(r.returncode, 1)
            rep = json.loads(r.stdout)
            self.assertFalse(rep['ok'])
            self.assertEqual(rep['summary']['errors'], 1)

            # Test grouped MISSING_TITLE across multiple slides
            multi_pptx = os.path.join(tmp, 'notitle.pptx')
            prs2 = Presentation()
            prs2.slide_width, prs2.slide_height = Inches(13.333), Inches(7.5)
            prs2.slides.add_slide(prs2.slide_layouts[0])
            prs2.slides.add_slide(prs2.slide_layouts[0])
            prs2.save(multi_pptx)
            r2 = run_cli(OD_PPT_CHECK, [multi_pptx, '--json'])
            self.assertEqual(r2.returncode, 0)
            rep2 = json.loads(r2.stdout)
            missing = [it for it in rep2['issues'] if it['code'] == 'MISSING_TITLE']
            self.assertEqual(len(missing), 1)
            self.assertEqual(missing[0]['slides'], [1, 2])


    def test_strict_validation_and_corrupt_zip_diagnostics(self):
        with tempfile.TemporaryDirectory() as tmp:
            # od_word rejects unknown key (doc_type), unclosed YAML, bad extension; supports --validate-only
            r_key = run_cli(OD_WORD, ['-', '--validate-only', '--json'], stdin_text='---\ntitle: 通知\ndoc_type: 通知\n---\n正文')
            self.assertNotEqual(r_key.returncode, 0)
            d_key = json.loads(r_key.stdout)
            self.assertFalse(d_key['ok'])
            self.assertIn('type', d_key['error'])

            r_yaml = run_cli(OD_WORD, ['-', '--validate-only', '--json'], stdin_text='---\ntitle: [unclosed\n---\n正文')
            self.assertNotEqual(r_yaml.returncode, 0)
            self.assertFalse(json.loads(r_yaml.stdout)['ok'])

            r_ext = run_cli(OD_WORD, ['-', '-o', os.path.join(tmp, 'bad.txt'), '--json'], stdin_text='---\ntitle: 通知\n---\n正文')
            self.assertNotEqual(r_ext.returncode, 0)
            self.assertIn('.docx', json.loads(r_ext.stdout)['error'])

            r_val = run_cli(OD_WORD, ['-', '--validate-only', '--json'], stdin_text='---\ntitle: 通知\norg: 测试机关\n---\n正文')
            self.assertEqual(r_val.returncode, 0)
            self.assertTrue(json.loads(r_val.stdout)['validate_only'])

            # od_ppt rejects timeline.items, string table rows, missing cover title, bad ext; supports --validate-only
            for bad_deck, expected in [
                ({'title': 'x', 'pages': [{'t': 'cover', 'title': 'A'}]}, 'topic'),
                ({'pages': [{'t': 'timeline', 'title': 'T', 'items': ['a']}]}, 'events'),
                ({'pages': [{'t': 'table', 'title': 'T', 'rows': 'bad'}]}, 'rows'),
                ({'pages': [{'t': 'cover', 'title': ''}]}, 'title'),
            ]:
                rp = run_cli(OD_PPT, ['-', '--validate-only', '--json'], stdin_text=json.dumps(bad_deck, ensure_ascii=False))
                self.assertNotEqual(rp.returncode, 0, msg=str(bad_deck))
                self.assertIn(expected, json.loads(rp.stdout)['error'])

            rp_ext = run_cli(OD_PPT, ['-', '-o', os.path.join(tmp, 'bad.txt'), '--json'], stdin_text=json.dumps({'pages': [{'t': 'cover', 'title': 'A'}]}))
            self.assertNotEqual(rp_ext.returncode, 0)
            self.assertIn('.pptx', json.loads(rp_ext.stdout)['error'])

            rp_val = run_cli(OD_PPT, ['-', '--validate-only', '--json'], stdin_text=json.dumps({'pages': [{'t': 'cover', 'title': '封面'}]}, ensure_ascii=False))
            self.assertEqual(rp_val.returncode, 0)
            self.assertTrue(json.loads(rp_val.stdout)['validate_only'])

            # Corrupt non-zip .docx/.pptx reports corrupt package instead of Package not found
            bad_docx = os.path.join(tmp, 'corrupt.docx')
            bad_pptx = os.path.join(tmp, 'corrupt.pptx')
            Path(bad_docx).write_text('not a zip', encoding='utf-8')
            Path(bad_pptx).write_text('not a zip', encoding='utf-8')
            rc1 = run_cli(OD_CHECK, [bad_docx, '--json'])
            self.assertNotEqual(rc1.returncode, 0)
            self.assertIn('压缩包', json.loads(rc1.stdout)['error'])
            rc2 = run_cli(OD_PPT_CHECK, [bad_pptx, '--json'])
            self.assertNotEqual(rc2.returncode, 0)
            self.assertIn('压缩包', json.loads(rc2.stdout)['error'])


if __name__ == '__main__':
    unittest.main()
