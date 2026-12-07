import { workCover } from './covers.js'

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
})
const inlineImageTypes = new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif'])
const kindNames = { link: '链接', video: '视频', audio: '音频', image: '图片', file: '文件' }
// Scheduled class dates stay on the timeline even before the first submission.
const scheduledClassDates = ['2026-12-07']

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

// Keep existing cards attached when new submissions arrive above them.
function syncChildren(parent, nodes) {
  const keep = new Set(nodes)
  for (const child of [...parent.children]) if (!keep.has(child)) child.remove()
  nodes.forEach((node, i) => {
    if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] || null)
  })
}

export function mountIndex({dialog, list, onOpen, onTabChange}) {
  let students = [], teachers = [], role = 'students', selectedDay = 'all', studentStatus = ''
  let studentDays = []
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
  const toolbar = el('div', 'wi-toolbar')
  list.before(toolbar)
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
  toolbar.append(bar, filter)
  list.replaceChildren(feedback, results)

  const counts = new Map()
  const counters = new Map()
  let poll, reading = false, visible = false
  const cards = new Map(), groups = new Map()
  const teacherGrid = el('div', 'wi-grid wi-teacher-grid')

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
    if (reading || !visible || role !== 'teachers' || document.hidden) return
    reading = true
    try {
      const response = await fetch('/api/tutorial-requests', {cache:'no-store'})
      if (!response.ok) throw new Error()
      const result = await response.json()
      for (const work of teachers) receiveCount(work.id, result.counts[work.id] ?? 0)
      if (feedback.dataset.reason === 'read') feedback.textContent = ''
    } catch {
      if (visible && role === 'teachers' && !feedback.textContent) {
        feedback.dataset.reason = 'read'
        feedback.textContent = '暂时无法读取求教程次数，正在等待刷新。'
      }
    } finally {
      reading = false
    }
  }

  function watchCounts() {
    clearInterval(poll)
    if (!visible || role !== 'teachers' || document.hidden) return
    refreshCounts()
    poll = setInterval(refreshCounts, 6000)
  }
  document.addEventListener('visibilitychange', watchCounts)

  function setVisible(show) {
    visible = Boolean(show)
    watchCounts()
  }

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

  function image(src, className) {
    const img = el('img', className)
    img.alt = ''
    img.loading = 'lazy'
    img.decoding = 'async'
    img.src = src
    return img
  }

  function card(work, teacher) {
    const previous = cards.get(work.id)
    const fields = ['id','cover','url','kind','title','author','filename','mime','updatedAt']
    if (previous?.teacher === teacher && fields.every(k => previous.work[k] === work[k])) return previous.node
    const kind = work.kind || 'link'
    const node = el('article', teacher ? 'wi-card wi-teacher-card' : 'wi-card wi-student-card')
    node.dataset.kind = kind
    const a = el('a', 'wi-card-link wi-row')
    a.dataset.workId = work.id
    a.href = work.url
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    const media = el('span', 'wi-media')
    const cover = work.cover || workCover(work)
    if (!teacher && kind === 'image' && /^\/uploads\/[\w-]+(?:\.[a-z0-9]+)?$/i.test(work.url) &&
        (!work.mime || inlineImageTypes.has(work.mime))) {
      const photo = image(work.url, 'wi-cover wi-photo')
      const stamp = image(cover, 'wi-nick-stamp')
      photo.addEventListener('error', () => {
        photo.className = 'wi-cover wi-nickname'
        photo.src = cover
        stamp.hidden = true
      }, {once:true})
      media.append(photo, stamp)
    } else {
      media.append(image(cover, teacher ? 'wi-cover wi-teacher-cover' : 'wi-cover wi-nickname'))
    }
    const canPlay = kind === 'video' || kind === 'audio'
    if (canPlay && typeof onOpen === 'function') {
      const play = el('span', 'wi-play', '▶')
      play.setAttribute('aria-hidden','true')
      media.append(play)
      a.setAttribute('aria-haspopup','dialog')
      a.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        onOpen(work)
      })
    }
    const caption = el('span','wi-caption')
    const copy = el('span','wi-copy')
    copy.append(el('b','wi-title',work.title))
    if (!teacher) copy.append(el('span','wi-author',work.author || '未署名'))
    caption.append(copy, el('span','wi-type',kindNames[kind] || '文件'))
    a.append(media, caption)
    node.append(a)
    if (teacher) node.append(tutorialButton(work))
    cards.set(work.id,{work,teacher,node})
    return node
  }

  function drawRows() {
    if (role === 'teachers') {
      syncChildren(teacherGrid, teachers.map(work => card(work,true)))
      syncChildren(results, teachers.length ? [teacherGrid] : [el('p','wi-empty','暂无老师范例。')])
      return
    }
    if (!students.length && studentStatus) {
      syncChildren(results,[el('p','wi-empty',studentStatus)])
      return
    }
    const today = dayKey(Date.now())
    const sections = []
    for (const [key, works] of studentDays) {
      if (selectedDay !== 'all' && selectedDay !== key) continue
      let group = groups.get(key)
      if (!group) {
        const section = el('section','wi-group')
        const header = el('header','wi-group-head')
        const heading = el('h2','wi-date')
        const count = el('span','wi-group-count')
        const grid = el('div','wi-grid')
        header.append(heading,count)
        section.append(header,grid)
        group = {section,heading,count,grid}
        groups.set(key,group)
      }
      group.heading.textContent = dayLabel(key,today)
      group.count.textContent = works.length + ' 件作品'
      syncChildren(group.grid, works.map(work => card(work,false)))
      sections.push(group.section)
    }
    if (!sections.length) sections.push(el('p','wi-empty','还没有学生作品。提交后，你的作品会出现在这里。'))
    syncChildren(results,sections)
  }

  function select(key) {
    const next = key === 'teachers' || key === 'teacher' ? 'teachers' : 'students'
    const changed = role !== next
    role = next
    list.dataset.view = role
    for (const [id, tab] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected',String(id === role))
      tab.tabIndex = id === role ? 0 : -1
    }
    list.setAttribute('aria-labelledby',tabs[role].id)
    filter.hidden = role !== 'students' || dates.length <= 2
    feedback.hidden = role !== 'teachers'
    drawRows()
    if (changed) {
      watchCounts()
      onTabChange?.(role)
    }
  }

  function update(studentWorks, teacherWorks) {
    const active = document.activeElement
    const focusedID = results.contains(active) ? active.dataset.workId : null
    const stamp = work => Date.parse(work.createdAt) || 0
    students = [...studentWorks].sort((a,b) => stamp(b) - stamp(a))
    teachers = [...teacherWorks]
    tabs.students.lastChild.textContent = students.length
    tabs.teachers.lastChild.textContent = teachers.length
    const ids = new Set([...students,...teachers].map(work => work.id))
    for (const id of cards.keys()) if (!ids.has(id)) { cards.delete(id); counters.delete(id) }
    const byDay = new Map(scheduledClassDates.map(key => [key, []]))
    for (const work of students) {
      const key = dayKey(work.createdAt)
      if (!byDay.has(key)) byDay.set(key, [])
      byDay.get(key).push(work)
    }
    studentDays = [...byDay].sort(([a], [b]) => b.localeCompare(a))
    const keys = studentDays.map(([key]) => key)
    for (const key of groups.keys()) if (!keys.includes(key)) groups.delete(key)
    if (!keys.includes(selectedDay)) selectedDay = 'all'
    const today = dayKey(Date.now())
    const options = [new Option('全部日期','all'), ...keys.map(key => new Option(dayLabel(key,today),key))]
    if (dates.length !== options.length || options.some((opt,i) => dates.options[i]?.text !== opt.text)) {
      dates.replaceChildren(...options)
    }
    dates.value = selectedDay
    select(role)
    if (focusedID && active !== document.activeElement) {
      const target = [...results.querySelectorAll('[data-work-id]')].find(node =>
        node.dataset.workId === focusedID && node.tagName === active.tagName)
      const focusTarget = target || tabs[role]
      focusTarget.focus({preventScroll:true})
    }
  }

  function focusWork(id) {
    const student = students.find(work => work.id === id)
    if (!student && !teachers.some(work => work.id === id)) return false
    if (student && selectedDay !== 'all' && selectedDay !== dayKey(student.createdAt)) {
      selectedDay = 'all'
      dates.value = selectedDay
    }
    select(student ? 'students' : 'teachers')
    const link = cards.get(id)?.node.querySelector('a')
    if (!link) return false
    link.focus({preventScroll:true})
    link.scrollIntoView({block:'nearest',inline:'nearest'})
    return true
  }

  function setStudentStatus(message) {
    studentStatus = message || ''
    if (!students.length && role === 'students') drawRows()
  }

  update([], [])
  return {update, select, setVisible, focusWork, setStudentStatus}
}
