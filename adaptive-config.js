export const ADAPTIVE_CONFIG = Object.freeze({
  version: 1,
  weights: Object.freeze([40, 35, 20, 5]),
  skills: Object.freeze([
    ["zh-en"], ["zh-en", "context-sense"], ["spelling", "context-sense"], ["context-sense"]
  ].map(Object.freeze)),
  recentDays: 7, errorBoost: 2, ageDays: 14, importanceGain: 0.5, gap: 2, options: 4
});

// Each row is a conservative exclusion set, never a source of correct answers.
export const SYNONYM_CONFLICT_GROUPS = Object.freeze([
  ["bike","bicycle","腳踏車","自行車","單車"],
  ["car","automobile","汽車","轎車"],
  ["plane","airplane","aeroplane","飛機"],
  ["movie","film","電影","影片"],
  ["photo","photograph","相片","照片"],
  ["sofa","couch","沙發"],
  ["gift","present","禮物","贈禮"],
  ["job","occupation","職業","工作"],
  ["kid","child","孩子","小孩","兒童"],
  ["student","pupil","學生","學童"],
  ["doctor","physician","醫生","醫師"],
  ["store","shop","商店","店鋪"],
  ["garbage","trash","rubbish","垃圾"],
  ["buy","purchase","買","購買"],
  ["begin","start","開始","著手"],
  ["end","finish","結束","完成"],
  ["choose","select","挑選","選擇"],
  ["help","assist","幫忙","協助","幫助"],
  ["answer","reply","回答","答覆"],
  ["need","require","需要","需求"],
  ["big","large","大的","巨大的"],
  ["small","little","小的","微小的"],
  ["fast","quick","迅速的","快速的"],
  ["happy","glad","joyful","高興的","快樂的"],
  ["important","significant","重要的","重大的"],
  ["difficult","hard","困難的","艱難的"],
  ["beautiful","pretty","美麗的","漂亮的"],
  ["smart","clever","intelligent","聰明的","有才智的"]
].map(Object.freeze));
