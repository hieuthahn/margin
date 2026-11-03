import { formatPageExtras } from '../../../src/page-sections.js';

const ok = (label, passed, extra = '') => console.log(passed ? 'PASS' : 'FAIL', label, extra);
const frame = (lists) => ({ url: 'https://shop.test/', text: '', comments: [], shadowText: '', tables: [], images: [], files: [], lists });
const rows = Array.from({ length: 2000 }, (_, i) => `ROW-${i}: ${'đơn hàng đang giao tới kho miền nam '.repeat(3)}`);
const text = formatPageExtras([frame([{ rows, complete: true }])], { mainText: '', mainUrl: '' });

ok('a list over the section limit keeps its first rows', text.includes('ROW-0:') && text.includes('ROW-100:'), text.slice(0, 200));
ok('a list over the section limit says how many rows it left out', /\(\d+ more left out to fit the size limit\)/.test(text) && !text.includes('ROW-1999:'));
ok('the section stays within its limit', text.length <= 201000, String(text.length));
