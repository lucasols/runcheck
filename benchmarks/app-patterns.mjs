import { readFileSync } from 'node:fs'
import { baseline, bench, group, run } from 'mitata'
import * as current from '../dist/runcheck.js'
import * as currentAutofix from '../dist/autofixable.js'

const publishedVersion = JSON.parse(
  readFileSync(
    new URL('./published/node_modules/runcheck/package.json', import.meta.url),
    'utf8',
  ),
).version
const published = await import(
  './published/node_modules/runcheck/dist/runcheck.js'
)
const publishedAutofix = await import(
  './published/node_modules/runcheck/dist/autofixable.js'
)

const currentLabel = 'current build'
const publishedLabel = `runcheck@${publishedVersion} (published)`

let sink

function buildAppSchemas(rc, autofix) {
  const numberFromNumericString = rc.rc_unsafe_transform(
    rc.rc_string,
    (value) => {
      const n = Number(value)
      return Number.isNaN(n) || value.trim() === '' ?
          { ok: false, errors: [`Invalid number: ${value}`] }
        : { ok: true, data: n }
    },
  )

  const phpRecord = (valueType) =>
    rc
      .rc_record(valueType)
      .or(rc.rc_transform(rc.rc_tuple([]), () => ({})))

  const tabIconSchema = rc.rc_object({
    type: rc.rc_literals('icon', 'emoji'),
    id: rc.rc_string,
  })

  // 1. Conversations (nested objects + autofix + optional/nullish + loose unique)
  const chatTypeSchema = rc.rc_literals(
    'direct',
    'group',
    'record',
    'channel',
    'agent',
  )
  const conversationSchema = rc.rc_object({
    id_chat: rc.rc_number,
    id_chat_users: rc.rc_number.orNull(),
    muted: autofix.rc_boolean_autofix.optional(),
    joined: autofix.rc_boolean_autofix.optional(),
    starred: autofix.rc_boolean_autofix.optionalKey(),
    last_message_at: autofix.rc_string_autofix.orNullish().withFallback(null),
    chat: rc.rc_object({
      chat_slug: autofix.rc_string_autofix,
      chat_type: chatTypeSchema,
      record: rc
        .rc_object({
          name: autofix.rc_string_autofix.orNull(),
          object_label: rc.rc_unknown,
          object_label_field: autofix.rc_string_autofix.orNullish(),
        })
        .orNull(),
      config: rc
        .rc_object({
          label: autofix.rc_string_autofix.orNullish(),
          members: rc.rc_loose_array(rc.rc_number).optional(),
          read_only_members: rc.rc_loose_array(rc.rc_number).optionalKey(),
          description: autofix.rc_string_autofix.orNull().optionalKey(),
          icon: tabIconSchema.orNull().optionalKey(),
          icon_color: autofix.rc_string_autofix.orNullish(),
          background_color: autofix.rc_string_autofix.orNullish(),
          photo_url: autofix.rc_string_autofix.orNullish(),
          agent_uuid: autofix.rc_string_autofix.orNullish(),
          agent_replies_disabled: autofix.rc_boolean_autofix.optionalKey(),
          target_component: rc
            .rc_object({
              app_id: autofix.rc_string_autofix,
              component_id: autofix.rc_string_autofix,
            })
            .orNullish(),
        })
        .orNullish(),
    }),
  })

  // 2. Tasks (literals, nullable primitives, primitive arrays, builder tuples)
  const taskStatusSchema = rc.rc_literals(
    'todo',
    'in_progress',
    'done',
    'archived',
  )
  const taskPrioritySchema = rc.rc_literals(
    'urgent',
    'high',
    'medium',
    'low',
    'not-priorized',
  )
  const taskSchema = rc.rc_obj_builder()({
    id: rc.rc_string,
    title: rc.rc_string,
    description: rc.rc_string.orNull(),
    status: taskStatusSchema,
    priority: taskPrioritySchema,
    record: ['null_or', { tableId: rc.rc_string, recordId: rc.rc_string }],
    owners: rc.rc_array(rc.rc_number),
    createdAt: rc.rc_string,
    createdBy: rc.rc_number,
    startedAt: rc.rc_string.orNull(),
    deadline: rc.rc_string.orNull(),
    completedAt: rc.rc_string.orNull(),
    completedBy: rc.rc_number.orNull(),
    todos: ['array_of', { title: rc.rc_string, done: rc.rc_boolean }],
  })

  // 3. Table fields (discriminated union + intersection + nullish_default + union with transform)
  const baseFieldProps = rc.rc_object({
    id: rc.rc_string,
    name: rc.rc_string,
    description: rc.rc_string.orNull(),
    required: rc.rc_boolean,
    editable: rc.rc_boolean,
    inTrash: rc.rc_boolean,
  })
  const fieldTypeConfig = rc.rc_discriminated_union('type', {
    text: {
      text_format: rc
        .rc_literals('singleline', 'multiline', 'rich')
        .withFallback('singleline'),
      max_length: rc.rc_nullish_default(rc.rc_number, 255),
    },
    select: {
      options: rc.rc_loose_array(
        rc.rc_object({
          label: rc.rc_string,
          value: rc.rc_string,
          color: rc.rc_string.orNullish(),
          id: rc.rc_string.orNullish(),
        }),
      ),
      minimum_options: rc.rc_nullish_default(rc.rc_number, 0),
    },
    todo: {
      items: rc.rc_array(
        rc.rc_object({
          id: rc.rc_string,
          checked: rc.rc_boolean.optional(),
          description: rc.rc_string,
          checked_at: rc.rc_string.orNullish(),
          checked_by_user_id: rc
            .rc_union(rc.rc_number, numberFromNumericString)
            .orNullish(),
        }),
      ),
    },
    numeric: {
      precision: rc.rc_nullish_default(rc.rc_number, 2),
      prefix: rc.rc_string.orNullish(),
      suffix: rc.rc_string.orNullish(),
    },
  })
  const tableFieldSchema = rc.rc_intersection(baseFieldProps, fieldTypeConfig)

  // 4. Blocks data (discriminated union + records + phpRecord + coerce + primitive union)
  const blockDataSchema = rc.rc_discriminated_union('type', {
    unique: {
      data: rc.rc_record(
        rc.rc_union(rc.rc_string, rc.rc_number, rc.rc_boolean).orNullish(),
      ),
    },
    bar: {
      data: phpRecord(rc.rc_number).withFallback({}),
    },
    gauge: {
      value: rc.rc_coerce_number,
      prefix: rc.rc_string.orNullish(),
      suffix: rc.rc_string.orNullish(),
    },
    calendar: {
      year: rc.rc_union(rc.rc_number, numberFromNumericString),
      month: rc.rc_union(rc.rc_number, numberFromNumericString),
      items: rc.rc_array(rc.rc_record(rc.rc_unknown)),
    },
  })

  // 5. Local store & permissions records
  const boolNum = rc.rc_literals(0, 1)
  const tablePermissionsSchema = rc.rc_object({
    data: rc.rc_array(rc.rc_unknown).optional(),
    fields_excluded: rc.rc_array(rc.rc_string).optional(),
    fields_readonly: rc
      .rc_narrow(
        rc.rc_union(rc.rc_literals('*'), rc.rc_array(rc.rc_string)).optional(),
        (v) => (v && v.length === 1 && v[0] === '*' ? '*' : v),
      )
      .withFallback('*'),
    create_comment: boolNum.orNullish(),
    edit_comment: boolNum.orNullish(),
    delete_comment: boolNum.orNullish(),
    read_comment: boolNum.orNullish(),
    can_create: boolNum.orNullish(),
    can_delete: boolNum.orNullish(),
    can_edit: boolNum.optional(),
    manage_forms: boolNum.orNullish(),
    manage_structure: boolNum.orNullish(),
  })

  const apiProfileTablesSchema = rc.rc_record(
    rc.rc_union(rc.rc_literals('*'), tablePermissionsSchema).optional(),
  )

  const tableColumnsWidthSchema = rc.rc_record(rc.rc_record(rc.rc_number))

  return {
    conversations: rc.rc_loose_array(conversationSchema, { unique: 'id_chat' }),
    tasks: rc.rc_array(taskSchema),
    tableFields: rc.rc_loose_array(tableFieldSchema),
    blocksData: rc.rc_array(blockDataSchema),
    apiProfileTables: apiProfileTablesSchema,
    tableColumnsWidth: tableColumnsWidthSchema,
  }
}

function makeAppData() {
  const conversations = Array.from({ length: 500 }, (_, i) => ({
    id_chat: i + 1,
    id_chat_users: i % 5 === 0 ? null : i + 100,
    muted: i % 3 === 0,
    joined: true,
    starred: i % 10 === 0,
    last_message_at: i % 4 === 0 ? null : '2026-01-01 12:00:00',
    chat: {
      chat_slug: `chat_${i}`,
      chat_type: ['direct', 'group', 'record', 'channel', 'agent'][i % 5],
      record:
        i % 2 === 0 ?
          null
        : {
            name: `Record ${i}`,
            object_label: 'Leads',
            object_label_field: 'name',
          },
      config:
        i % 3 === 0 ?
          null
        : {
            label: `Chat ${i}`,
            members: [1, 2, 3, 4, 5],
            description: null,
            icon: i % 2 === 0 ? null : { type: 'icon', id: 'chat' },
            icon_color: '#112233',
            background_color: null,
            photo_url: null,
            agent_uuid: null,
            target_component: null,
          },
    },
  }))

  const tasks = Array.from({ length: 500 }, (_, i) => ({
    id: `task_${i}`,
    title: `Task number ${i}`,
    description: i % 3 === 0 ? null : `Details for task ${i}`,
    status: ['todo', 'in_progress', 'done', 'archived'][i % 4],
    priority: ['urgent', 'high', 'medium', 'low', 'not-priorized'][i % 5],
    record:
      i % 2 === 0 ? null : { tableId: 'leads', recordId: `rec_${i}` },
    owners: [10, 20, 30],
    createdAt: '2026-01-01T10:00:00Z',
    createdBy: 10,
    startedAt: null,
    deadline: i % 4 === 0 ? '2026-02-01' : null,
    completedAt: null,
    completedBy: null,
    todos: [
      { title: 'Step 1', done: true },
      { title: 'Step 2', done: false },
    ],
  }))

  const tableFields = Array.from({ length: 400 }, (_, i) => {
    const base = {
      id: `field_${i}`,
      name: `Field ${i}`,
      description: i % 3 === 0 ? null : 'Field description',
      required: i % 4 === 0,
      editable: true,
      inTrash: false,
    }
    const mod = i % 4
    if (mod === 0) {
      return { ...base, type: 'text', text_format: 'singleline', max_length: 120 }
    }
    if (mod === 1) {
      return {
        ...base,
        type: 'select',
        options: [
          { label: 'A', value: 'a', color: '#f00', id: '1' },
          { label: 'B', value: 'b', color: '#0f0', id: '2' },
        ],
        minimum_options: null,
      }
    }
    if (mod === 2) {
      return {
        ...base,
        type: 'todo',
        items: [
          {
            id: 't1',
            checked: true,
            description: 'Do thing',
            checked_at: null,
            checked_by_user_id: i % 8 === 0 ? '42' : 42,
          },
        ],
      }
    }
    return {
      ...base,
      type: 'numeric',
      precision: 2,
      prefix: '$',
      suffix: null,
    }
  })

  const blocksData = Array.from({ length: 300 }, (_, i) => {
    const mod = i % 4
    if (mod === 0) {
      return {
        type: 'unique',
        data: { a: 'hello', b: 42, c: true, d: null, e: 'world', f: 99 },
      }
    }
    if (mod === 1) {
      return {
        type: 'bar',
        data: i % 8 === 1 ? [] : { jan: 10, feb: 20, mar: 30, apr: 40 },
      }
    }
    if (mod === 2) {
      return {
        type: 'gauge',
        value: i % 8 === 2 ? '123.5' : 123.5,
        prefix: '$',
        suffix: null,
      }
    }
    return {
      type: 'calendar',
      year: 2026,
      month: '12',
      items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }],
    }
  })

  const apiProfileTables = {}
  for (let i = 0; i < 150; i++) {
    apiProfileTables[`table_${i}`] =
      i % 5 === 0 ?
        '*'
      : {
          fields_excluded: ['secret_field'],
          fields_readonly: i % 3 === 0 ? '*' : ['created_at', 'updated_at'],
          create_comment: 1,
          edit_comment: 1,
          delete_comment: 0,
          read_comment: 1,
          can_create: 1,
          can_delete: 0,
          can_edit: 1,
          manage_forms: null,
          manage_structure: 0,
        }
  }

  const tableColumnsWidth = {}
  for (let i = 0; i < 50; i++) {
    const cols = {}
    for (let j = 0; j < 20; j++) cols[`col_${j}`] = 120 + j * 10
    tableColumnsWidth[`table_${i}`] = cols
  }

  return JSON.parse(
    JSON.stringify({
      conversations,
      tasks,
      tableFields,
      blocksData,
      apiProfileTables,
      tableColumnsWidth,
    }),
  )
}

const data = makeAppData()
const cur = buildAppSchemas(current, currentAutofix)
const pub = buildAppSchemas(published, publishedAutofix)

for (const [name, key] of [
  ['app: 500 conversations (nested obj, autofix, loose unique)', 'conversations'],
  ['app: 500 tasks (literals, nullable, arrays, builder)', 'tasks'],
  ['app: 400 tableFields (disc union, intersection, defaults)', 'tableFields'],
  ['app: 300 blocksData (disc union, records, phpRecord, coerce)', 'blocksData'],
  ['app: 150 apiProfileTables (record, union, narrow, literals)', 'apiProfileTables'],
  ['app: tableColumnsWidth (nested records 50x20)', 'tableColumnsWidth'],
]) {
  group(name, () => {
    baseline(currentLabel, () => {
      sink = current.rc_parse(data[key], cur[key])
    })
    bench(publishedLabel, () => {
      sink = published.rc_parse(data[key], pub[key])
    })
  })
}

group('app: schema creation (all 6 groups)', () => {
  baseline(currentLabel, () => {
    sink = buildAppSchemas(current, currentAutofix)
  })
  bench(publishedLabel, () => {
    sink = buildAppSchemas(published, publishedAutofix)
  })
})

await run()

globalThis.__benchSink = sink
