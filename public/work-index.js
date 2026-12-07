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
  list.replaceChildren(filter, results)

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
    if (role === 'teachers') {
      for (const work of teachers) fragment.append(row(work))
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
    role = key === 'teachers' || key === 'teacher' ? 'teachers' : 'students'
    for (const [id, tab] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected', String(id === role))
      tab.tabIndex = id === role ? 0 : -1
    }
    list.setAttribute('aria-labelledby', tabs[role].id)
    filter.hidden = role !== 'students' || !students.length
    drawRows()
  }

  function update(studentWorks, teacherWorks) {
    const focusedID = results.contains(document.activeElement) ? document.activeElement.dataset.workId : null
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
      const focused = [...results.querySelectorAll('a')].find(a => a.dataset.workId === focusedID)
      ;(focused || tabs[role]).focus({preventScroll:true})
    }
  }
  update([], [])
  return { update, select }
}
