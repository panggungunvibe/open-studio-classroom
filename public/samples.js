const examples = [
  ['teacher-wooden-fish', '电子木鱼', 'https://ghpg5b9059.doubao.link/app/app_17k1zazkdjk', 'link', 'wooden-fish.webp', 1.8398],
  ['teacher-gold-miner', '黄金矿工', 'https://ghpg5b9059.doubao.link/app/app_17k2a5we6p6', 'link', 'gold-miner.webp', 1.3887],
  ['teacher-digital-human', '数字人', '/assets/teacher-digital-human.mp4', 'video', 'digital-human.webp', 0.5496],
  ['teacher-island', '个人作品集-漫游小岛', 'https://link.wtturl.cn/?target=https%3A%2F%2Fpanggungunvibe.github.io%2Fdun-island%2F&scene=im&aid=582478&lang=zh', 'link', 'island.webp', 1.8375],
  ['teacher-badge', '个人作品集-工牌', 'https://panggungunvibe.github.io/', 'link', 'badge.webp', 1.8272],
  ['teacher-lucky-wheel', '幸运大转盘', 'https://ghpg5b9059.doubao.link/app/app_17j989pddeq', 'link', 'lucky-wheel.webp', 1.8352],
  ['teacher-date-invitation', '约会邀请', 'https://ghpg5b9059.doubaoapps.com/app/app_17dufz7t7xm', 'link', 'date-invitation.webp', 1.8398],
  ['teacher-muscle-atlas', '认识肌肉', 'https://panggungunvibe.github.io/human-muscle-atlas/', 'link', 'muscle-atlas.webp', 1.8352]
]

export const teacherWorks = examples.map(([id, title, url, kind, coverFile, coverRatio], colorIndex) => ({
  id, title, url, kind, colorIndex, coverRatio, author: '阿囤囤', teacher: true,
  cover: coverFile ? '/assets/teacher-covers/' + coverFile : ''
}))
