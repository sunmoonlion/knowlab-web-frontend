import { z } from 'zod'
import { callerLimit } from '@/lib/program-editor/sources'

// Provider: KnowLab formal_method.py / formal_method_admission.py.
// Runtime admission and semantic validation remain server responsibilities.
const text = z.string().min(1).max(20000).regex(/\S/)
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const jsonObject = z.record(z.string(), z.unknown())
export const formalMethodRefSchema = z
  .object({
    method_id: z.uuid(),
    version: z.number().int().min(1),
    digest,
  })
  .strict()
export const formalSlotSourcePolicySchema = z
  .object({
    mode: z.enum(['any', 'verified_step', 'pinned_material_lineage']).default('any'),
    allowed_method_ids: z.array(z.uuid()).max(32).optional(),
  })
  .strict()
  .refine(
    (v) =>
      (!v.allowed_method_ids ||
        new Set(v.allowed_method_ids).size === v.allowed_method_ids.length) &&
      !(v.mode === 'any' && v.allowed_method_ids && v.allowed_method_ids.length > 0),
  )
export type FormalSlotSourcePolicy = z.infer<typeof formalSlotSourcePolicySchema>

const slot = z
  .object({
    description: text,
    schema: jsonObject,
    required: z.boolean(),
    meaning: z.record(name, text),
    on_missing: z.enum(['pause', 'fail', 'omit']),
    source_policy: formalSlotSourcePolicySchema.optional(),
  })
  .strict()
export const formalValueSlotSchema = slot
const browserLabel = z
  .string()
  .max(120)
  .regex(/^[^\p{Cc}]+$/u)
const browserField = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
const manifestLabels = z.strictObject({
  kind: z.literal('file_manifest'),
  version_label: browserLabel,
  bytes_label: browserLabel,
  sha256_label: browserLabel,
})
const lookupFields = z.strictObject({
  action: z.literal('read_once'),
  input_label: browserLabel,
  submit_label: browserLabel,
  result_heading: browserLabel,
  result_label: browserLabel,
  sends: browserField,
  returns: browserField,
  format: z.enum(['date', 'decimal']),
})
const browserLookup = lookupFields.extend({
  location: z.literal('cloud_browser'),
  format: z.union([
    lookupFields.shape.format,
    manifestLabels.extend({
      path: z
        .string()
        .max(512)
        .regex(/^\/[a-zA-Z0-9_/-]*$/)
        .refine((p) => !p.includes('//')),
    }),
  ]),
  result_path: z
    .string()
    .max(512)
    .regex(/^\/[a-zA-Z0-9_/-]*$/)
    .refine((p) => !p.includes('//')),
  parameter: browserField,
})
const pairedFields = lookupFields.extend({
  echo_label: browserLabel,
  format: z.union([lookupFields.shape.format, manifestLabels]),
  policy_digest: z.string().regex(/^[a-f0-9]{64}$/),
})
const localLookup = z.discriminatedUnion('location', [
  pairedFields.extend({
    location: z.literal('local_browser'),
    site: z
      .string()
      .max(512)
      .regex(/^https:\/\/(?:[a-z0-9-]+\.)+[a-z0-9-]+\/[a-zA-Z0-9_/-]*$/),
  }),
  pairedFields.extend({
    location: z.literal('local_desktop'),
    image: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}\.exe$/),
    version: z.string().regex(/^[0-9]{1,5}(\.[0-9]{1,5}){1,3}$/),
  }),
])
const implementationFields = z
  .object({
    kind: z.enum([
      'platform',
      'mcp',
      'a2a',
      'skill_instruction',
      'skill_script',
      'service_function',
      'registered_script',
      'registered_instruction',
    ]),
    source: text,
    version: text,
    digest,
    entry: text,
    browser: browserLookup.optional(),
    local: localLookup.optional(),
    requirement_ids: z.array(name).max(30),
  })
  .strict()
function singleTarget(v: {
  kind: string
  browser?: z.infer<typeof browserLookup>
  local?: z.infer<typeof localLookup>
}) {
  const scope = v.browser ?? v.local
  return !scope || (v.kind === 'mcp' && !(v.local && v.browser) && scope.sends !== scope.returns)
}
const implementation = implementationFields.refine(singleTarget)
const permission = z
  .object({
    requirement_id: text,
    capability_ref: text,
    version: text,
    operations: z.array(text).min(1).max(30),
    resources: z
      .array(
        z
          .object({
            resource_kind: z.literal('connector').default('connector'),
            resource_role: text,
            values: z.array(text).min(1).max(1000),
          })
          .strict(),
      )
      .max(30),
    data_transfer: z
      .object({
        destination: text,
        argument_fields: z.array(text).max(100),
        purpose: text,
      })
      .strict(),
    required_when: z.literal('always').default('always'),
    on_unavailable: z.literal('pause').default('pause'),
  })
  .strict()
const lens = z
  .object({
    pick_fields: z.array(name).max(64).optional(),
    rename_fields: z.record(name, name).optional(),
  })
  .strict()
const objectBatch = z
  .object({
    max_objects: z.number().int().min(1).max(99),
    on_missing: z.enum(['stop', 'request_partial']),
  })
  .strict()
const pointer = z
  .string()
  .max(512)
  .regex(/^(?:\/(?:[^~/]|~[01])*)*$/)
const v0Check = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('schema_and_range'),
      pointer,
      min_value: z.number().optional(),
      max_value: z.number().optional(),
      non_empty: z.boolean().optional(),
      allowed_values: z.array(z.string()).max(64).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('numeric_identity'),
      lhs_pointer: pointer,
      rhs_pointer: pointer,
      tolerance: z.number().nonnegative().optional(),
    })
    .strict(),
  z
    .object({ kind: z.literal('sourced_citation'), pointer, material_input_slot: name.optional() })
    .strict(),
  z
    .object({
      kind: z.literal('collection_coverage'),
      items_pointer: pointer,
      key_field: name,
      expected_keys_input_slot: name,
    })
    .strict(),
  z
    .object({
      kind: z.literal('prohibited_terms'),
      pointer,
      extra_terms: z.array(text).max(64).optional(),
    })
    .strict(),
])
export const formalChecksSchema = z.array(v0Check).max(16)
const formalCallerBindingSchema = z
  .object({
    source: z.literal('caller'),
    name,
    caller_slot: slot.optional(),
    lens: lens.optional(),
  })
  .strict()
const binding = z.discriminatedUnion('source', [
  formalCallerBindingSchema,
  z.object({ source: z.literal('object_item'), name }).strict(),
  z.object({ source: z.literal('object_rows'), step: name, output: name }).strict(),
  z.object({ source: z.literal('step'), step: name, output: name, lens: lens.optional() }).strict(),
  z
    .object({
      source: z.literal('collect_pack'),
      items: z
        .array(
          z
            .object({
              tag: name,
              step: name,
              output: name,
              allow_skipped: z.boolean().optional(),
            })
            .strict(),
        )
        .min(1)
        .max(32),
    })
    .strict(),
  z.object({ source: z.literal('literal'), value: z.unknown() }).strict(),
  z.object({ source: z.literal('resource'), requirement_id: name, role: name }).strict(),
])
const step = z
  .object({
    id: name,
    artifact_guard: z
      .object({
        step: name,
        output: name,
        pointer: pointer.optional(),
        op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in_set', 'is_present']),
        value: z.unknown().optional(),
      })
      .strict()
      .optional(),
    step_batch: objectBatch.optional(),
    candidate_choice: z
      .object({
        input: name,
        cases: z
          .array(
            z
              .object({
                equals: z.string().min(1).max(128).regex(/\S/),
                candidate: formalMethodRefSchema,
              })
              .strict(),
          )
          .min(2)
          .max(8),
      })
      .strict()
      .optional(),
    candidates: z.array(formalMethodRefSchema).min(1).max(100),
    select_when: text,
    required_when: text,
    always_required: z.boolean(),
    depends_on: z.array(name).max(100),
    inputs: z.record(name, z.object({ slot, binding }).strict()),
    outputs: z.record(name, slot),
    on_failure: z.enum(['pause', 'fail']),
  })
  .strict()
const collaborationId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
export const reviewComparisonSchema = z
  .object({
    assessment_output: name,
    max_reworks: z.number().int().min(0).max(2),
  })
  .strict()
export type ReviewComparison = z.infer<typeof reviewComparisonSchema>

export const collaborationSchema = z
  .record(
    collaborationId,
    z
      .object({
        comparison: reviewComparisonSchema.optional(),
        isolation_group: collaborationId.nullable().default(null),
        review_requirements: z
          .record(collaborationId, z.enum(['isolated_reviewer', 'different_model_family']))
          .optional(),
        handoff_from: z.array(collaborationId).max(100).default([]),
      })
      .strict(),
  )
  .nullable()
  .optional()

export const programExtractionSchema = z.strictObject({
  anchors: z
    .record(
      name,
      z
        .string()
        .min(1)
        .max(100)
        .regex(/^[^\p{Cc}:：=]+$/u)
        .refine((v) => v.trim() === v),
    )
    .refine((anchors) => {
      const labels = Object.values(anchors)
      return (
        labels.length > 0 &&
        labels.length <= 100 &&
        new Set(labels.map((label) => label.toLowerCase())).size === labels.length
      )
    }),
})
export type ProgramExtraction = z.infer<typeof programExtractionSchema>

export const formalDefinitionSchema = z
  .object({
    contract: z.literal('knowlab/formal-method/v1'),
    capability_declaration: z
      .object({
        title: text,
        purpose: text,
        applies_when: z.array(text).min(1).max(30),
        excludes: z.array(text).max(30),
        promises: z.record(name, text),
        conditions: z
          .record(
            name,
            z
              .object({
                when: text,
                input_slots: z.array(name).max(100),
              })
              .strict(),
          )
          .optional(),
      })
      .strict(),
    access_requirements: z.array(permission).max(100),
    procedure: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('direct'),
          implementation,
          inputs: z.record(name, slot),
          outputs: z.record(name, slot),
          instructions: text,
          stop_conditions: z.array(text).min(1).max(30),
          human_role: z.literal('not_required'),
          ai_role: z.enum(['executor', 'not_required']),
          max_model_turns: z.number().int().min(0).max(100),
          program_extraction: programExtractionSchema.optional(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('orchestration'),
          collaboration: collaborationSchema,
          object_batch: objectBatch.optional(),
          instructions: text,
          steps: z.array(step).min(1).max(100),
          exports: z.record(
            name,
            z
              .object({
                step: name,
                output: name,
                always_present: z.boolean(),
              })
              .strict(),
          ),
          max_depth: z.number().int().min(1).max(16),
          max_expansions: z.number().int().min(1).max(1000),
          max_steps: z.number().int().min(1).max(1000),
          max_replans: z.number().int().min(0).max(10),
        })
        .strict(),
    ]),
    how_to_validate: z
      .array(
        z
          .object({
            v0_checks: formalChecksSchema.optional(),
            promise_id: name,
            outputs: z.array(name).min(1).max(100),
            check: text,
            evidence: text,
            on_failure: z.enum(['pause', 'fail']),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    what_requires_approval: z
      .array(
        z
          .object({
            requirement_id: name,
            operations: z.array(name).min(1).max(30),
            when: text,
            preview: z.array(name).min(1).max(100),
            scope: z.enum(['envelope', 'per_action']).optional(),
            on_denied: z.enum(['pause', 'fail']),
          })
          .strict(),
      )
      .max(100),
  })
  .strict()
export const formalSourceSchema = implementationFields
  .omit({ requirement_ids: true })
  .extend({
    asset_id: z.uuid().nullable(),
    asset_revision: z.number().int().min(1).nullable(),
    license_basis: text,
    delivery_terms: z
      .object({
        origin: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$/),
        notices: z.array(z.string().min(1).max(8192).regex(/\S/)).max(16),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(singleTarget)
  .refine((v) => !(v.local || v.browser) || (v.asset_id === null && v.asset_revision === null))
const supplyInputSource = z.discriminatedUnion('source', [
  formalCallerBindingSchema,
  z.object({ source: z.literal('step'), step: name, output: name, lens: lens.optional() }).strict(),
  z.object({ source: z.literal('literal'), value: z.unknown() }).strict(),
])

export const formalSupplyRecipeSchema = z
  .object({
    supply_steps: z
      .array(
        z
          .object({
            step_id: name,
            provider: formalMethodRefSchema,
            inputs: z.record(name, supplyInputSource).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(16),
    slot_map: z.record(
      name,
      z
        .object({
          step_id: name,
          output: name,
          lens: lens.optional(),
        })
        .strict(),
    ),
    inlined_chain: z.boolean().optional(),
  })
  .strict()
export type FormalSupplyRecipe = z.infer<typeof formalSupplyRecipeSchema>

export const formalMethodVariantBindingSchema = z
  .object({
    variant_of: formalMethodRefSchema,
    variant_kind: z.enum(['direct', 'supply']),
    label: text,
    supply_recipe: formalSupplyRecipeSchema.nullable().optional(),
  })
  .strict()
export type FormalMethodVariantBinding = z.infer<typeof formalMethodVariantBindingSchema>

export const formalDraftSchema = z
  .object({
    definition: formalDefinitionSchema,
    source: formalSourceSchema.nullable(),
    allowed_callers: z
      .array(z.enum(['host', 'model']))
      .min(1)
      .max(2)
      .refine((v) => new Set(v).size === v.length),
    variant: formalMethodVariantBindingSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (v) =>
      !v.variant ||
      (v.definition.procedure.kind === 'orchestration' &&
        v.source === null &&
        v.allowed_callers.length === 1 &&
        v.allowed_callers[0] === 'host'),
  )
export type FormalDefinition = z.infer<typeof formalDefinitionSchema>
export type FormalSource = z.infer<typeof formalSourceSchema>
export type FormalDraft = z.infer<typeof formalDraftSchema>

export const formalCallersSchema = z
  .array(z.enum(['host', 'model']))
  .min(1)
  .max(2)
  .refine((v) => new Set(v).size === v.length)

const check = z.enum([
  'definition',
  'source',
  'dependencies',
  'authorization',
  'approval',
  'isolation',
  'outcome',
  'business',
])
export const formalReceiptSchema = z
  .object({
    contract: z.literal('knowlab/formal-method-validation/v1'),
    run_id: z.uuid(),
    owner_subject: text,
    request_id: z.uuid(),
    workdraft_id: z.uuid(),
    revision: z.number().int().min(1),
    method_id: z.uuid(),
    definition_digest: digest,
    source_digest: digest.nullable(),
    dependencies: z.array(formalMethodRefSchema),
    checks: z.array(check).min(1).max(8),
    uncovered: z.array(z.object({ scenario: text, reason: text, scope: text }).strict()),
    completed_at: z.string(),
    execution: z
      .object({
        contract: z.literal('knowlab/formal-method-execution/v1'),
        request_digest: digest,
        suite_id: z.uuid(),
        suite_version: z.number().int().min(1),
        suite_digest: digest,
        evidence_digest: digest,
        validated_callers: formalCallersSchema.nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.checks).size === value.checks.length &&
      [
        'definition',
        'source',
        'dependencies',
        'authorization',
        'approval',
        'isolation',
        'outcome',
      ].every((required) => (value.checks as string[]).includes(required)) &&
      (value.checks.includes('business') || value.uncovered.length > 0),
  )
export const formalValidationSchema = z
  .object({
    contract: z.literal('knowlab/formal-method-validation/v1'),
    run_id: z.uuid(),
    status: z.enum(['pending', 'passed', 'failed', 'cancelled']),
    receipt: formalReceiptSchema.nullable(),
    missing_checks: z.array(check),
    details: z.array(z.string()),
  })
  .strict()
  .refine((value) => (value.status === 'passed') === (value.receipt !== null))
export const formalVersionSchema = z.object({
  method_id: z.uuid(),
  version: z.number().int().min(1),
  digest,
  definition: formalDefinitionSchema,
  provenance: z
    .object({
      method_kind: z.enum(['tool', 'expert']),
      allowed_callers: formalCallersSchema.optional(),
      validation: formalReceiptSchema.optional(),
      dispatch: z.enum(['direct', 'orchestration']),
      interfaces: z
        .object({
          inputs: z.record(
            name,
            z
              .object({
                slot,
                required_by: z.array(z.string()),
                used_by: z.array(z.string()).optional(),
              })
              .strict(),
          ),
          outputs: z.record(name, z.object({ slot, always_present: z.boolean() }).strict()),
        })
        .strict(),
    })
    .loose(),
  created_at: z.string(),
})
const resourceLabel = z.strictObject({
  title: z.string().min(1).max(100),
  purpose: z.string().max(280),
  category: z.string().max(80),
})
export const formalSourcesSchema = z
  .strictObject({
    items: z.array(formalSourceSchema),
    labels: z.array(
      z.union([resourceLabel, resourceLabel.extend({ recommended: z.boolean() })]).nullable(),
    ),
  })
  .refine(({ items, labels }) => {
    const recommended = new Map<string, string>()
    const versions = new Map<string, string>()
    const entries = new Set<string>()
    return (
      items.length === labels.length &&
      items.every((entry, i) => {
        const label = labels[i]
        if (entry.kind === 'registered_script') {
          if (!label || !('recommended' in label)) return false
          const version = JSON.stringify([entry.source, entry.version])
          const pin = JSON.stringify([entry.digest, label])
          const launch = JSON.stringify([version, entry.entry])
          if (entries.has(launch) || (versions.has(version) && versions.get(version) !== pin))
            return false
          versions.set(version, pin)
          entries.add(launch)
          if (!label.recommended) return true
          if (entry.license_basis === 'pending') return false
          if (!recommended.has(entry.source)) recommended.set(entry.source, entry.version)
          return recommended.get(entry.source) === entry.version
        }
        if (entry.kind === 'skill_instruction' || entry.kind === 'skill_script')
          return !!label && !('recommended' in label)
        if (entry.kind === 'mcp') return !label || !('recommended' in label)
        return entry.kind !== 'registered_instruction' && !label
      })
    )
  })

export const programAccessSchema = permission.extend({
  requirement_id: z.literal('program-execute'),
  capability_ref: z.literal('isolated-script'),
  version: z.literal('1'),
  operations: z.tuple([z.literal('execute')]),
  resources: z.tuple([]),
})
export const toolProgramSchema = z.strictObject({
  caller_limit: callerLimit.nullable(),
  program_access: programAccessSchema.nullable(),
  source_id: z.uuid(),
  version: z.number().int().positive(),
  digest,
  contract_digest: digest,
  name: text,
  purpose: text,
  entry: text,
  kind: z.enum(['script_file', 'cli', 'function']),
  python: text,
  dependencies: z.array(text),
  input_schema: jsonObject,
  output_schema: jsonObject,
  suggested: z
    .strictObject({
      inputs: z.record(name, slot),
      outputs: z.record(name, slot),
    })
    .nullable(),
})
export type ToolProgram = z.infer<typeof toolProgramSchema>
export const formalMethodsSchema = z
  .object({
    items: z.array(
      z
        .object({
          method_id: z.uuid(),
          latest_version: z.number().int().min(1),
          digest,
          method_kind: z.enum(['tool', 'expert']),
          title: z.string(),
          summary: z.string(),
          created_at: z.string(),
        })
        .strict(),
    ),
  })
  .strict()
export type FormalValidation = z.infer<typeof formalValidationSchema>
export type FormalVersion = z.infer<typeof formalVersionSchema>

// Legacy receipts establish host eligibility only, never model eligibility.
export function validatedCallers(receipt: z.infer<typeof formalReceiptSchema>) {
  return receipt.execution?.validated_callers ?? (['host'] as const)
}
export function receiptCoversCallers(
  receipt: z.infer<typeof formalReceiptSchema>,
  callers: FormalDraft['allowed_callers'],
) {
  const verified = validatedCallers(receipt)
  return (
    verified.length === callers.length &&
    callers.every((caller) => new Set<string>(verified).has(caller))
  )
}
