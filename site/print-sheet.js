import { timecode } from '../rehearsal/fixtures.js';
import { load } from './client.js';
import { button, card, el, field, link, select, table } from './ui.js';

const groups = { all: '全部岗位', floor: '舞台与换景', cast: '出演队候场', captions: '主持与字幕' };

function byProgram(row) {
  const meta = row.id + ' · ' + row.role + ' · ' + timecode(row.start) + ' 至 ' + timecode(row.end);
  const floor = row.floor && el('p', {},
    '换景 ' + timecode(row.floor.setup) + ' · ' + row.floor.kit
    + (row.floor.handoff ? ' · 承接 ' + row.floor.handoff + ' · 机动 ' + row.floor.slack + ' 秒' : ' · 开场前确认'));
  const cast = row.cast && el('p', {}, row.cast.team + ' · ' + timecode(row.cast.ready) + ' 就位');
  const cues = row.cues && table('提示与字幕', ['节目内', '联演计划', '内容'], row.cues.map(cue => [
    timecode(cue.at), timecode(cue.planned), cue.text,
  ]));
  return card(el('h2', {}, row.title), el('p', { class: 'status' }, meta), floor, cast, cues);
}

export async function page({ signal }) {
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const version = params.get('version') ?? '';
  const group = params.get('desk') ?? 'all';
  const qs = new URLSearchParams({ desk: group });
  const report = await load('sheet/' + encodeURIComponent(version) + '?' + qs, signal);
  const switcher = select('desk', groups, report.desk);
  switcher.addEventListener('change', () => {
    location.hash = 'sheet?' + new URLSearchParams({ version: report.version, desk: switcher.value });
  });
  const print = button('打印走台单');
  print.addEventListener('click', () => window.print());
  return [
    el('h1', {}, report.title + '走台单'),
    el('p', {}, '第 ' + report.version + ' 版 · ' + report.label + ' · ' + report.note),
    el('p', {}, el('code', {}, report.seal)),
    el('div', { class: 'sheet-controls actions' }, field('岗位', switcher), print, link('返回节目校核', '#draft')),
    ...report.lines.map(byProgram),
  ];
}
