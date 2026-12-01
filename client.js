/**
 * dsh-memory-bank — Client half.
 *
 * The sidebar "Memory" panel for the same durable bank the `remember` tool
 * uses. Reads and writes go through the Host route /dsh-memory/api over the
 * existing authenticated connection; the Host owns validation, ids, and
 * storage, so the human and the agent always see one bank.
 */
window.__ModuleLoader__.load({
  id: 'dsh-memory-bank',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/dsh-memory/api'
    const POLL_MS = 4000
    const LIMITS = { title: 200, content: 20000, tag: 40, tags: 20 }

    /* ── text ───────────────────────────────────────────────────────────── */

    const MESSAGES = {
      en: {
        'meta.title': 'Memory',
        'meta.description': 'The durable memory bank shared with the agent.',
        'page.title': 'Memory bank',
        'page.intro':
          'Entries here are permanent notes the agent reads and writes through its remember tool. You can add, edit, and delete them too — both sides see the same bank.',
        'action.refresh': 'Refresh',
        'action.create': 'New memory',
        'action.save': 'Save',
        'action.saving': 'Saving…',
        'action.cancel': 'Cancel',
        'action.edit': 'Edit',
        'action.delete': 'Delete',
        'action.confirmDelete': 'Delete this memory?',
        'action.confirmYes': 'Yes, delete',
        'action.retry': 'Try again',
        'action.pin': 'Pin always-on',
        'action.unpin': 'Unpin',
        'badge.pinned': 'Always-on',
        'resident.usage': 'Always-on: {used} / {limit} chars',
        'resident.full': 'Always-on memory is full: {used} / {limit} chars used, this entry needs {incoming}. Unpin one first.',
        'summary.heading': 'Conversation summaries',
        'summary.hint': 'Written automatically after 30 seconds of quiet, then injected into this conversation.',
        'summary.empty': 'No summaries yet. They appear after a conversation goes quiet.',
        'summary.badge': 'Auto',
        'badge.digest': 'Overview',
        'badge.locked': 'Edited',
        'badge.lockedHint': 'You edited this; automatic consolidation will not overwrite it.',
        'row.expand': 'Expand this memory',
        'row.collapse': 'Collapse this memory',
        'tab.list': 'Memories',
        'tab.map': 'Star map',
        'tab.settings': 'Settings',
        'map.hint': 'Drag to pan, click a star to see its tags and the links to related memories.',
        'map.empty': 'No memories to map yet.',
        'map.reset': 'Reset',
        'map.selected': 'Selected memory',
        'map.tags': 'Tags',
        'map.content': 'Content',
        'settings.title': 'Consolidation settings',
        'settings.model': 'Model for automatic consolidation',
        'settings.provider': 'Provider',
        'settings.modelName': 'Model',
        'settings.reasoning': 'Reasoning effort (optional)',
        'settings.prompt': 'Extra instructions',
        'settings.promptHint': 'Appended to the consolidation prompt, e.g. “remember more emotional context”.',
        'settings.save': 'Save settings',
        'settings.saved': 'Settings saved.',
        'settings.modelHint': 'Empty means: use the model of the conversation being consolidated.',
        'settings.providerPlaceholder': 'deepseek-official',
        'settings.modelPlaceholder': 'deepseek-flash',
        'summary.expand': 'Expand this summary',
        'summary.collapse': 'Collapse this summary',
        'search.placeholder': 'Search titles, content, and tags',
        'search.clear': 'Clear',
        'filter.all': 'All tags',
        'filter.tagHint': 'Filter by this tag',
        'form.newTitle': 'New memory',
        'form.editTitle': 'Edit memory',
        'form.title': 'Title',
        'form.titlePlaceholder': 'A short, recognizable name',
        'form.content': 'Content',
        'form.contentPlaceholder': 'The fact, preference, or decision worth keeping.',
        'form.tags': 'Tags',
        'form.tagsHint': 'Comma-separated, up to 20.',
        'form.tagsPlaceholder': 'preference, project',
        'form.pinned': 'Always-on (identity / boundaries)',
        'form.pinnedHint': 'Injected into every request. Budget: {limit} characters.',
        'form.titleRequired': 'A title is required.',
        'form.contentRequired': 'Content is required.',
        'list.count': '{count} of {total}',
        'list.emptyTitle': 'No memories yet',
        'list.emptyBody':
          'Add one here, or ask the agent to remember something — it will show up in this list.',
        'list.noMatch': 'No memory matches your filter.',
        'source.ai': 'Agent',
        'source.human': 'You',
        'state.loading': 'Loading memories…',
        'state.error': 'Could not reach the memory bank: {message}',
        'state.saved': 'Saved.',
        'state.deleted': 'Deleted.',
        'time.now': 'just now',
        'time.minutes': '{n} min ago',
        'time.hours': '{n} h ago',
        'time.days': '{n} d ago',
      },
      zh: {
        'meta.title': '记忆库',
        'meta.description': '与 AI 共享的长期记忆库。',
        'page.title': '记忆库',
        'page.intro':
          '这里的条目是 AI 通过 remember 工具读写的长期记忆。你也可以新增、修改和删除——两边看到的是同一个记忆库。',
        'action.refresh': '刷新',
        'action.create': '新建记忆',
        'action.save': '保存',
        'action.saving': '保存中…',
        'action.cancel': '取消',
        'action.edit': '编辑',
        'action.delete': '删除',
        'action.confirmDelete': '确定删除这条记忆？',
        'action.confirmYes': '确认删除',
        'action.retry': '重试',
        'action.pin': '设为常驻',
        'action.unpin': '取消常驻',
        'badge.pinned': '常驻',
        'resident.usage': '常驻：{used} / {limit} 字符',
        'resident.full': '常驻记忆已满：已用 {used} / {limit} 字符，本条需要 {incoming}。先取消一条常驻。',
        'search.placeholder': '搜索标题、内容或标签',
        'search.clear': '清除筛选',
        'filter.all': '全部标签',
        'filter.tagHint': '按这个标签筛选',
        'form.newTitle': '新建记忆',
        'form.editTitle': '编辑记忆',
        'form.title': '标题',
        'form.titlePlaceholder': '简短易认的名称',
        'form.content': '内容',
        'form.contentPlaceholder': '值得长期记住的事实、偏好或决定。',
        'form.tags': '标签',
        'form.tagsHint': '用逗号分隔，最多 20 个。',
        'form.tagsPlaceholder': '偏好, 项目',
        'form.pinned': '常驻（身份 / 边界）',
        'form.pinnedHint': '每轮请求都会注入，预算 {limit} 字符。',
        'summary.heading': '对话总结',
        'summary.hint': '安静 30 秒后自动生成，并注入到当前对话。',
        'summary.empty': '还没有总结。对话安静下来后会自动生成。',
        'summary.badge': '自动',
        'badge.digest': '总览',
        'badge.locked': '已编辑',
        'badge.lockedHint': '你编辑过这条，自动整合不会覆盖它。',
        'row.expand': '展开这条记忆',
        'row.collapse': '收起这条记忆',
        'tab.list': '记忆',
        'tab.map': '星图',
        'tab.settings': '设置',
        'map.hint': '拖动平移；点一颗星看它的标签，以及和它标签相连的记忆。',
        'map.empty': '还没有可展示的记忆。',
        'map.reset': '复位',
        'map.selected': '选中的记忆',
        'map.tags': '标签',
        'map.content': '内容',
        'settings.title': '自动整合设置',
        'settings.model': '自动整合使用的模型',
        'settings.provider': '服务商',
        'settings.modelName': '模型',
        'settings.reasoning': '推理强度（可选）',
        'settings.prompt': '附加提示词',
        'settings.promptHint': '追加到整合提示词里，例如「多记情感类内容」。',
        'settings.save': '保存设置',
        'settings.saved': '设置已保存。',
        'settings.modelHint': '留空表示：使用被整合对话自己的模型。',
        'settings.providerPlaceholder': 'deepseek-official',
        'settings.modelPlaceholder': 'deepseek-flash',
        'summary.expand': '展开这条总结',
        'summary.collapse': '收起这条总结',
        'form.titleRequired': '标题不能为空。',
        'form.contentRequired': '内容不能为空。',
        'list.count': '{count} / {total}',
        'list.emptyTitle': '还没有记忆',
        'list.emptyBody': '在这里新增一条，或者让 AI 记住某件事——它会出现在这个列表里。',
        'list.noMatch': '没有符合筛选条件的记忆。',
        'source.ai': 'AI',
        'source.human': '我',
        'state.loading': '正在加载记忆…',
        'state.error': '无法连接记忆库：{message}',
        'state.saved': '已保存。',
        'state.deleted': '已删除。',
        'time.now': '刚刚',
        'time.minutes': '{n} 分钟前',
        'time.hours': '{n} 小时前',
        'time.days': '{n} 天前',
      },
    }

    function readLanguage(locale) {
      try {
        const snapshot = locale?.getSnapshot?.() ?? locale?.getLocale?.()
        const active = typeof snapshot?.active === 'string' ? snapshot.active : ''
        return /^zh(?:$|[-_])/i.test(active) ? 'zh' : 'en'
      } catch {
        return 'en'
      }
    }

    function makeT(language) {
      const dict = MESSAGES[language] ?? MESSAGES.en
      return (key, values) => {
        const template = dict[key] ?? MESSAGES.en[key] ?? key
        if (values === undefined) return template
        return template.replace(/\{(\w+)\}/g, (match, name) =>
          Object.hasOwn(values, name) ? String(values[name]) : match,
        )
      }
    }

    /* ── styles (theme tokens only; literal colors stay in the artwork) ──── */

    const S = {
      // The main-panel seat is the whole central column: fill it, own the scroll.
      page: {
        height: '100%', boxSizing: 'border-box', overflowY: 'auto',
        background: 'var(--dsw-alias-bg-base)',
      },
      inner: {
        display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13,
        color: 'var(--dsw-alias-label-primary)',
        width: '100%', padding: '24px 32px 40px', boxSizing: 'border-box',
      },
      tabs: { display: 'flex', gap: 4, borderBottom: '1px solid var(--dsw-alias-border-l1)', paddingBottom: 6 },
      tab: {
        font: 'inherit', fontSize: 12.5, lineHeight: 1.4, padding: '4px 10px', borderRadius: 7,
        border: '1px solid transparent', background: 'transparent', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer',
      },
      tabActive: {
        borderColor: 'var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
      },
      mapWrap: { display: 'flex', flexDirection: 'column', gap: 8 },
      mapBar: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
      mapCanvas: {
        position: 'relative', borderRadius: 12, border: '1px solid var(--dsw-alias-border-l1)',
        overflow: 'hidden', touchAction: 'none',
        background: [
          'radial-gradient(ellipse at 50% 48%, color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent), transparent 62%)',
          'radial-gradient(ellipse at 28% 70%, color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent), transparent 55%)',
          'var(--dsw-alias-bg-base)',
        ].join(', '),
      },
      starPopover: {
        position: 'absolute', zIndex: 2, maxWidth: 280, padding: '8px 10px', borderRadius: 9,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-overlay)',
        color: 'var(--dsw-alias-label-primary)', boxShadow: '0 6px 18px rgba(0,0,0,0.18)',
        transform: 'translate(-50%, -110%)', pointerEvents: 'none',
      },
      starTitle: { fontSize: 12, fontWeight: 600, lineHeight: 1.4, marginBottom: 4, wordBreak: 'break-word' },
      starTags: { display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 4 },
      starText: { fontSize: 11, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'pre-wrap' },
      settingsPane: {
        display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 16px', borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)',
      },
      head: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
      headText: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 240, flex: '1 1 260px' },
      title: { margin: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.3 },
      intro: { margin: 0, fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' },
      actions: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
      button: {
        font: 'inherit', fontSize: 12, lineHeight: 1.4, padding: '5px 11px', borderRadius: 7,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)', cursor: 'pointer',
      },
      buttonPrimary: {
        borderColor: 'var(--dsw-alias-brand-primary)',
        background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-bg-base)',
      },
      buttonDanger: { borderColor: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)' },
      buttonDisabled: { opacity: 0.5, cursor: 'default' },
      toolbar: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      input: {
        font: 'inherit', fontSize: 12, width: '100%', boxSizing: 'border-box', padding: '6px 9px', borderRadius: 7,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)', outline: 'none',
      },
      search: { flex: '1 1 180px', width: 'auto' },
      textarea: { minHeight: 96, resize: 'vertical', lineHeight: 1.55 },
      count: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      notice: { fontSize: 12, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
      error: {
        fontSize: 12, lineHeight: 1.5, padding: '8px 10px', borderRadius: 8,
        border: '1px solid var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)',
      },
      editor: {
        display: 'flex', flexDirection: 'column', gap: 9, padding: '12px 13px', borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)',
      },
      editorHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
      editorTitle: { fontSize: 13, fontWeight: 600 },
      field: { display: 'flex', flexDirection: 'column', gap: 4 },
      checkRow: { display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' },
      label: { fontSize: 11, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      hint: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      formError: { fontSize: 11.5, color: 'var(--dsw-alias-state-error-primary)' },
      list: { display: 'flex', flexDirection: 'column', gap: 8 },
      item: {
        display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)',
      },
      itemHead: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
      itemTitleText: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 },
      itemTitle: { fontSize: 13, fontWeight: 600, lineHeight: 1.4, wordBreak: 'break-word' },
      itemMeta: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      itemContent: { margin: 0, fontSize: 12, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--dsw-alias-label-primary)' },
      badge: {
        fontSize: 10.5, lineHeight: 1.5, padding: '0 6px', borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)',
      },
      badgePinned: {
        fontSize: 10.5, lineHeight: 1.5, padding: '0 6px', borderRadius: 999,
        border: '1px solid var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)',
      },
      resident: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      residentWarn: { color: 'var(--dsw-alias-state-warn-primary)' },
      summarySection: {
        display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px', borderRadius: 10,
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)',
      },
      summaryHeadRow: {
        display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8,
        flexWrap: 'wrap', padding: '0 4px 2px',
      },
      summaryHeading: { fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-secondary)' },
      summaryHead: {
        display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '5px 4px',
        border: 'none', borderRadius: 6, background: 'transparent', font: 'inherit',
        color: 'var(--dsw-alias-label-primary)', textAlign: 'left', cursor: 'pointer',
      },
      triangle: {
        display: 'inline-block', fontSize: 9, lineHeight: 1, color: 'var(--dsw-alias-label-secondary)',
        transition: 'transform 120ms ease',
      },
      summaryTitle: { flex: '1 1 auto', fontSize: 12.5, fontWeight: 500, lineHeight: 1.5, wordBreak: 'break-word' },
      summaryItem: { display: 'flex', flexDirection: 'column' },
      summaryBody: {
        margin: '0 0 4px', paddingLeft: 18, paddingRight: 4, fontSize: 12, lineHeight: 1.65,
        whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--dsw-alias-label-secondary)',
      },
      titleRow: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
      titleToggle: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16,
        padding: 0, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer',
      },
      tag: {
        font: 'inherit', fontSize: 10.5, lineHeight: 1.6, padding: '0 6px', borderRadius: 999, cursor: 'pointer',
        border: 'none', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-secondary)',
      },
      pill: {
        font: 'inherit', fontSize: 11.5, lineHeight: 1.4, padding: '3px 9px', borderRadius: 999, cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      pillActive: {
        borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      empty: {
        display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6, padding: '18px 16px',
        borderRadius: 10, border: '1px dashed var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)',
      },
      emptyTitle: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      emptyBody: { fontSize: 12, lineHeight: 1.6 },
      confirm: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap',
        padding: '6px 8px', borderRadius: 8, background: 'var(--dsw-alias-bg-layer-2)',
      },
    }

    /* ── helpers ─────────────────────────────────────────────────────────── */

    function parseTags(text) {
      return String(text ?? '')
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag, index, all) => tag.length > 0 && all.indexOf(tag) === index)
    }

    function formatRelative(iso, now, t) {
      const then = Date.parse(iso)
      if (!Number.isFinite(then)) return ''
      const delta = Math.max(0, now - then)
      const minutes = Math.floor(delta / 60000)
      if (minutes < 1) return t('time.now')
      if (minutes < 60) return t('time.minutes', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('time.hours', { n: hours })
      const days = Math.floor(hours / 24)
      if (days < 30) return t('time.days', { n: days })
      return new Date(then).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    }

    function errorText(error) {
      return String(error && error.message ? error.message : error)
    }

    /* ── controls (module-level components: a parent re-render must not
       remount them, or the editor would lose focus) ─────────────────────── */

    function Button(props) {
      const style = Object.assign(
        {},
        S.button,
        props.primary ? S.buttonPrimary : null,
        props.danger ? S.buttonDanger : null,
        props.disabled ? S.buttonDisabled : null,
      )
      return h(
        'button',
        { type: 'button', style, onClick: props.onClick, disabled: Boolean(props.disabled) },
        props.label,
      )
    }

    function Field(props) {
      return h(
        'label',
        { style: S.field },
        h('span', { style: S.label }, props.label),
        props.children,
        props.hint ? h('span', { style: S.hint }, props.hint) : null,
      )
    }

    function Item(props) {
      const { item, now, busy, confirming, t, expanded } = props
      const editable = true
      return h(
        'article',
        { style: S.item },
        h(
          'div',
          { style: S.itemHead },
          h(
            'div',
            { style: S.itemTitleText },
            h(
              'div',
              { style: S.titleRow },
              h(
                'button',
                {
                  type: 'button',
                  style: S.titleToggle,
                  'aria-expanded': expanded,
                  title: expanded ? t('row.collapse') : t('row.expand'),
                  onClick: () => props.onToggle(item.id),
                },
                h('span', { style: expanded ? Object.assign({}, S.triangle, { transform: 'rotate(90deg)' }) : S.triangle }, '▶'),
              ),
              h('span', { style: S.itemTitle }, item.title),
            ),
            h(
              'div',
              { style: S.itemMeta },
              h('span', { style: S.badge }, item.source === 'human' ? t('source.human') : t('source.ai')),
              item.pinned ? h('span', { style: S.badgePinned, title: t('form.pinnedHint', { limit: props.limit }) }, t('badge.pinned')) : null,
              item.kind === 'summary' ? h('span', { style: S.badge }, t('summary.badge')) : null,
              item.kind === 'digest' ? h('span', { style: S.badge }, t('badge.digest')) : null,
              item.locked ? h('span', { style: S.badge, title: t('badge.lockedHint') }, t('badge.locked')) : null,
              h('span', null, formatRelative(item.updatedAt, now, t)),
              (item.tags ?? []).map((tag) =>
                h(
                  'button',
                  {
                    key: tag,
                    type: 'button',
                    style: S.tag,
                    title: t('filter.tagHint'),
                    onClick: () => props.onTag(tag),
                  },
                  `#${tag}`,
                ),
              ),
            ),
          ),
          h(
            'div',
            { style: S.actions },
            h(Button, {
              label: item.pinned ? t('action.unpin') : t('action.pin'),
              onClick: () => props.onPin(item),
              disabled: busy,
            }),
            h(Button, { label: t('action.edit'), onClick: () => props.onEdit(item), disabled: busy }),
            h(Button, {
              label: t('action.delete'),
              onClick: () => props.onDelete(item),
              danger: true,
              disabled: busy,
            }),
          ),
        ),
        expanded ? h('p', { style: S.itemContent }, item.content) : null,
        confirming
          ? h(
              'div',
              { style: S.confirm, role: 'alertdialog' },
              h('span', { style: S.notice }, t('action.confirmDelete')),
              h(
                'div',
                { style: S.actions },
                h(Button, {
                  label: t('action.confirmYes'),
                  onClick: () => props.onDelete(item),
                  danger: true,
                  disabled: busy,
                }),
                h(Button, { label: t('action.cancel'), onClick: props.onCancelDelete, disabled: busy }),
              ),
            )
          : null,
      )
    }

    /* ── star map: a draggable galaxy; links appear only for the picked star ── */

    function hashSeed(text) {
      let hash = 2166136261
      for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      return Math.abs(hash)
    }

    function MemoryMap(props) {
      const { items, t, selected, onSelect } = props
      const [view, setView] = React.useState({ x: 0, y: 0, k: 1 })
      const drag = React.useRef(null)
      const moved = React.useRef(false)

      const layout = React.useMemo(() => {
        const arms = 3
        const nodes = items.map((item) => {
          const seed = hashSeed(item.id)
          // Position from the id, not the list index: adding a memory grows the
          // galaxy by one star instead of reshuffling every existing one.
          const arm = seed % arms
          const angle = arm * ((Math.PI * 2) / arms) + (((seed >>> 4) % 1000) / 1000) * 2.1
          const radius = 30 + (((seed >>> 14) % 1000) / 1000) ** 0.7 * 250
          return {
            item,
            cx: 400 + Math.cos(angle) * radius,
            cy: 280 + Math.sin(angle) * radius * 0.6,
            seed,
          }
        })
        const dust = Array.from({ length: 64 }, (_, index) => {
          const seed = hashSeed(`dust-${index}`)
          return {
            x: 30 + (seed % 740),
            y: 20 + ((seed >> 3) % 520),
            r: 0.6 + ((seed >> 7) % 10) / 12,
            opacity: 0.06 + ((seed >> 11) % 14) / 100,
          }
        })
        return { nodes, dust }
      }, [items])

      if (items.length === 0) return h('div', { style: S.empty }, h('span', { style: S.emptyBody }, t('map.empty')))

      const selectedNode = layout.nodes.find((node) => node.item.id === selected) ?? null
      const selectedTags = new Set(selectedNode?.item.tags ?? [])
      const linked = selectedNode === null
        ? []
        : layout.nodes.filter(
            (node) => node !== selectedNode && (node.item.tags ?? []).some((tag) => selectedTags.has(tag)),
          )

      const zoomBy = (factor) => setView((current) => ({ ...current, k: Math.min(2.4, Math.max(0.5, current.k * factor)) }))
      const resetView = () => setView({ x: 0, y: 0, k: 1 })

      return h(
        'div',
        { style: S.mapWrap },
        h(
          'div',
          { style: S.mapBar },
          h('span', { style: S.hint }, t('map.hint')),
          h(
            'div',
            { style: S.actions },
            h(Button, { label: '−', onClick: () => zoomBy(0.8) }),
            h(Button, { label: '+', onClick: () => zoomBy(1.25) }),
            h(Button, { label: t('map.reset'), onClick: resetView }),
          ),
        ),
        h(
          'div',
          {
            style: Object.assign({}, S.mapCanvas, drag.current !== null ? { cursor: 'grabbing' } : { cursor: 'grab' }),
            onPointerDown: (event) => {
              if (event.button !== 0) return
              if (event.target?.dataset?.mapBg !== '1' && event.target?.tagName !== 'svg') return
              drag.current = { x: event.clientX, y: event.clientY, ox: view.x, oy: view.y }
              moved.current = false
            },
            onPointerMove: (event) => {
              if (drag.current === null) return
              const dx = event.clientX - drag.current.x
              const dy = event.clientY - drag.current.y
              if (Math.abs(dx) + Math.abs(dy) > 3) moved.current = true
              setView((current) => ({ ...current, x: drag.current.ox + dx, y: drag.current.oy + dy }))
            },
            onPointerUp: () => {
              drag.current = null
            },
            onPointerLeave: () => {
              drag.current = null
            },
          },
          h(
            'svg',
            { viewBox: '0 0 800 560', style: { width: '100%', height: 'auto', display: 'block' }, role: 'img' },
            h('rect', { width: 800, height: 560, fill: 'transparent', 'data-map-bg': '1' }),
            h(
              'g',
              { transform: `translate(${view.x} ${view.y}) scale(${view.k})` },
              layout.dust.map((star, index) =>
                h('circle', {
                  key: `dust-${index}`,
                  cx: star.x,
                  cy: star.y,
                  r: star.r,
                  fill: 'var(--dsw-alias-label-secondary)',
                  opacity: star.opacity,
                }),
              ),
              selectedNode !== null
                ? linked.map((node) =>
                    h('line', {
                      key: `link-${node.item.id}`,
                      x1: selectedNode.cx,
                      y1: selectedNode.cy,
                      x2: node.cx,
                      y2: node.cy,
                      stroke: 'var(--dsw-alias-brand-primary)',
                      strokeWidth: 1.2,
                      strokeOpacity: 0.55,
                    }),
                  )
                : null,
              layout.nodes.map((node) => {
                const isSelected = node.item.id === selected
                const isLinked = linked.includes(node)
                const color = node.item.pinned
                  ? 'var(--dsw-alias-brand-primary)'
                  : isLinked || isSelected
                    ? 'var(--dsw-alias-label-primary)'
                    : 'var(--dsw-alias-label-secondary)'
                return h(
                  'g',
                  {
                    key: node.item.id,
                    style: { cursor: 'pointer' },
                    onPointerDown: (event) => {
                      // Keep node presses from starting a pan gesture.
                      event.stopPropagation()
                      moved.current = false
                    },
                    onClick: () => {
                      if (moved.current) return
                      onSelect(isSelected ? null : node.item.id)
                    },
                  },
                  h('circle', {
                    cx: node.cx,
                    cy: node.cy,
                    r: isSelected ? 9 : node.item.pinned ? 6 : 4.5,
                    fill: color,
                    opacity: 0.12,
                  }),
                  h('circle', {
                    cx: node.cx,
                    cy: node.cy,
                    r: isSelected ? 2.8 : node.item.pinned ? 2.1 : 1.6,
                    fill: color,
                    opacity: isSelected ? 1 : 0.95,
                    stroke: isSelected ? 'var(--dsw-alias-bg-base)' : 'none',
                    strokeWidth: isSelected ? 0.8 : 0,
                  }),
                  h('circle', {
                    cx: node.cx,
                    cy: node.cy,
                    r: 10,
                    fill: 'transparent',
                  }),
                  h('title', null, node.item.title),
                )
              }),
            ),
          ),
          selectedNode !== null
            ? h(
                'div',
                {
                  style: Object.assign({}, S.starPopover, {
                    left: `${((selectedNode.cx * view.k + view.x) / 800) * 100}%`,
                    top: `${((selectedNode.cy * view.k + view.y) / 560) * 100}%`,
                  }),
                },
                h('div', { style: S.starTitle }, selectedNode.item.title),
                (selectedNode.item.tags ?? []).length > 0
                  ? h(
                      'div',
                      { style: S.starTags },
                      selectedNode.item.tags.map((tag) => h('span', { key: tag, style: S.tag }, `#${tag}`)),
                    )
                  : null,
                h('div', { style: S.starText }, (selectedNode.item.content ?? '').slice(0, 160)),
              )
            : null,
        ),
      )
    }

    /* ── page ────────────────────────────────────────────────────────────── */

    function MemoryPage(props) {
      const ctx = props.ctx
      const [language, setLanguage] = React.useState(() => readLanguage(ctx.locale))
      const t = React.useMemo(() => makeT(language), [language])

      React.useEffect(() => {
        let unsubscribe = () => {}
        try {
          const stop = ctx.locale?.subscribe?.(() => setLanguage(readLanguage(ctx.locale)))
          if (typeof stop === 'function') unsubscribe = stop
        } catch {
          /* a disposed locale service needs no unsubscribe */
        }
        setLanguage(readLanguage(ctx.locale))
        return () => {
          try {
            unsubscribe()
          } catch {
            /* ignore disposal of a gone service */
          }
        }
      }, [ctx])

      const [items, setItems] = React.useState([])
      const [loaded, setLoaded] = React.useState(false)
      const [loadError, setLoadError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const [query, setQuery] = React.useState('')
      const [activeTag, setActiveTag] = React.useState('')
      const [draft, setDraft] = React.useState(null)
      const [draftError, setDraftError] = React.useState(null)
      const [confirmId, setConfirmId] = React.useState(null)
      const [now, setNow] = React.useState(() => Date.now())
      const [resident, setResident] = React.useState({ limit: 2000, used: 0 })
      const [actionError, setActionError] = React.useState(null)
      const [view, setView] = React.useState('list')
      const [settingsDraft, setSettingsDraft] = React.useState({ provider: '', model: '', reasoningEffort: '', prompt: '' })
      const [providers, setProviders] = React.useState([])
      const [settingsSaved, setSettingsSaved] = React.useState(false)
      const [selectedStar, setSelectedStar] = React.useState(null)
      // Rows start collapsed; this set holds the ones the user expanded.
      const [expandedRows, setExpandedRows] = React.useState(() => new Set())

      const toggleRow = React.useCallback((id) => {
        setExpandedRows((previous) => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      const notes = React.useMemo(() => items.filter((item) => item.kind !== 'summary'), [items])

      // A draft is in progress: background refreshes must not clobber the form.
      const draftRef = React.useRef(null)
      draftRef.current = draft

      React.useEffect(() => {
        let alive = true
        const load = async () => {
          try {
            const response = await fetch(API, { headers: { Accept: 'application/json' } })
            const body = await response.json().catch(() => null)
            if (!alive) return
            if (!response.ok || !body || body.ok !== true) {
              throw new Error(body && body.error ? body.error : `HTTP ${response.status}`)
            }
            setItems(Array.isArray(body.items) ? body.items : [])
            if (body.resident) setResident(body.resident)
            if (body.settings) setSettingsDraft((previous) => ({ ...previous, ...body.settings }))
            if (Array.isArray(body.providers)) setProviders(body.providers)
            setLoaded(true)
            setLoadError(null)
          } catch (error) {
            if (!alive) return
            setLoadError(errorText(error))
          }
        }
        load()
        const timer = setInterval(() => {
          if (draftRef.current === null && typeof document !== 'undefined' && !document.hidden) load()
        }, POLL_MS)
        const tick = setInterval(() => setNow(Date.now()), 30000)
        return () => {
          alive = false
          clearInterval(timer)
          clearInterval(tick)
        }
      }, [])

      const mutate = React.useCallback(async (payload) => {
        setBusy(true)
        setNotice(null)
        setActionError(null)
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(payload),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            const error = new Error(body && body.error ? body.error : `HTTP ${response.status}`)
            if (body && body.code) error.code = body.code
            if (body && body.details) error.details = body.details
            throw error
          }
          if (Array.isArray(body.items)) setItems(body.items)
          if (body.resident) setResident(body.resident)
          setLoaded(true)
          setLoadError(null)
          return body
        } finally {
          setBusy(false)
        }
      }, [])

      /** Localize a host failure; the budget rejection carries its numbers. */
      const describeError = (error) => {
        if (error && error.code === 'budget' && error.details) {
          return t('resident.full', {
            used: error.details.used,
            limit: error.details.limit,
            incoming: error.details.incoming,
          })
        }
        return errorText(error)
      }

      const tags = React.useMemo(() => {
        const seen = new Map()
        for (const item of notes) {
          for (const tag of item.tags ?? []) seen.set(tag, (seen.get(tag) ?? 0) + 1)
        }
        return [...seen.entries()]
          .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
          .map(([tag]) => tag)
      }, [notes])

      const visible = React.useMemo(() => {
        const needle = query.trim().toLowerCase()
        return items.filter((item) => {
          if (activeTag !== '' && !(item.tags ?? []).includes(activeTag)) return false
          if (needle.length === 0) return true
          return [item.title, item.content, (item.tags ?? []).join(' ')]
            .join('\n')
            .toLowerCase()
            .includes(needle)
        })
      }, [items, query, activeTag])

      const startCreate = () => {
        setDraftError(null)
        setConfirmId(null)
        setNotice(null)
        setActionError(null)
        setDraft({ mode: 'create', id: null, kind: 'note', title: '', content: '', tags: '', pinned: false })
      }

      const startEdit = (item) => {
        setDraftError(null)
        setConfirmId(null)
        setNotice(null)
        setActionError(null)
        setDraft({
          mode: 'edit',
          id: item.id,
          kind: item.kind ?? 'note',
          title: item.title,
          content: item.content,
          tags: (item.tags ?? []).join(', '),
          pinned: item.pinned === true,
        })
      }

      const cancelDraft = () => {
        setDraft(null)
        setDraftError(null)
      }

      const save = async () => {
        if (draft === null) return
        const title = draft.title.trim()
        const content = draft.content.trim()
        if (title.length === 0) {
          setDraftError(t('form.titleRequired'))
          return
        }
        if (content.length === 0) {
          setDraftError(t('form.contentRequired'))
          return
        }
        const tagsValue = parseTags(draft.tags)
        try {
          if (draft.mode === 'create') {
            await mutate({ action: 'create', title, content, tags: tagsValue, pinned: draft.pinned === true })
          } else {
            await mutate({
              action: 'update',
              id: draft.id,
              title,
              content,
              tags: tagsValue,
              pinned: draft.pinned === true,
            })
          }
          setDraft(null)
          setDraftError(null)
          setNotice(t('state.saved'))
        } catch (error) {
          setDraftError(describeError(error))
        }
      }

      /** Pinning is the human's call, so it is a one-click update from here. */
      const togglePin = async (item) => {
        try {
          await mutate({ action: 'update', id: item.id, pinned: item.pinned !== true })
          setNotice(item.pinned ? t('action.unpin') : t('action.pin'))
        } catch (error) {
          setActionError(describeError(error))
        }
      }

      const remove = async (item) => {
        if (confirmId !== item.id) {
          setConfirmId(item.id)
          return
        }
        try {
          await mutate({ action: 'delete', id: item.id })
          setConfirmId(null)
          if (draft !== null && draft.id === item.id) setDraft(null)
          setNotice(t('state.deleted'))
        } catch (error) {
          setLoadError(errorText(error))
        }
      }

      const refresh = async () => {
        setNotice(null)
        setLoadError(null)
        try {
          await mutate({ action: 'list', limit: 200 })
        } catch (error) {
          setLoadError(errorText(error))
        }
      }

      const saveSettingsDraft = async () => {
        setBusy(true)
        setActionError(null)
        setSettingsSaved(false)
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ action: 'saveSettings', settings: settingsDraft }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            throw new Error(body && body.error ? body.error : `HTTP ${response.status}`)
          }
          setSettingsDraft({ ...settingsDraft, ...body.settings })
          if (Array.isArray(body.providers)) setProviders(body.providers)
          setSettingsSaved(true)
        } catch (error) {
          setActionError(errorText(error))
        } finally {
          setBusy(false)
        }
      }

      const filterByTag = (tag) => setActiveTag(activeTag === tag ? '' : tag)

      /* ── list body ── */

      const listBody = (() => {
        if (!loaded && loadError !== null) {
          return h(
            'div',
            { style: S.empty, role: 'alert' },
            h('span', { style: S.emptyTitle }, t('state.error', { message: loadError })),
            h('div', null, h(Button, { label: t('action.retry'), onClick: refresh })),
          )
        }
        if (!loaded) return h('div', { style: S.notice }, t('state.loading'))
        if (items.length === 0) {
          return h(
            'div',
            { style: S.empty },
            h('span', { style: S.emptyTitle }, t('list.emptyTitle')),
            h('span', { style: S.emptyBody }, t('list.emptyBody')),
            h('div', { style: S.actions }, h(Button, { label: t('action.create'), onClick: startCreate, primary: true })),
          )
        }
        if (visible.length === 0) {
          return h(
            'div',
            { style: S.empty },
            h('span', { style: S.emptyBody }, t('list.noMatch')),
            h(
              'div',
              { style: S.actions },
              h(Button, {
                label: t('search.clear'),
                onClick: () => {
                  setQuery('')
                  setActiveTag('')
                },
              }),
            ),
          )
        }
        return h(
          'div',
          { style: S.list },
          visible.map((item) =>
            h(Item, {
              key: item.id,
              item,
              now,
              busy,
              t,
              limit: resident.limit,
              expanded: expandedRows.has(item.id),
              onToggle: toggleRow,
              confirming: confirmId === item.id,
              onEdit: startEdit,
              onDelete: remove,
              onPin: togglePin,
              onTag: filterByTag,
              onCancelDelete: () => setConfirmId(null),
            }),
          ),
        )
      })()

      /* ── editor ── */

      const editor = draft === null ? null : h(
        'section',
        { style: S.editor, 'aria-label': draft.mode === 'create' ? t('form.newTitle') : t('form.editTitle') },
        h(
          'div',
          { style: S.editorHead },
          h('span', { style: S.editorTitle }, draft.mode === 'create' ? t('form.newTitle') : t('form.editTitle')),
          h('span', { style: S.count }, draft.mode === 'edit' ? draft.id.slice(0, 8) : ''),
        ),
        h(
          Field,
          { label: t('form.title'), hint: LIMITS.title - draft.title.length <= 20 ? String(LIMITS.title - draft.title.length) : undefined },
          h('input', {
            style: S.input,
            type: 'text',
            value: draft.title,
            maxLength: LIMITS.title,
            placeholder: t('form.titlePlaceholder'),
            autoFocus: true,
            onChange: (event) => setDraft(Object.assign({}, draft, { title: event.target.value })),
          }),
        ),
        h(
          Field,
          { label: t('form.content') },
          h('textarea', {
            style: Object.assign({}, S.input, S.textarea),
            value: draft.content,
            maxLength: LIMITS.content,
            placeholder: t('form.contentPlaceholder'),
            onChange: (event) => setDraft(Object.assign({}, draft, { content: event.target.value })),
          }),
        ),
        h(
          Field,
          { label: t('form.tags'), hint: t('form.tagsHint') },
          h('input', {
            style: S.input,
            type: 'text',
            value: draft.tags,
            placeholder: t('form.tagsPlaceholder'),
            onChange: (event) => setDraft(Object.assign({}, draft, { tags: event.target.value })),
          }),
        ),
        draft.kind === 'note'
          ? h(
              'label',
              { style: S.checkRow },
              h('input', {
                type: 'checkbox',
                checked: draft.pinned === true,
                onChange: (event) => setDraft(Object.assign({}, draft, { pinned: event.target.checked })),
              }),
              h(
                'span',
                { style: S.field },
                h('span', { style: S.label }, t('form.pinned')),
                h('span', { style: S.hint }, t('form.pinnedHint', { limit: resident.limit })),
              ),
            )
          : null,
        draftError ? h('div', { style: S.formError, role: 'alert' }, draftError) : null,
        h(
          'div',
          { style: S.actions },
          h(Button, { label: busy ? t('action.saving') : t('action.save'), onClick: save, primary: true, disabled: busy }),
          h(Button, { label: t('action.cancel'), onClick: cancelDraft, disabled: busy }),
        ),
      )

      const tabs = ['list', 'map', 'settings'].map((key) =>
        h(Button, {
          key,
          label: t(`tab.${key}`),
          onClick: () => setView(key),
          primary: view === key,
        }),
      )

      const listView = h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        editor,
        h(
          'div',
          { style: S.toolbar },
          h('input', {
            style: Object.assign({}, S.input, S.search),
            type: 'search',
            value: query,
            placeholder: t('search.placeholder'),
            'aria-label': t('search.placeholder'),
            onChange: (event) => setQuery(event.target.value),
          }),
          h('span', { style: S.count }, t('list.count', { count: visible.length, total: items.length })),
          h(
            'span',
            { style: resident.used >= resident.limit * 0.9 ? Object.assign({}, S.resident, S.residentWarn) : S.resident },
            t('resident.usage', { used: resident.used, limit: resident.limit }),
          ),
        ),
        tags.length > 0
          ? h(
              'div',
              { style: S.toolbar },
              h(Button, {
                label: t('filter.all'),
                onClick: () => setActiveTag(''),
                primary: activeTag === '',
              }),
              tags.map((tag) =>
                h(Button, {
                  key: tag,
                  label: `#${tag}`,
                  onClick: () => filterByTag(tag),
                  primary: activeTag === tag,
                }),
              ),
            )
          : null,
        listBody,
      )

      const mapView = h(MemoryMap, {
        items,
        t,
        selected: selectedStar,
        onSelect: setSelectedStar,
      })

      const settingsView = h(
        'section',
        { style: S.settingsPane, 'aria-label': t('settings.title') },
        h('h3', { style: S.title }, t('settings.title')),
        h('p', { style: S.hint }, t('settings.modelHint')),
        h(
          Field,
          { label: t('settings.provider') },
          h('input', {
            style: S.input,
            type: 'text',
            list: 'memory-bank-providers',
            value: settingsDraft.provider ?? '',
            placeholder: t('settings.providerPlaceholder'),
            onChange: (event) => {
              setSettingsSaved(false)
              setSettingsDraft(Object.assign({}, settingsDraft, { provider: event.target.value }))
            },
          }),
        ),
        h(
          Field,
          { label: t('settings.modelName') },
          h('input', {
            style: S.input,
            type: 'text',
            value: settingsDraft.model ?? '',
            placeholder: t('settings.modelPlaceholder'),
            onChange: (event) => {
              setSettingsSaved(false)
              setSettingsDraft(Object.assign({}, settingsDraft, { model: event.target.value }))
            },
          }),
        ),
        h(
          Field,
          { label: t('settings.reasoning'), hint: t('settings.modelHint') },
          h('input', {
            style: S.input,
            type: 'text',
            value: settingsDraft.reasoningEffort ?? '',
            onChange: (event) => {
              setSettingsSaved(false)
              setSettingsDraft(Object.assign({}, settingsDraft, { reasoningEffort: event.target.value }))
            },
          }),
        ),
        h(
          Field,
          { label: t('settings.prompt'), hint: t('settings.promptHint') },
          h('textarea', {
            style: Object.assign({}, S.input, S.textarea, { minHeight: 120 }),
            value: settingsDraft.prompt ?? '',
            maxLength: 4000,
            onChange: (event) => {
              setSettingsSaved(false)
              setSettingsDraft(Object.assign({}, settingsDraft, { prompt: event.target.value }))
            },
          }),
        ),
        h('datalist', { id: 'memory-bank-providers' }, providers.map((name) => h('option', { key: name, value: name }))),
        h(
          'div',
          { style: S.actions },
          h(Button, { label: t('settings.save'), onClick: saveSettingsDraft, primary: true, disabled: busy }),
          settingsSaved ? h('span', { style: S.notice }, t('settings.saved')) : null,
        ),
      )

      return h(
        'div',
        { style: S.page },
        h(
          'div',
          { style: S.inner },
          h(
            'header',
            { style: S.head },
            h(
              'div',
              { style: S.headText },
              h('h3', { style: S.title }, t('page.title')),
              h('p', { style: S.intro }, t('page.intro')),
            ),
            h(
              'div',
              { style: S.actions },
              h(Button, { label: t('action.refresh'), onClick: refresh, disabled: busy }),
              h(Button, { label: t('action.create'), onClick: startCreate, primary: true }),
            ),
          ),
          h('div', { style: S.tabs }, tabs),
          actionError !== null ? h('div', { style: S.error, role: 'alert' }, actionError) : null,
          loadError !== null && loaded
            ? h('div', { style: S.error, role: 'alert' }, t('state.error', { message: loadError }))
            : null,
          notice !== null ? h('div', { style: S.notice, role: 'status' }, notice) : null,
          view === 'map' ? mapView : view === 'settings' ? settingsView : listView,
        ),
      )
    }

    /* Sidebar seat: the shell owns the button, this is only the glyph. */
    function PanelIcon(props) {
      const size = Number.isFinite(props?.size) ? props.size : 20
      const active = props?.active === true
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
        },
        h('rect', {
          x: 4,
          y: 3.5,
          width: 16,
          height: 17,
          rx: 3,
          fill: active ? 'currentColor' : 'none',
          fillOpacity: active ? 0.14 : 0,
        }),
        h('path', { d: 'M8 8.5h8M8 12h8M8 15.5h5' }),
      )
    }

    function register(ctx) {
      const label = () => makeT(readLanguage(ctx.locale))('meta.title')
      // Sidebar entry: the list id addresses the `main` panel of the same key.
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: 'memory-bank', order: 20, label },
          PanelIcon,
        ),
      )
      // Central panel content.
      ctx.slots.inject('main', () =>
        ctx.slots.register(
          { name: 'main', key: 'memory-bank' },
          (props) => h(MemoryPage, Object.assign({}, props, { ctx })),
        ),
      )
    }

    return { inject: ['slots', 'locale'], apply: register }
  },
})
