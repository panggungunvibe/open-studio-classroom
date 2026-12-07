import { workCover } from './covers.js'

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
})
const kindNames = { link: '链接', video: '视频', audio: '音频', image: '图片', file: '文件' }

function dayKey(date) {
  if (!date || !Number.isFinite(new Date(date).getTime())) return ''
  const parts = dayFormatter.formatToParts(new Date(date))
  return ['year','month','day'].map(unit => parts.find(part => part.type === unit).value).join('-')
}

function dayLabel(key, today) {
  if (!key) return '日期未知'
  const [y, m, d] = key.split('-').map(Number)
  return (key === today ? '今天 · ' : '') + y + '年' + m + '月' + d + '日'
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function mountIndex({dialog, list, onOpen}) {
  let students = [], teachers = [], role = 'students', selectedDay = 'all'
  const bar = el('div', 'wi-tabs')
  bar.setAttribute('role', 'tablist')
  bar.setAttribute('aria-label', '作品类别')
  const tabs = {}
  for (const [key, title] of Object.entries({students:'学生作品', teachers:'老师范例'})) {
    const tab = el('button', 'wi-tab')
    tab.type = 'button'
    tab.id = dialog.id + '-tab-' + key
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', list.id)
    tab.append(title, el('span', 'wi-count'))
    tab.addEventListener('click', () => select(key))
    tab.addEventListener('keydown', event => {
      const next = {ArrowRight: key === 'students' ? 'teachers' : 'students',
        ArrowLeft: key === 'students' ? 'teachers' : 'students', Home:'students', End:'teachers'}[event.key]
      if (!next) return
      event.preventDefault()
      select(next)
      tabs[next].focus()
    })
    tabs[key] = tab
    bar.append(tab)
  }
  list.before(bar)
  list.setAttribute('role', 'tabpanel')
  list.tabIndex = 0
  const filter = el('label', 'wi-filter', '投稿日期')
  const dates = el('select', 'wi-dates')
  dates.addEventListener('change', () => {
    selectedDay = dates.value
    drawRows()
  })
  filter.append(dates)
  const results = el('div', 'wi-results')
  const feedback = el('p', 'wi-feedback')
  feedback.setAttribute('role', 'status')
  list.replaceChildren(filter, feedback, results)

  const counts = new Map()
  const counters = new Map()
  let poll, reading = false

  function displayCount(id) {
    const counter = counters.get(id)
    if (!counter) return
    const value = counts.get(id)
    const label = value === undefined ? '—' : String(value)
    if (counter.number.textContent !== label) counter.number.textContent = label
    counter.button.setAttribute('aria-label', '为《' + counter.title + '》求教程' +
      (value === undefined ? '' : '，当前 ' + value + ' 次'))
  }

  function receiveCount(id, count) {
    if (!Number.isSafeInteger(count) || count < 0) return
    // Polls and individual clicks can finish in a different order.
    counts.set(id, Math.max(count, counts.get(id) || 0))
    displayCount(id)
  }

  async function refreshCounts() {
    if (reading || !dialog.open || document.hidden) return
    reading = true
    try {
      const response = await fetch('/api/tutorial-requests', {cache:'no-store'})
      if (!response.ok) throw new Error()
      const result = await response.json()
      for (const work of teachers) receiveCount(work.id, result.counts[work.id] ?? 0)
      if (feedback.dataset.reason === 'read') feedback.textContent = ''
    } catch {
      if (dialog.open && !feedback.textContent) {
        feedback.dataset.reason = 'read'
        feedback.textContent = '暂时无法读取求教程次数，正在等待刷新。'
      }
    } finally {
      reading = false
    }
  }

  function watchDialog() {
    clearInterval(poll)
    if (!dialog.open) return
    refreshCounts()
    poll = setInterval(() => {
      if (role === 'teachers') refreshCounts()
    }, 6000)
  }
  new MutationObserver(watchDialog).observe(dialog, {attributes:true, attributeFilter:['open']})
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && role === 'teachers') refreshCounts()
  })
  watchDialog()

  function tutorialButton(work) {
    const button = el('button', 'wi-request')
    button.type = 'button'
    button.dataset.workId = work.id
    const heart = el('span', 'wi-heart', '♡')
    heart.setAttribute('aria-hidden','true')
    const number = el('span', 'wi-request-count')
    button.append(heart, '求教程', number)
    counters.set(work.id, {button, number, title:work.title})
    displayCount(work.id)
    button.addEventListener('click', async () => {
      try {
        const response = await fetch('/api/tutorial-requests/' + encodeURIComponent(work.id), {method:'POST'})
        if (!response.ok) throw new Error()
        const {count} = await response.json()
        receiveCount(work.id, count)
        if (feedback.dataset.reason === 'vote') feedback.textContent = ''
      } catch {
        feedback.dataset.reason = 'vote'
        feedback.textContent = '未收到这次求教程的确认，次数将在刷新后更新。'
        refreshCounts()
      }
    })
    return button
  }

  function row(work) {
    const a = el('a', 'wi-row')
    a.dataset.workId = work.id
    a.href = work.url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    const kind = work.kind || 'link'
    const canPlay = kind === 'video' || kind === 'audio'
    if (canPlay && typeof onOpen === 'function') {
      a.setAttribute('aria-haspopup', 'dialog')
      a.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        onOpen(work)
      })
    }
    const cover = el('img', 'wi-cover')
    cover.alt = ''
    cover.loading = 'lazy'
    cover.src = work.cover || workCover(work)
    if(work.teacher)cover.classList.add('wi-teacher-cover')
    const copy = el('span', 'wi-copy')
    copy.append(el('b', '', work.title))
    if (!work.teacher) copy.append(el('span', 'wi-author', work.author || '未署名'))
    const symbol = el('span', 'wi-action', canPlay ? '▷' : kind === 'file' ? '↓' : '↗')
    symbol.setAttribute('aria-hidden', 'true')
    a.append(cover, copy, el('span', 'wi-type', kindNames[kind] || '文件'), symbol)
    return a
  }

  function drawRows() {
    const fragment = document.createDocumentFragment()
    counters.clear()
    if (role === 'teachers') {
      for (const work of teachers) {
        const item = el('div', 'wi-teacher-item')
        item.append(row(work), tutorialButton(work))
        fragment.append(item)
      }
      if (!teachers.length) fragment.append(el('p', 'wi-empty', '暂无老师范例。'))
    } else {
      const today = dayKey(Date.now())
      const groups = new Map()
      for (const work of students) {
        const key = dayKey(work.createdAt)
        if (selectedDay !== 'all' && key !== selectedDay) continue
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(work)
      }
      for (const [key, works] of groups) {
        const section = el('section', 'wi-group')
        const heading = el('h3', 'wi-date', dayLabel(key, today))
        section.append(heading, ...works.map(row))
        fragment.append(section)
      }
      if (!groups.size) fragment.append(el('p', 'wi-empty', '还没有学生作品。提交后，你的作品会出现在这里。'))
    }
    results.replaceChildren(fragment)
  }

  function select(key) {
    const previousRole = role
    role = key === 'teachers' || key === 'teacher' ? 'teachers' : 'students'
    for (const [id, tab] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected', String(id === role))
      tab.tabIndex = id === role ? 0 : -1
    }
    list.setAttribute('aria-labelledby', tabs[role].id)
    filter.hidden = role !== 'students' || !students.length
    feedback.hidden = role !== 'teachers'
    drawRows()
    if (role === 'teachers' && previousRole !== role) refreshCounts()
  }

  function update(studentWorks, teacherWorks) {
    const active = document.activeElement
    const focusedID = results.contains(active) ? active.dataset.workId : null
    const stamp = work => Date.parse(work.createdAt) || 0
    students = [...studentWorks].sort((a,b) => stamp(b) - stamp(a))
    teachers = [...teacherWorks]
    tabs.students.lastChild.textContent = students.length
    tabs.teachers.lastChild.textContent = teachers.length
    const keys = [...new Set(students.map(work => dayKey(work.createdAt)))]
    const today = dayKey(Date.now())
    dates.replaceChildren(new Option('全部日期', 'all'), ...keys.map(key => new Option(dayLabel(key, today), key)))
    if (!keys.includes(selectedDay)) selectedDay = 'all'
    dates.value = selectedDay
    select(role)
    if (focusedID) {
      const focused = [...results.querySelectorAll('[data-work-id]')].find(node =>
        node.dataset.workId === focusedID && node.tagName === active.tagName)
      const focusTarget = focused || tabs[role]
      focusTarget.focus({preventScroll:true})
    }
  }
  update([], [])
  return { update, select }
}
