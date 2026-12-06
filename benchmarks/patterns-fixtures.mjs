// Schemas and data for the patterns web apps commonly validate: API entity
// lists, nested objects, normalized records, discriminated unions, unions of
// objects, intersections, recursive trees, defaults, loose arrays with a few
// invalid items, fallbacks and invalid payloads. Data goes through JSON so
// objects have the same hidden classes as data received from an API.

export function getPatternSchemas(rc) {
  const userSchema = rc.rc_object({
    id: rc.rc_number,
    name: rc.rc_string,
    email: rc.rc_string,
    avatar_url: rc.rc_string.orNull(),
    role: rc.rc_literals('admin', 'member', 'guest'),
    active: rc.rc_boolean,
    last_seen_at: rc.rc_number.orNullish(),
    team_id: rc.rc_string.optional(),
  })

  const recordSchema = rc.rc_object({
    id: rc.rc_string,
    title: rc.rc_string,
    status: rc.rc_literals('open', 'in_progress', 'done', 'archived'),
    owner: rc.rc_object({
      id: rc.rc_number,
      name: rc.rc_string,
      avatar_url: rc.rc_string.orNull(),
    }),
    tags: rc.rc_array(rc.rc_string),
    meta: rc.rc_object({
      created_at: rc.rc_string,
      updated_at: rc.rc_string.orNull(),
      views: rc.rc_number,
    }),
    value: rc.rc_union(rc.rc_string, rc.rc_number, rc.rc_null),
    attachments: rc.rc_array(
      rc.rc_object({ id: rc.rc_string, url: rc.rc_string, size: rc.rc_number }),
    ),
  })

  const fieldSchema = rc.rc_object({
    id: rc.rc_string,
    label: rc.rc_string,
    type: rc.rc_literals('text', 'number', 'select', 'date', 'user'),
    required: rc.rc_boolean.default(false),
    hidden: rc.rc_boolean.optional(),
    width: rc.rc_number.orNull().default(null),
    options: rc.rc_array(rc.rc_string).optional(),
  })

  const notificationProps = rc.rc_discriminated_union('type', {
    link: { link: rc.rc_string },
    info: {},
    chatMessage: {
      chatId: rc.rc_string,
      link: rc.rc_string,
      record: rc.rc_object({ id: rc.rc_string, table: rc.rc_string }).orNull(),
    },
    report: { link: rc.rc_string },
    record: {
      recordId: rc.rc_string,
      tableId: rc.rc_string,
      link: rc.rc_string,
    },
    pdfBuilder: {
      recordId: rc.rc_string,
      tableId: rc.rc_string,
      fileId: rc.rc_string,
      filePath: rc.rc_string.orNull(),
      link: rc.rc_string,
    },
    aiAgentChat: { chatId: rc.rc_string },
    aiBuilderReply: { chatId: rc.rc_string },
    templateInstalled: {
      templateId: rc.rc_string,
      workspaceLink: rc.rc_string,
    },
    duplicateTab: { link: rc.rc_string },
  })

  const notificationSchema = rc.rc_object({
    id: rc.rc_string,
    title: rc.rc_string,
    description: rc.rc_string,
    props: notificationProps,
    rawLink: rc.rc_string.orNull(),
    isRead: rc.rc_boolean,
    createdAt: rc.rc_number,
    forwardedBy: rc.rc_number.orNull(),
  })

  // union of objects distinguished by a literal field, without the
  // discriminated union helper
  const blockSchema = rc.rc_union(
    rc.rc_object({
      kind: rc.rc_literals('text'),
      id: rc.rc_string,
      text: rc.rc_string,
    }),
    rc.rc_object({
      kind: rc.rc_literals('image'),
      id: rc.rc_string,
      src: rc.rc_string,
      width: rc.rc_number,
      height: rc.rc_number,
    }),
    rc.rc_object({
      kind: rc.rc_literals('list'),
      id: rc.rc_string,
      items: rc.rc_array(rc.rc_string),
    }),
    rc.rc_object({
      kind: rc.rc_literals('embed'),
      id: rc.rc_string,
      url: rc.rc_string,
      provider: rc.rc_string.orNull(),
    }),
  )

  const chatActionSchema = rc.rc_intersection(
    rc.rc_object({ hidden: rc.rc_boolean.optional(), id: rc.rc_string }),
    rc.rc_discriminated_union('type', {
      create_table: { tableId: rc.rc_string, name: rc.rc_string },
      create_field: {
        fieldId: rc.rc_string,
        tableId: rc.rc_string,
        name: rc.rc_string,
      },
      update_app: { appId: rc.rc_string, name: rc.rc_string.orNull() },
      delete_table: { tableId: rc.rc_string },
    }),
  )

  const filterSchema = rc.rc_recursive(() =>
    rc.rc_union(
      rc.rc_object({
        op: rc.rc_literals('and', 'or'),
        children: rc.rc_array(filterSchema),
      }),
      rc.rc_object({
        field: rc.rc_string,
        operator: rc.rc_literals('eq', 'neq', 'gt', 'lt', 'contains'),
        value: rc.rc_union(
          rc.rc_string,
          rc.rc_number,
          rc.rc_boolean,
          rc.rc_null,
        ),
      }),
    ),
  )

  const settingsSchema = rc.rc_object({
    theme: rc.rc_literals('light', 'dark', 'system').withFallback('system'),
    language: rc.rc_string.withFallback('en'),
    sidebar: rc
      .rc_object({ collapsed: rc.rc_boolean, width: rc.rc_number })
      .withFallback({ collapsed: false, width: 240 }),
    shortcuts: rc.rc_record(rc.rc_string),
    recent: rc.rc_loose_array(rc.rc_string, { unique: true }),
  })

  return {
    userList: rc.rc_array(userSchema),
    recordList: rc.rc_object({
      items: rc.rc_array(recordSchema),
      total: rc.rc_number,
      next_cursor: rc.rc_string.orNull(),
    }),
    normalizedRecord: rc.rc_record(userSchema),
    fieldsWithDefaults: rc.rc_array(fieldSchema),
    notifications: rc.rc_loose_array(notificationSchema),
    blocks: rc.rc_array(blockSchema),
    chatActions: rc.rc_array(chatActionSchema),
    filterTree: filterSchema,
    settings: rc.rc_array(settingsSchema),
    looseInvalid: rc.rc_loose_array(userSchema),
    invalidPayload: rc.rc_array(recordSchema),
    stringIds: rc.rc_array(rc.rc_string),
  }
}

const roles = ['admin', 'member', 'guest']
const statuses = ['open', 'in_progress', 'done', 'archived']

function makeUser(i) {
  const user = {
    id: i,
    name: `User ${i}`,
    email: `user${i}@example.com`,
    avatar_url: i % 3 ? `https://cdn.example.com/u/${i}.png` : null,
    role: roles[i % 3],
    active: i % 7 !== 0,
    last_seen_at: i % 4 ? 1_700_000_000_000 + i : null,
  }
  if (i % 2) user.team_id = `team_${i % 10}`
  return user
}

function makeRecord(i) {
  return {
    id: `rec_${i}`,
    title: `Record number ${i}`,
    status: statuses[i % 4],
    owner: {
      id: i % 50,
      name: `Owner ${i % 50}`,
      avatar_url: i % 2 ? null : 'https://cdn.example.com/a.png',
    },
    tags: i % 3 ? ['alpha', 'beta', `tag${i % 9}`] : [],
    meta: {
      created_at: '2025-01-10T10:00:00Z',
      updated_at: i % 2 ? '2025-02-10T10:00:00Z' : null,
      views: i * 3,
    },
    value:
      i % 3 === 0 ? `v${i}`
      : i % 3 === 1 ? i
      : null,
    attachments:
      i % 4 ?
        []
      : [
          { id: `att_${i}_1`, url: 'https://cdn.example.com/f1', size: 1024 },
          { id: `att_${i}_2`, url: 'https://cdn.example.com/f2', size: 2048 },
        ],
  }
}

const fieldTypes = ['text', 'number', 'select', 'date', 'user']

function makeField(i) {
  const field = {
    id: `field_${i}`,
    label: `Field ${i}`,
    type: fieldTypes[i % 5],
  }
  if (i % 2) field.required = true
  if (i % 3) field.width = i % 6 ? 120 : null
  if (field.type === 'select') field.options = ['a', 'b', 'c']
  return field
}

function makeNotificationProps(i) {
  switch (i % 10) {
    case 0:
      return { type: 'link', link: `/l/${i}` }
    case 1:
      return { type: 'info' }
    case 2:
      return {
        type: 'chatMessage',
        chatId: `c${i}`,
        link: `/c/${i}`,
        record: i % 4 ? { id: `r${i}`, table: 't1' } : null,
      }
    case 3:
      return { type: 'report', link: `/r/${i}` }
    case 4:
      return { type: 'record', recordId: `r${i}`, tableId: 't', link: '/x' }
    case 5:
      return {
        type: 'pdfBuilder',
        recordId: `r${i}`,
        tableId: 't',
        fileId: `f${i}`,
        filePath: null,
        link: '/p',
      }
    case 6:
      return { type: 'aiAgentChat', chatId: `c${i}` }
    case 7:
      return { type: 'aiBuilderReply', chatId: `c${i}` }
    case 8:
      return { type: 'templateInstalled', templateId: 't', workspaceLink: '/w' }
    default:
      return { type: 'duplicateTab', link: `/d/${i}` }
  }
}

function makeNotification(i) {
  return {
    id: `n${i}`,
    title: `Notification ${i}`,
    description: 'Something happened',
    props: makeNotificationProps(i),
    rawLink: i % 2 ? null : `/raw/${i}`,
    isRead: i % 3 === 0,
    createdAt: 1_700_000_000_000 + i,
    forwardedBy: i % 5 ? null : i,
  }
}

function makeBlock(i) {
  switch (i % 4) {
    case 0:
      return { kind: 'text', id: `b${i}`, text: `Paragraph ${i}` }
    case 1:
      return {
        kind: 'image',
        id: `b${i}`,
        src: '/img.png',
        width: 640,
        height: 480,
      }
    case 2:
      return { kind: 'list', id: `b${i}`, items: ['one', 'two', 'three'] }
    default:
      return {
        kind: 'embed',
        id: `b${i}`,
        url: 'https://x.com',
        provider: null,
      }
  }
}

function makeChatAction(i) {
  const base = { id: `a${i}` }
  if (i % 2) base.hidden = i % 4 === 1
  switch (i % 4) {
    case 0:
      return { ...base, type: 'create_table', tableId: `t${i}`, name: 'Table' }
    case 1:
      return {
        ...base,
        type: 'create_field',
        fieldId: `f${i}`,
        tableId: `t${i}`,
        name: 'Field',
      }
    case 2:
      return { ...base, type: 'update_app', appId: `app${i}`, name: null }
    default:
      return { ...base, type: 'delete_table', tableId: `t${i}` }
  }
}

function makeFilterTree(depth, breadth, seed = 0) {
  if (depth === 0) {
    return {
      field: `field_${seed % 20}`,
      operator: ['eq', 'neq', 'gt', 'lt', 'contains'][seed % 5],
      value:
        seed % 4 === 0 ? `v${seed}`
        : seed % 4 === 1 ? seed
        : seed % 4 === 2 ? true
        : null,
    }
  }

  const children = []
  for (let i = 0; i < breadth; i++) {
    children.push(makeFilterTree(depth - 1, breadth, seed * breadth + i))
  }
  return { op: depth % 2 ? 'and' : 'or', children }
}

function makeSettings(i) {
  return {
    // a few stored values from older versions trigger the fallbacks
    theme: i % 10 === 0 ? 'blue' : 'dark',
    language: i % 25 === 0 ? 3 : 'pt-BR',
    sidebar:
      i % 20 === 0 ? { collapsed: 'yes' } : { collapsed: true, width: 300 },
    shortcuts: { search: 'mod+k', newRecord: 'mod+n', toggleSidebar: 'mod+b' },
    recent: ['a', 'b', 'c', i % 2 ? 'a' : 'd'],
  }
}

function range(count, fn) {
  const items = []
  for (let i = 0; i < count; i++) items.push(fn(i))
  return items
}

export function makePatternData() {
  const normalizedRecord = {}
  for (let i = 0; i < 1000; i++) normalizedRecord[`user_${i}`] = makeUser(i)

  // 5% of the users have a wrong field, a loose array drops them with warnings
  const looseInvalid = range(1000, (i) => {
    const user = makeUser(i)
    if (i % 20 === 0) user.email = null
    return user
  })

  // one invalid value deep in the last item, the parse fails
  const invalidPayload = range(500, makeRecord)
  invalidPayload[499].attachments = [{ id: 'x', url: 'y', size: '1kb' }]

  return {
    userList: range(2000, makeUser),
    recordList: {
      items: range(500, makeRecord),
      total: 500,
      next_cursor: null,
    },
    normalizedRecord,
    fieldsWithDefaults: range(1000, makeField),
    notifications: range(1000, makeNotification),
    blocks: range(2000, makeBlock),
    chatActions: range(1000, makeChatAction),
    filterTree: makeFilterTree(6, 4),
    settings: range(200, makeSettings),
    looseInvalid,
    invalidPayload,
    stringIds: range(5000, (i) => `id_${i}`),
  }
}

export function makePatternJson() {
  const data = makePatternData()
  const json = {}
  for (const [name, value] of Object.entries(data)) {
    json[name] = JSON.stringify(value)
  }
  return json
}
