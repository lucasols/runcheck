// Schemas and data shaped like the ones an app validates at startup: lists of
// objects with nullable/optional fields, literal unions, nested objects and
// loose arrays. Data goes through JSON so objects have the same hidden classes
// as data restored from storage or received from an API.

export function getStartupSchemas(rc, autofix) {
  const iconSchema = rc.rc_object({
    type: rc.rc_literals('icon', 'emoji'),
    id: rc.rc_string,
  })

  const tabSchema = rc.rc_obj_builder()({
    key: rc.rc_string,
    type: rc.rc_literals(
      'dashboard',
      'object',
      'page',
      'reports',
      'doc-page',
      'ai_app',
      'external_app',
    ),
    color: rc.rc_string.orNullish(),
    icon: iconSchema.orNullish().withFallback(null),
    favicon_url: rc.rc_string.orNullish(),
    label: rc.rc_string.orNull(),
    bundle: rc.rc_boolean.orNullish(),
    public_token: rc.rc_string.orNullish(),
    is_public: rc.rc_boolean.orNullish(),
    created_by: rc.rc_number.orNullish(),
    created_at: rc.rc_string.orNullish(),
  })

  const usersTypeSchema = rc.rc_literals(
    'standard',
    'system',
    'public',
    'integration',
  )

  const apiUserSchema = rc.rc_obj_builder()({
    id_user: autofix.rc_number_autofix,
    first_name: autofix.rc_string_autofix.optional(),
    last_name: autofix.rc_string_autofix.optional(),
    email: autofix.rc_string_autofix,
    id_profile: autofix.rc_number_autofix,
    photo_url: autofix.rc_string_autofix.orNull(),
    name: autofix.rc_string_autofix,
    description: autofix.rc_string_autofix.orNullish(),
    display_name: autofix.rc_string_autofix.orNullish(),
    active: rc.rc_boolean.optional(),
    type: usersTypeSchema.optional(),
    personal_email: autofix.rc_string_autofix.orNullish(),
  })

  const conditionalSchema = rc.rc_object({
    id: rc.rc_string,
    field: rc.rc_string,
    operator: rc.rc_literals('eq', 'neq', 'gt', 'lt', 'contains', 'empty'),
    value: rc.rc_union(rc.rc_string, rc.rc_number, rc.rc_null),
    actions: rc.rc_array(
      rc.rc_object({
        type: rc.rc_literals('show', 'hide', 'require'),
        fields: rc.rc_array(rc.rc_string),
      }),
    ),
  })

  const formConfigSchema = rc.rc_object({
    fields: rc.rc_array(
      rc.rc_object({
        id: rc.rc_string,
        width: rc.rc_number.orNull(),
        required: rc.rc_boolean.optional(),
      }),
    ),
    title: rc.rc_string.orNullish(),
  })

  const tableConfigSchema = rc.rc_obj_builder()({
    creation_fields: rc.rc_array(rc.rc_string).orNull(),
    color: rc.rc_string.orNull(),
    form_conditional_fields: rc.rc_loose_array(conditionalSchema).orNull(),
    icon: iconSchema.orNull(),
    label: rc.rc_string,
    label_field: rc.rc_string,
    ui_version: rc.rc_nullish_default(rc.rc_number, 0),
    visible_views: rc.rc_array(rc.rc_string).orNullish(),
    custom_forms: rc
      .rc_union(
        rc.rc_literals(true),
        rc.rc_object({
          update_form: rc.rc_union(rc.rc_literals(true), formConfigSchema),
          creation_form: rc.rc_union(rc.rc_literals(true), formConfigSchema),
        }),
      )
      .orNullish(),
  })

  return {
    tabs: rc.rc_loose_array(tabSchema, {
      unique: (tab) => `${tab.type}-${tab.key}`,
    }),
    users: rc.rc_object({
      items: rc.rc_loose_array(apiUserSchema, { unique: 'id_user' }),
      has_more: rc.rc_boolean,
    }),
    tableConfigs: rc.rc_record(tableConfigSchema),
  }
}

const tabTypes = [
  'dashboard',
  'object',
  'page',
  'reports',
  'doc-page',
  'ai_app',
  'external_app',
]

function makeTabs(count) {
  const tabs = []

  for (let i = 0; i < count; i++) {
    const tab = {
      key: `tab_${i}`,
      label: i % 17 === 0 ? null : `Tab number ${i}`,
      type: tabTypes[i % tabTypes.length],
      color: i % 3 === 0 ? null : '#ff00aa',
      icon:
        i % 4 === 0 ? null
        : i % 9 === 0 ? { id: 'legacy' }
        : { type: i % 2 ? 'icon' : 'emoji', id: `icon-${i % 50}` },
      bundle: i % 5 === 0,
      public_token: i % 6 === 0 ? `token-${i}` : null,
      is_public: i % 6 === 0,
      created_by: 1000 + (i % 30),
      created_at: '2025-01-10 10:00:00',
    }

    if (tab.type === 'external_app') {
      tab.favicon_url = `https://example.com/${i}/favicon.ico`
    }

    tabs.push(tab)
  }

  return tabs
}

function makeUsers(count) {
  const items = []

  for (let i = 0; i < count; i++) {
    items.push({
      id_user: i % 50 === 0 ? String(i + 1) : i + 1,
      first_name: `First${i}`,
      last_name: `Last${i}`,
      email: `user${i}@example.com`,
      id_profile: (i % 7) + 1,
      photo_url: i % 3 === 0 ? null : `https://cdn.example.com/u/${i}.png`,
      name: `First${i} Last${i}`,
      description: i % 4 === 0 ? null : 'Some description',
      display_name: `F. Last${i}`,
      active: i % 10 !== 0,
      type: i % 20 === 0 ? 'system' : 'standard',
      personal_email: null,
    })
  }

  return { items, has_more: false }
}

function makeTableConfigs(count) {
  const configs = {}

  for (let i = 0; i < count; i++) {
    const fields = []
    for (let f = 0; f < 12; f++) fields.push(`field_${f}`)

    const formConfig = {
      fields: fields
        .slice(0, 6)
        .map((id, idx) => ({
          id,
          width: idx % 2 ? null : 50,
          required: !!idx,
        })),
      title: null,
    }

    configs[`table_${i}`] = {
      creation_fields: i % 3 === 0 ? null : fields,
      color: i % 2 ? '#00ff00' : null,
      form_conditional_fields:
        i % 4 === 0 ?
          null
        : [0, 1, 2].map((c) => ({
            id: `cond_${c}`,
            field: `field_${c}`,
            operator: 'eq',
            value: c === 2 ? null : `value ${c}`,
            actions: [{ type: 'show', fields: ['field_3', 'field_4'] }],
          })),
      icon: i % 5 === 0 ? null : { type: 'icon', id: 'table' },
      label: `Table ${i}`,
      label_field: 'name',
      ui_version: i % 2 ? 2 : null,
      visible_views: ['list', 'kanban', 'calendar'],
      custom_forms:
        i % 3 === 0 ? null
        : i % 3 === 1 ? true
        : { update_form: formConfig, creation_form: true },
    }
  }

  return configs
}

export function makeStartupData() {
  return {
    tabs: makeTabs(1000),
    users: makeUsers(2000),
    tableConfigs: makeTableConfigs(300),
  }
}

export function makeStartupJson() {
  const data = makeStartupData()

  return {
    tabs: JSON.stringify(data.tabs),
    users: JSON.stringify(data.users),
    tableConfigs: JSON.stringify(data.tableConfigs),
  }
}
