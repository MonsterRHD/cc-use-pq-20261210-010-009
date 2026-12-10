export const roles = {
  launch: '展览开场',
  recital: '诗歌朗诵',
  group: '合唱',
  exhibit: '作品讲解',
};

export const teams = {
  elm: '榆荫组',
  brook: '石桥组',
  violet: '紫藤组',
  host: '联合主持',
};

export const kits = {
  stands: { title: '展架', change: 25 },
  handheld: { title: '手持话筒', change: 12 },
  choir: { title: '合唱架', change: 35 },
  clear: { title: '空台', change: 8 },
};

export const cards = [
  { id: 'S01', title: '纸上行旅', kind: 'launch', team: 'host', kit: 'stands',
    start: 0, duration: 90, cues: [{ at: 0, text: '校园书画巡展开始' }, { at: 45, text: '请在展架前留出通道' }] },
  { id: 'S02', title: '笔下的远山', kind: 'exhibit', team: 'elm', kit: 'stands',
    start: 110, duration: 100, cues: [{ at: 0, text: '从纸上看山色' }, { at: 60, text: '下一幅是合作长卷' }] },
  { id: 'S03', title: '我走过的小路', kind: 'recital', team: 'brook', kit: 'handheld',
    start: 238, duration: 120, cues: [{ at: 0, text: '早晨的路，还带着露珠' }, { at: 65, text: '我们往有光的地方走' }] },
  { id: 'S04', title: '回声里的同伴', kind: 'recital', team: 'violet', kit: 'handheld',
    start: 382, duration: 130, cues: [{ at: 0, text: '请听我们共同的故事' }, { at: 80, text: '把话说给远方的伙伴' }] },
  { id: 'S05', title: '同一片晴空', kind: 'group', team: 'elm', kit: 'choir',
    start: 550, duration: 140, cues: [{ at: 0, text: '合唱：同一片晴空' }, { at: 90, text: '谢谢每一位同行者' }] },
  { id: 'S06', title: '展场再见', kind: 'exhibit', team: 'host', kit: 'clear',
    start: 715, duration: 70, cues: [{ at: 0, text: '欢迎继续欣赏展览' }, { at: 40, text: '本场联演即将结束' }] },
];

export function firstDraft() {
  return { revision: 1, title: '诗画校园联演', cards: structuredClone(cards) };
}

export const publicStates = {
  idle: '等待演出', live: '正在演出', paused: '演出暂停', done: '演出结束',
};

export const stepNames = {
  published: '签发台本', opened: '开场', started: '节目上场', caption: '发出字幕',
  paused: '暂停', resumed: '恢复', finished: '节目退场', skipped: '节目跳过', closed: '落幕',
};

export function timecode(seconds) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
