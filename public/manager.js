import { workCover } from './covers.js'

const kindNames = { link:'网页链接', video:'视频', audio:'音频', image:'图片', file:'文件' }

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function mountManager({dialog, list, onEdit}) {
  let pending
  const status = element('p', 'manager-status')
  status.setAttribute('role', 'status')
  const rows = element('ul', 'manager-works')
  rows.setAttribute('aria-label', '我的作品')
  const retry = element('button', 'manager-retry', '重新加载')
  retry.type = 'button'
  retry.hidden = true
  list.replaceChildren(status, rows, retry)

  function workRow(work) {
    const row = element('li', 'manager-row')
    const cover = element('img', 'manager-cover')
    cover.loading = 'lazy'
    cover.alt = ''
    cover.src = workCover(work)
    const copy = element('div', 'manager-copy')
    const title = element('strong', '', work.title)
    const author = work.author || '未署名'
    const kind = kindNames[work.kind || 'link'] || '文件'
    copy.append(title, element('span', '', author + ' · ' + kind))
    const edit = element('button', 'manager-edit', '编辑')
    edit.type = 'button'
    edit.setAttribute('aria-label', '编辑《' + work.title + '》')
    edit.addEventListener('click', () => {
      dialog.close()
      onEdit(work)
    })
    row.append(cover, copy, edit)
    return row
  }

  async function open() {
    pending?.abort()
    const request = new AbortController()
    pending = request
    if (!dialog.open) dialog.showModal()
    rows.replaceChildren()
    retry.hidden = true
    status.textContent = '正在读取你的作品…'
    try {
      const response = await fetch('/api/mine', {
        credentials: 'same-origin', cache: 'no-store', signal: request.signal
      })
      if (!response.ok) throw new Error('读取失败')
      const {works} = await response.json()
      if (request.signal.aborted || !dialog.open) return
      const newestFirst = works.slice().sort((a,b) =>
        (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
      rows.replaceChildren(...newestFirst.map(workRow))
      status.textContent = works.length ? '' : '这个浏览器还没有提交过作品。'
    } catch {
      if (request.signal.aborted || !dialog.open) return
      status.textContent = '作品暂时无法加载，请重试。'
      retry.hidden = false
    } finally {
      if (pending === request) pending = undefined
    }
  }

  retry.addEventListener('click', open)
  dialog.addEventListener('close', () => {
    if (!dialog.open) pending?.abort()
  })
  return { open }
}
