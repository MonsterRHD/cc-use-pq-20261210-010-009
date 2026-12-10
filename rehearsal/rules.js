import { kits, roles, teams } from './fixtures.js';

export class Reject extends Error {
  constructor(code, message, status, details) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function requireThat(valid, code, message, status = 422, details) {
  if (!valid) throw new Reject(code, message, status, details);
}

export function bounded(value, field, min, max) {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max,
    'number', field + '允许 ' + min + ' 至 ' + max + ' 的整数');
  return value;
}

export function wording(raw, field, max) {
  requireThat(typeof raw === 'string' && raw.trim() && raw.trim().length <= max
    && !/[\u0000-\u001f\u007f]/.test(raw), 'words', field + '应有 1 至 ' + max + ' 个可见字符');
  return raw.trim();
}

export function checkRevision(value, expected) {
  requireThat(value === expected, 'stale', '该工作台已更新，请先读取当前版本', 409, { current: expected });
}

export function requestKey(value) {
  requireThat(typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value),
    'key', '操作编号无效');
  return value;
}

export function cardInput(raw) {
  requireThat(raw && typeof raw === 'object', 'card', '需要节目资料');
  requireThat(typeof raw.id === 'string' && /^[A-Z][A-Z0-9-]{1,12}$/.test(raw.id), 'id', '节目号格式无效');
  requireThat(Object.hasOwn(roles, raw.kind) && Object.hasOwn(teams, raw.team) && Object.hasOwn(kits, raw.kit),
    'category', '需要有效的节目类别、出演队及换景配置');
  const duration = bounded(raw.duration, '节目时长', 20, 900);
  requireThat(Array.isArray(raw.cues) && raw.cues.length >= 1 && raw.cues.length <= 16, 'captions', '需要 1 至 16 段字幕');
  const cues = raw.cues.map(cue => {
    requireThat(cue && typeof cue === 'object', 'captions', '字幕格式无效');
    return { at: bounded(cue.at, '字幕秒数', 0, duration - 1), text: wording(cue.text, '字幕', 100) };
  });
  requireThat(cues[0].at === 0 && cues.every((cue, i) => i === 0 || cue.at > cues[i - 1].at),
    'caption_order', '第一段字幕须在第零秒，之后要按秒递增');
  return {
    id: raw.id, title: wording(raw.title, '节目名', 48), kind: raw.kind, team: raw.team, kit: raw.kit,
    start: bounded(raw.start, '预定开场秒数', 0, 7199), duration, cues,
  };
}
