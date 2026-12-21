import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DeliveryOutputs } from '@/components/knowbots/delivery-outputs'
import { ProgramProposal } from '@/components/knowbots/program-proposal'
import * as http from '@/lib/common/api-client'
import { MethodDirectory } from '@/components/knowbots/method-directory'
import { MethodStudioEditor, MethodStudioHome } from '@/components/knowbots/method-studio'
import { formalSourcesSchema, toolProgramSchema } from '@/contracts/formal-methods'
import * as formalApi from '@/lib/knowbots/formal-methods'
import * as draftApi from '@/lib/knowbots/method-drafts'
import zh from '@/messages/zh-CN.json'
import { CSRF, REQUEST, renderWith, router } from './knowbot-fixtures'

const programAccess = (fields: string[], purpose: string) => ({
  requirement_id: 'program-execute',
  capability_ref: 'isolated-script',
  version: '1',
  operations: ['execute'],
  resources: [],
  required_when: 'always',
  on_unavailable: 'pause',
  data_transfer: { destination: 'https://sandbox.example.test', argument_fields: fields, purpose },
})

vi.mock('@/i18n/navigation', async () => (await import('./knowbot-fixtures')).linkMock())

afterEach(() => vi.restoreAllMocks())

describe('Method Studio & Author Method Directory', () => {
  it('requires an explicit primary selection and preserves valid additional outputs', () => {
    const slot = {
      description: '核对依据',
      required: true,
      schema: { type: 'array' },
      meaning: { domain_id: 'core.records' },
      on_missing: 'fail' as const,
    }
    const outputs = {
      summary: {
        ...slot,
        schema: { type: 'object' },
        meaning: { domain_id: 'core.record.object' },
      },
      evidence: slot,
      exceptions: slot,
    }
    const onSelect = vi.fn()
    const first = renderWith(
      <DeliveryOutputs
        outputs={outputs}
        selected={['primary_receipt', 'obsolete', 'evidence']}
        domain="core.records"
        disabled={false}
        onSelect={onSelect}
      />,
    )
    const primary = screen.getByLabelText(zh.studio.deliveryPrimary)
    expect(primary).toHaveValue('')
    expect(screen.getByRole('alert')).toHaveTextContent('obsolete')
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.change(primary, { target: { value: 'summary' } })
    expect(onSelect).toHaveBeenCalledWith(['summary', 'evidence'], outputs.summary)
    first.unmount()
    renderWith(
      <DeliveryOutputs
        outputs={outputs}
        selected={['summary', 'evidence']}
        domain="core.record.object"
        disabled={false}
        onSelect={onSelect}
      />,
    )
    expect(screen.getByLabelText('evidence')).toBeChecked()
    fireEvent.click(screen.getByLabelText('exceptions'))
    expect(onSelect).toHaveBeenLastCalledWith(['summary', 'evidence', 'exceptions'])
    fireEvent.click(screen.getByLabelText('evidence'))
    expect(onSelect).toHaveBeenLastCalledWith(['summary'])
  })

  it('creates an S1–S4 engineering draft and renders live Two-View + C-L1 confirmation in editor', async () => {
    const sampleDetail: draftApi.MethodDraftDetail = {
      method_id: REQUEST,
      request_id: null,
      workdraft_id: REQUEST,
      revision: 1,
      draft_contract: {
        archetype_id: 'S1',
        method_kind: 'expert',
        title: '三表勾稽专家',
        purpose: '核对资产负债表与现金流量表勾稽关系',
        applies_when: ['提供标准三表'],
        excludes: ['不做买卖建议'],
        expected_deliverables: [
          {
            promise_id: 'reconciliation_report',
            summary: '输出勾稽核验回执',
            expected_domain_id: 'audit.check_receipt',
            expected_schema: { type: 'object' },
            delivery_mode: 'always',
          },
        ],
        validation_rules: [
          {
            promise_id: 'reconciliation_report',
            outputs: ['reconciliation_report'],
            check: '勾稽差额在允许容差内',
            evidence: '运行回执',
            on_failure: 'fail',
            v0_checks: [{ kind: 'numeric_identity', target_output: 'reconciliation_report' }],
          },
        ],
      },
      projection: {
        public_inputs: [
          {
            name: 'statement_rows',
            description: '报表行',
            required: true,
            domain_id: 'fin.statement.row',
            schema_type: 'object',
          },
        ],
        what_to_return: [
          {
            name: 'reconciliation_report',
            description: '输出勾稽核验回执',
            required: true,
            domain_id: 'audit.check_receipt',
            schema_type: 'object',
          },
        ],
        missing_promise_sources: [],
        unconfirmed_paths: ['capability.purpose'],
        ready_to_freeze: false,
      },
      public_contract: null,
      definition_digest: null,
      source: null,
      allowed_callers: ['host'],
      feedback: [],
      provenance_verified: true,
      provenance_issues: [],
    }

    const pushSpy = vi.spyOn(router, 'push')
    vi.spyOn(draftApi, 'listMethodDrafts').mockResolvedValue([])
    const createSpy = vi.spyOn(draftApi, 'createMethodDraft').mockResolvedValue(sampleDetail)

    const home = renderWith(<MethodStudioHome csrfToken={CSRF} />)
    fireEvent.click(screen.getByRole('button', { name: /S3 · 隔离盲审/ }))
    fireEvent.change(screen.getByLabelText(zh.studio.methodTitle), {
      target: { value: '三表勾稽专家' },
    })
    fireEvent.click(screen.getByRole('button', { name: zh.studio.createAction }))
    await waitFor(() =>
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          archetype: 'S3',
          method_kind: 'expert',
          title: '三表勾稽专家',
        }),
        CSRF,
      ),
    )
    expect(pushSpy).toHaveBeenCalledWith(`/studio/${REQUEST}`)
    home.unmount()

    vi.spyOn(draftApi, 'fetchSlotVocabulary').mockResolvedValue({
      vocab_version: '1',
      domains: [
        { domain_id: 'audit.check_receipt', label: '核验回执' },
        { domain_id: 'fin.statement.row', label: '财务报表行' },
      ],
      presets: ['structured_record'],
      archetypes: ['S1', 'S2', 'S3', 'S4'],
    })
    vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(sampleDetail)
    const patchSpy = vi.spyOn(draftApi, 'patchMethodDraft').mockResolvedValue({
      ...sampleDetail,
      revision: 2,
      projection: { ...sampleDetail.projection, unconfirmed_paths: [], ready_to_freeze: true },
    })

    renderWith(<MethodStudioEditor actorId={REQUEST} methodId={REQUEST} csrfToken={CSRF} />)
    expect(await screen.findByText(/statement_rows\(财务报表行\)/)).toBeVisible()
    expect(screen.getByText(/reconciliation_report\(核验回执\)/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: zh.studio.confirmAllProvenance }))
    await waitFor(() =>
      expect(patchSpy).toHaveBeenCalledWith(
        REQUEST,
        expect.objectContaining({
          revision: 1,
          confirm_paths: ['capability.purpose'],
        }),
        CSRF,
      ),
    )
  })

  it('opens the wire-format projection and sends the exact graph and pending confirmations', async () => {
    const out = {
      slot: {
        description: '首步回执',
        required: true,
        schema: { type: 'object' },
        meaning: { domain_id: 'core.check.receipt' },
      },
      always_present: true,
    }
    const raw = {
      method_id: REQUEST,
      workdraft_id: REQUEST,
      request_id: REQUEST,
      revision: 2,
      draft_contract: {
        method_kind: 'expert',
        title: '核对',
        purpose: '核对两项结果',
        applies_when: ['资料齐全'],
        unconfirmed_paths: ['element:procedure'],
        procedure: { kind: 'orchestration', steps: [], exports: {} },
        expected_deliverables: [],
        validation_rules: [],
      },
      projection: {
        public_inputs: {},
        what_to_return: { receipt: out },
        missing_promise_sources: ['summary'],
        ready_to_freeze: false,
      },
      definition_digest: null,
      formal_method: null,
      public_contract: null,
      provenance_verified: false,
    }
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (String(url).endsWith('/slot-vocabulary'))
        return Response.json({ vocab_version: '1', domains: [], presets: [], archetypes: ['S1'] })
      if (String(url).endsWith('/method-drafts/' + REQUEST))
        return Response.json({ ...raw, revision: options?.method === 'PATCH' ? 3 : 2 })
      if (String(url).endsWith('/workdraft/incubations')) return Response.json({ incubations: [] })
      return Response.json({ items: [] })
    })
    renderWith(<MethodStudioEditor actorId={REQUEST} methodId={REQUEST} csrfToken={CSRF} />)
    expect(await screen.findByText(/receipt\(core.check.receipt\)/)).toBeVisible()
    expect(screen.getByText(/缺少交付来源的承诺.*summary/)).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: '2. ' + zh.studio.steps.procedure }))
    expect(await screen.findByRole('heading', { name: zh.selection.title })).toBeVisible()
    expect(screen.getByRole('button', { name: zh.selection.start })).toBeEnabled()
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([url]) =>
          String(url).endsWith(`/knowbot-requests/${REQUEST}/workdraft/incubations`),
        ),
      ).toBe(true),
    )
    const field = screen.getByLabelText(zh.studio.graphJson)
    fireEvent.change(field, { target: { value: '{invalid' } })
    fireEvent.click(screen.getByRole('button', { name: zh.studio.saveProcedure }))
    expect(screen.getByText(zh.studio.graphInvalid)).toBeVisible()
    expect(fetcher.mock.calls.filter(([, opts]) => opts?.method === 'PATCH')).toHaveLength(0)
    const slot = { ...out.slot, on_missing: 'fail' }
    const step = (id: string, output: string) => ({
      id,
      inputs: {},
      outputs: { [output]: slot },
      depends_on: [],
      always_required: true,
      candidates: [{ method_id: REQUEST, version: 1, digest: 'sha256:' + 'b'.repeat(64) }],
      select_when: '核验',
      required_when: '始终',
      on_failure: 'fail',
    })
    const graph = {
      kind: 'orchestration',
      instructions: '独立执行并返回两份结果',
      max_depth: 2,
      max_steps: 2,
      max_expansions: 3,
      max_replans: 0,
      steps: [step('first', 'receipt'), step('independent', 'summary')],
      exports: {
        receipt: { step: 'first', output: 'receipt', always_present: true },
        summary: { step: 'independent', output: 'summary', always_present: true },
      },
    }
    fireEvent.change(field, { target: { value: JSON.stringify(graph) } })
    fireEvent.click(screen.getByRole('button', { name: zh.studio.saveProcedure }))
    await waitFor(() =>
      expect(fetcher.mock.calls.filter(([, opts]) => opts?.method === 'PATCH')).toHaveLength(1),
    )
    const [, opts] = fetcher.mock.calls.find(([, opts]) => opts?.method === 'PATCH')!
    expect(JSON.parse(String(opts?.body))).toMatchObject({
      revision: 2,
      confirm_paths: ['element:procedure'],
      elements: { procedure: graph },
    })
  })

  it('keeps the directory read-only for resources and points to the one center', async () => {
    vi.spyOn(formalApi, 'listFormalMethods').mockResolvedValue([])
    const resources = vi.spyOn(formalApi, 'toolResources')
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        app: 'knowlab',
        targets: { knowbench: { web_base_url: 'https://bench.example.test' } },
      }),
    )
    renderWith(<MethodDirectory csrfToken={CSRF} />)
    const center = await screen.findByRole('link', { name: zh.methodDirectory.manageSources })
    expect(center).toHaveAttribute(
      'href',
      'https://bench.example.test/zh-CN/workbench/methods?from=knowlab',
    )
    expect(screen.queryByRole('button', { name: '实现来源' })).toBeNull()
    expect(screen.queryByText('内联登记脚本或指令源')).toBeNull()
    expect(resources).not.toHaveBeenCalled()
    expect(fetcher.mock.calls.every(([url]) => String(url).endsWith('/cross-app/links'))).toBe(true)
  })

  it.each([
    'cloud_browser',
    'file_manifest',
    'local_browser',
    'local_desktop',
    'local_manifest',
  ] as const)(
    'references %s without a connection and stops on changed conditions',
    async (mode) => {
      const location =
        mode === 'file_manifest'
          ? 'cloud_browser'
          : mode === 'local_manifest'
            ? 'local_desktop'
            : mode
      const manifest = {
        kind: 'file_manifest',
        version_label: '文件版本',
        bytes_label: '字节数',
        sha256_label: 'SHA-256',
      } as const
      const listing = { ...manifest, path: '/export' }
      const fields = {
        action: 'read_once',
        input_label: '编号',
        submit_label: '核对',
        result_heading: '订单',
        result_label: '签收日期',
        sends: 'order',
        returns: 'received',
        format: 'date',
      } as const
      const source = {
        kind: 'mcp',
        entry: 'lookup',
        source: 'https://orders.example.test/orders',
        version: '2',
        digest: 'sha256:' + 'a'.repeat(64),
        license_basis: 'reviewed',
        asset_id: null,
        asset_revision: null,
        ...(location === 'cloud_browser'
          ? {
              browser: {
                ...fields,
                location,
                result_path: '/detail',
                parameter: 'id',
                ...(mode === 'file_manifest'
                  ? {
                      format: listing,
                      result_label: '发货明细',
                    }
                  : {}),
              },
            }
          : {
              local: {
                ...fields,
                ...(mode === 'local_manifest'
                  ? { format: manifest, result_label: '发货明细' }
                  : {}),
                policy_digest: 'a'.repeat(64),
                echo_label: 'Reference',
                ...(location === 'local_desktop'
                  ? { location, image: 'Delivery.exe', version: '1.2.3' }
                  : { location, site: 'https://orders.example.test/search' }),
              },
            }),
      } as const
      const detail: draftApi.MethodDraftDetail = {
        method_id: REQUEST,
        request_id: null,
        workdraft_id: REQUEST,
        revision: 1,
        draft_contract: {
          archetype_id: 'S1',
          method_kind: 'tool',
          title: '查订单',
          purpose: '核对签收日期',
          applies_when: [],
          excludes: [],
          expected_deliverables: [],
          validation_rules: [],
        },
        projection: {
          public_inputs: [],
          what_to_return: [],
          missing_promise_sources: [],
          unconfirmed_paths: [],
          ready_to_freeze: false,
        },
        public_contract: null,
        definition_digest: null,
        source: null,
        allowed_callers: ['host'],
        feedback: [],
        provenance_verified: true,
        provenance_issues: [],
      }
      vi.spyOn(draftApi, 'fetchSlotVocabulary').mockResolvedValue({
        vocab_version: '1',
        domains: [],
        presets: [],
        archetypes: ['S1'],
      })
      vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(detail)
      const choices = vi.spyOn(formalApi, 'toolResources').mockResolvedValue({
        items: [source],
        labels: [{ title: '签收查询说明', purpose: '只作展示', category: '邮件' }],
      })
      const patch = vi
        .spyOn(draftApi, 'patchMethodDraft')
        .mockResolvedValue({ ...detail, revision: 2, source })
      renderWith(
        <MethodStudioEditor actorId={REQUEST} methodId={REQUEST} resume={{}} csrfToken={CSRF} />,
      )
      fireEvent.click(await screen.findByRole('tab', { name: '2. ' + zh.studio.steps.procedure }))
      const option = await screen.findByRole('option', { name: /orders.example.test/ })
      expect(screen.queryByText(zh.studio.licensePendingHint)).toBeNull()
      expect(option).toHaveTextContent('签收查询说明')
      expect((option as HTMLOptionElement).value).not.toContain('只作展示')
      fireEvent.change(screen.getByLabelText(zh.studio.selectBoundSource), {
        target: { value: option.getAttribute('value') },
      })
      const scope = screen.getByRole('region', {
        name:
          location === 'cloud_browser'
            ? zh.studio.browserLookup
            : location === 'local_browser'
              ? zh.studio.localPage
              : zh.studio.localApp,
      })
      expect(scope).toHaveTextContent('received')
      if (mode === 'local_manifest') expect(scope).toHaveTextContent('在已放行的窗口按')
      if (mode === 'file_manifest') expect(scope).toHaveTextContent('核对同站 /export')
      expect(scope).toHaveTextContent(
        location === 'cloud_browser'
          ? '/detail'
          : location === 'local_browser'
            ? '/search'
            : 'Delivery.exe',
      )
      const save = screen.getByRole('button', { name: zh.studio.saveProcedure })
      expect(save).toBeEnabled()
      const refresh = screen.getByRole('button', { name: zh.studio.refreshSources })
      choices.mockResolvedValue({
        items: [source],
        labels: [{ title: '新的显示名', purpose: '不改绑定', category: '' }],
      })
      fireEvent.click(refresh)
      expect(await screen.findByRole('option', { name: /新的显示名/ })).toBeVisible()
      expect(save).toBeEnabled()
      expect(patch).not.toHaveBeenCalled()
      choices.mockResolvedValue({
        items: [
          'browser' in source
            ? {
                ...source,
                browser: {
                  ...source.browser,
                  ...(mode === 'file_manifest'
                    ? {
                        format: {
                          ...listing,
                          path: '/changed',
                        },
                      }
                    : { result_path: '/changed' }),
                },
              }
            : { ...source, local: { ...source.local, policy_digest: 'b'.repeat(64) } },
        ],
        labels: [null],
      })
      fireEvent.click(refresh)
      expect(await screen.findByText(/lookup v2/)).toBeVisible()
      expect(save).toBeDisabled()
      choices.mockResolvedValue({
        items: [{ ...source, license_basis: 'pending' }],
        labels: [null],
      })
      fireEvent.click(refresh)
      expect(await screen.findByText(zh.studio.licensePendingHint)).toBeVisible()
      expect(screen.getByRole('option', { name: /来源许可待核/ })).toBeDisabled()
      expect(save).toBeDisabled()
      expect(patch).not.toHaveBeenCalled()
    },
  )

  function programFixture() {
    const source = {
      kind: 'registered_script',
      source: REQUEST,
      entry: 'days.py',
      version: '2',
      digest: 'sha256:' + 'e'.repeat(64),
      license_basis: 'owner',
      asset_id: null,
      asset_revision: null,
    } as const
    const detail: draftApi.MethodDraftDetail = {
      method_id: REQUEST,
      request_id: null,
      workdraft_id: REQUEST,
      revision: 1,
      draft_contract: {
        archetype_id: 'S1',
        method_kind: 'tool',
        title: '日期差',
        purpose: '计算间隔',
        applies_when: [],
        excludes: [],
        expected_deliverables: [],
        validation_rules: [],
      },
      projection: {
        public_inputs: [],
        what_to_return: [],
        unconfirmed_paths: [],
        missing_promise_sources: [],
        ready_to_freeze: false,
      },
      public_contract: null,
      definition_digest: null,
      source: null,
      allowed_callers: ['host'],
      feedback: [],
      provenance_verified: true,
      provenance_issues: [],
    }
    const slot = {
      description: '日期',
      required: true,
      schema: { type: 'string', format: 'date' },
      meaning: {},
      on_missing: 'fail',
    }
    const program = toolProgramSchema.parse({
      caller_limit: null,
      name: '相隔天数',
      purpose: '计算两个日期的天数差',
      program_access: programAccess(['end_date', 'start_date'], '计算两个日期的天数差'),
      source_id: REQUEST,
      version: 2,
      digest: source.digest,
      entry: source.entry,
      contract_digest: 'sha256:' + '1'.repeat(64),
      kind: 'cli',
      python: '3.13',
      dependencies: [],
      input_schema: {},
      output_schema: {},
      suggested: {
        inputs: { start_date: slot, end_date: slot },
        outputs: { days: { ...slot, description: '天数', schema: { type: 'integer' } } },
      },
    })
    vi.spyOn(draftApi, 'fetchSlotVocabulary').mockResolvedValue({
      vocab_version: '1',
      domains: [],
      presets: [],
      archetypes: ['S1'],
    })
    return { source, detail, program }
  }

  it('requires the exact proposed program and a separate author decision', async () => {
    const { program, source } = programFixture()
    const { source_id, version, digest, contract_digest, entry } = program
    const review = {
      grant_id: REQUEST,
      deadline: '2026-12-22T00:00:00Z',
      request_version: 1,
      revision: 4,
      previous: REQUEST,
      open: true,
      candidate: { source_id, version, digest, contract_digest, entry },
      proposal: {
        id: REQUEST,
        state: 'pending',
        reason: 'Check split orders',
        proposed_at: '2026-12-21T00:00:00Z',
      },
    }
    const call = vi.spyOn(http, 'requestJson').mockResolvedValue({ contract_version: 1, review })
    const onAccept = vi.fn()
    const props = {
      methodId: REQUEST,
      revision: 4,
      original: { ...source, version: '1' },
      program,
      csrfToken: CSRF,
      canAccept: true,
      saving: false,
      onAccept,
    }
    const mismatch = renderWith(
      <ProgramProposal {...props} program={{ ...program, digest: 'sha256:' + '0'.repeat(64) }} />,
    )
    expect(await screen.findByRole('button', { name: '采纳 v2 并保存③' })).toBeDisabled()
    mismatch.unmount()
    const other = renderWith(
      <ProgramProposal {...props} program={{ ...program, entry: 'function:other' }} />,
    )
    expect(await screen.findByRole('button', { name: '采纳 v2 并保存③' })).toBeDisabled()
    other.unmount()
    renderWith(<ProgramProposal {...props} />)
    const button = await screen.findByRole('button', { name: '采纳 v2 并保存③' })
    expect(onAccept).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(onAccept).toHaveBeenCalledWith(REQUEST)
    expect(call.mock.calls.every((a) => a[1] === undefined)).toBe(true)
  })

  it.each([
    ['1', false],
    ['2', false],
    ['1', true],
  ] as const)(
    'checks revision %s and asks before previewing ambiguous entries (%s)',
    async (revision, multiple) => {
      const { source, detail, program } = programFixture()
      const original = { ...source, version: '1', digest: 'sha256:' + 'b'.repeat(64) }
      const inputs = program.suggested!.inputs
      const old = {
        ...detail,
        source: original,
        draft_contract: {
          ...detail.draft_contract,
          access_ceiling: [program.program_access],
          procedure: {
            kind: 'direct',
            ...program.suggested,
            inputs: { ...inputs, start_date: { ...inputs.start_date, schema: { type: 'string' } } },
            implementation: { ...original, requirement_ids: ['program-execute'] },
            ai_role: 'executor',
            max_model_turns: 1,
            program_extraction: { anchors: { start_date: '起算', end_date: '截止日' } },
            instructions: '复核',
            stop_conditions: ['缺证'],
          },
        },
      }
      vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(old)
      const save = vi.spyOn(draftApi, 'patchMethodDraft')
      vi.spyOn(formalApi, 'toolResources').mockResolvedValue({
        items: multiple
          ? [source, { ...source, entry: 'function:other' }, original]
          : [source, original],
        labels: multiple ? [null, null, null] : [null, null],
      })
      const samples = vi.spyOn(formalApi, 'loadToolSamples').mockReturnValue(async (query) => ({
        query,
        baseline: null,
        candidate: null,
        same_inputs: null,
        same_environment: null,
        same_expectations: null,
        same_outputs: null,
      }))
      vi.spyOn(formalApi, 'toolProgram').mockImplementation(async (_id, _rev, pin) => ({
        ...program,
        version: Number(pin.version),
        digest: pin.digest,
        suggested:
          pin.version === '1'
            ? { ...program.suggested!, inputs: old.draft_contract.procedure.inputs }
            : program.suggested,
      }))
      const resume = { program: REQUEST, bound: '1', candidate: '2', draft_revision: revision }
      renderWith(
        <MethodStudioEditor
          actorId={REQUEST}
          methodId={REQUEST}
          resume={resume}
          csrfToken={CSRF}
        />,
      )
      const t = zh.studio
      if (multiple) {
        expect(await screen.findByText(t.chooseEntry)).toBeVisible()
        expect(await screen.findByText(program.name + ' · v1')).toBeVisible()
        expect(screen.queryByText(program.name + ' · v2')).toBeNull()
        expect(screen.getByRole('button', { name: /function:other/ })).toBeEnabled()
      } else if (revision === '1') {
        expect(await screen.findByText(program.name + ' · v2')).toBeVisible()
        expect(screen.getByRole('button', { name: t.saveProcedure })).toBeDisabled()
        fireEvent.click(screen.getByRole('button', { name: t.leavePreview }))
      } else {
        expect(await screen.findByText(t.programLinkChanged)).toBeVisible()
        expect(screen.queryByRole('button', { name: t.leavePreview })).toBeNull()
      }
      expect(await screen.findByText(program.name + ' · v1')).toBeVisible()
      expect(screen.getByLabelText(zh.programExecutor.choose)).toHaveValue('codex')
      fireEvent.click(
        screen.getByRole('button', {
          name: t.newerProgram.replace('{version}', '2') + (multiple ? ' · ' + source.entry : ''),
        }),
      )
      const apply = await screen.findByRole('button', { name: t.programReview.apply })
      expect(samples).toHaveBeenCalledWith(old.method_id, old.revision)
      expect(await screen.findByText(/需要两次已完成的试跑/)).toBeVisible()
      expect(apply).toBeDisabled()
      expect(
        screen.getByText(t.programReview.keepLabels.replace('{names}', 'end_date')),
      ).toBeVisible()
      fireEvent.click(
        screen.getByRole('checkbox', {
          name: t.programReview.reviewLabels.replace('{names}', 'start_date'),
        }),
      )
      fireEvent.click(apply)
      expect(screen.getByLabelText(zh.programExecutor.choose)).toHaveValue('codex')
      expect(screen.getByLabelText('end_date 在原文中的标签')).toHaveValue('截止日')
      expect(screen.getByLabelText('从原文提取 start_date')).not.toBeChecked()
      expect(screen.getByRole('button', { name: t.saveProcedure })).toBeEnabled()
      expect(save).not.toHaveBeenCalled()
    },
  )

  it('counts one recommended version across distinct entries and rejects inconsistent pins', () => {
    const { source, program } = programFixture()
    const first = { ...source, entry: 'cli' }
    const second = { ...source, entry: 'function:run' }
    const label = { title: program.name, purpose: program.purpose, category: '', recommended: true }
    const parse = (next: unknown, flag = true) =>
      formalSourcesSchema.safeParse({
        items: [first, next],
        labels: [label, { ...label, recommended: flag }],
      }).success
    expect(parse(second)).toBe(true)
    expect(parse(first)).toBe(false)
    expect(parse(second, false)).toBe(false)
    expect(parse({ ...second, version: '3' })).toBe(false)
    expect(parse({ ...second, version: '3' }, false)).toBe(true)
    expect(parse({ ...second, digest: 'sha256:' + 'b'.repeat(64) })).toBe(false)
  })

  it('explains and filters choices locally while preserving the selected operation and instructions', async () => {
    const { source, detail, program } = programFixture()
    const operation = { ...source, kind: 'mcp', source: 'mail', entry: 'receipt' } as const
    const skill = {
      ...source,
      kind: 'skill_instruction',
      source: 'checks',
      entry: 'SKILL.md',
    } as const
    const blocked = { ...source, version: '3', license_basis: 'pending' }
    const items = [operation, skill, source, blocked]
    vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(detail)
    const catalog = formalSourcesSchema.parse({
      items,
      labels: [
        { title: '查询回执', purpose: '核对签收日期', category: '邮件' },
        { title: '团队核对', purpose: '附上出处', category: '' },
        { title: program.name, purpose: program.purpose, category: '', recommended: true },
        { title: '尚待许可', purpose: program.purpose, category: '', recommended: false },
      ],
    })
    const choices = vi.spyOn(formalApi, 'toolResources').mockResolvedValue(catalog)
    for (const label of [
      null,
      { ...catalog.labels[1], recommended: true },
      { ...catalog.labels[1], content: 'private' },
    ]) {
      expect(formalSourcesSchema.safeParse({ items: [skill], labels: [label] }).success).toBe(false)
    }
    const save = vi.spyOn(draftApi, 'patchMethodDraft')
    const read = vi.spyOn(formalApi, 'toolProgram').mockResolvedValue(program)
    renderWith(<MethodStudioEditor actorId={REQUEST} methodId={REQUEST} csrfToken={CSRF} />)
    const t = zh.studio
    fireEvent.click(await screen.findByRole('tab', { name: '2. ' + t.steps.procedure }))
    const select = await screen.findByLabelText(t.selectBoundSource)
    await screen.findByRole('option', { name: /查询回执/ })
    fireEvent.change(select, { target: { value: JSON.stringify(catalog.items[0]) } })
    const instructions = screen.getByLabelText(t.resourceInstructions)
    fireEvent.change(instructions, { target: { value: '只看当前订单' } })
    expect(screen.getByText(t.operationDuty)).toBeVisible()
    fireEvent.click(screen.getByText(t.sourceHelp.question))
    expect(screen.getByText(t.sourceHelp.examples.dates)).toBeVisible()
    for (const key of ['skill', 'program', 'mcp', 'all'] as const) {
      const filter = screen.getByRole('button', { name: t.sourceHelp.filters[key] })
      fireEvent.click(filter)
      expect(filter).toHaveAttribute('aria-pressed', 'true')
      const version = screen.queryByRole('option', { name: /团队核对.*SKILL.md/ })
      const offered = screen.queryByRole('option', { name: /相隔天数/ })
      if (key === 'skill' || key === 'all') expect(version).toBeInTheDocument()
      else expect(version).toBeNull()
      if (key === 'program' || key === 'all') {
        expect(offered).toHaveTextContent(t.recommendedVersion)
        expect(screen.getByRole('option', { name: /尚待许可/ })).toBeDisabled()
      } else expect(offered).toBeNull()
      expect(select).toHaveValue(JSON.stringify(catalog.items[0]))
      expect(instructions).toHaveValue('只看当前订单')
    }
    expect(choices).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
  })

  it('identifies a licensed platform edition and keeps reference separate from execution', async () => {
    const { source, detail, program } = programFixture()
    const edition = {
      ...source,
      license_basis: 'operator-source-license:platform@1:sha256:' + 'd'.repeat(64),
    }
    vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(detail)
    vi.spyOn(formalApi, 'toolResources').mockResolvedValue({
      items: [edition],
      labels: [{ title: program.name, purpose: program.purpose, category: '', recommended: false }],
    })
    const read = vi.spyOn(formalApi, 'toolProgram').mockResolvedValue(program)
    const save = vi.spyOn(draftApi, 'patchMethodDraft')
    renderWith(
      <MethodStudioEditor actorId={REQUEST} methodId={REQUEST} resume={{}} csrfToken={CSRF} />,
    )
    fireEvent.click(await screen.findByRole('tab', { name: '2. ' + zh.studio.steps.procedure }))
    await screen.findByRole('option', { name: /平台提供.*相隔天数/ })
    fireEvent.change(screen.getByLabelText(zh.studio.selectBoundSource), {
      target: { value: JSON.stringify(edition) },
    })
    expect(await screen.findByText(zh.studio.platformReference)).toBeVisible()
    expect(read).toHaveBeenCalledWith(REQUEST, 1, edition)
    expect(save).not.toHaveBeenCalled()
  })

  it.each([
    ['runtime', null],
    ['codex', null],
    ['runtime', 'runtime'],
    ['codex', 'codex'],
  ] as const)(
    'reviews %s program fields with caller limit %s and blocks save after withdrawal',
    async (mode, caller_limit) => {
      const { source, detail, program: version } = programFixture()
      const program = { ...version, caller_limit }
      vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(detail)
      const resources = vi.spyOn(formalApi, 'toolResources').mockResolvedValue({
        items: [source],
        labels: [
          { title: program.name, purpose: program.purpose, category: '', recommended: true },
        ],
      })
      const read = vi.spyOn(formalApi, 'toolProgram').mockResolvedValue(program)
      const save = vi
        .spyOn(draftApi, 'patchMethodDraft')
        .mockResolvedValue({ ...detail, source, revision: 2 })
      renderWith(
        <MethodStudioEditor actorId={REQUEST} methodId={REQUEST} resume={{}} csrfToken={CSRF} />,
      )
      fireEvent.click(await screen.findByRole('tab', { name: '2. ' + zh.studio.steps.procedure }))
      await screen.findByRole('option', { name: /当前推荐.*相隔天数/ })
      fireEvent.change(screen.getByLabelText(zh.studio.selectBoundSource), {
        target: { value: JSON.stringify(source) },
      })
      const apply = await screen.findByRole('button', { name: zh.studio.programReview.apply })
      expect(
        formalSourcesSchema.safeParse({
          items: [{ ...source, kind: 'registered_instruction' }],
          labels: [null],
        }).success,
      ).toBe(false)
      expect(read).toHaveBeenCalledWith(REQUEST, 1, source)
      expect(screen.getByText('start_date')).toBeVisible()
      expect(screen.getByText(/sandbox\.example\.test/)).toBeVisible()
      expect(screen.getByText(zh.programExecutor.separate)).toBeVisible()
      const submit = screen.getByRole('button', { name: zh.studio.saveProcedure })
      expect(submit).toBeDisabled()
      fireEvent.click(apply)
      expect(save).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: zh.studio.addToolInputSlot })).toBeNull()
      const choice = screen.getByLabelText(zh.programExecutor.choose)
      expect(choice).toHaveValue(caller_limit === 'codex' ? '' : 'runtime')
      if (caller_limit === 'codex') {
        expect(submit).toBeDisabled()
        expect(screen.getByText(zh.programExecutor.priorRuntime)).toBeVisible()
        expect(screen.getByRole('option', { name: zh.programExecutor.runtime })).toBeDisabled()
      }
      if (caller_limit === 'runtime')
        expect(screen.getByRole('option', { name: zh.programExecutor.codex })).toBeDisabled()
      if (mode === 'codex') {
        fireEvent.change(choice, { target: { value: 'codex' } })
        expect(submit).toBeDisabled()
        fireEvent.click(screen.getByLabelText('从原文提取 end_date'))
        expect(submit).toBeDisabled()
        fireEvent.change(screen.getByLabelText('end_date 在原文中的标签'), {
          target: { value: '截止日' },
        })
        expect(screen.getByText('锁定的输入包括 start_date')).toBeVisible()
        expect(submit).toBeEnabled()
      }
      fireEvent.click(submit)
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith(
          REQUEST,
          expect.objectContaining({
            program_contract_digest: program.contract_digest,
            program_access: program.program_access,
            elements: {
              procedure: expect.objectContaining({
                ...program.suggested,
                ...(mode === 'codex'
                  ? {
                      ai_role: 'executor',
                      max_model_turns: 1,
                      program_extraction: { anchors: { end_date: '截止日' } },
                    }
                  : { ai_role: 'not_required', max_model_turns: 0 }),
              }),
            },
          }),
          CSRF,
        ),
      )
      await waitFor(() => expect(read).toHaveBeenCalledWith(REQUEST, 2, source))
      const refresh = screen.getByRole('button', { name: zh.studio.refreshSources })
      await waitFor(() => expect(refresh).toBeEnabled())
      resources.mockResolvedValue({ items: [], labels: [] })
      fireEvent.click(refresh)
      expect(await screen.findByText(/days.py v2/)).toBeVisible()
      expect(submit).toBeDisabled()
      expect(save).toHaveBeenCalledTimes(1)
    },
  )

  it('edits pure-tool SlotSourcePolicy and spawns / rebinds invocation variants on Freeze tab', async () => {
    const allowedProducerId = '00000000-0000-4000-8000-000000000099'
    const variantDraftId = '00000000-0000-4000-8000-000000000088'
    const toolDetail: draftApi.MethodDraftDetail = {
      method_id: REQUEST,
      request_id: REQUEST,
      workdraft_id: REQUEST,
      revision: 1,
      draft_contract: {
        archetype_id: 'S1',
        method_kind: 'tool',
        title: '资产负债表平表核验 Q01',
        purpose: '核验资产总计与负债权益合计差额',
        access_ceiling: [programAccess(['rows'], '核对差额')],
        applies_when: ['提供报表行'],
        excludes: [],
        expected_deliverables: [
          {
            promise_id: 'receipt',
            summary: '核验回执',
            expected_domain_id: 'audit.check_receipt',
            expected_schema: { type: 'object' },
            delivery_mode: 'always',
          },
        ],
        procedure: {
          kind: 'direct',
          instructions: '计算差额',
          stop_conditions: ['输入不合法'],
          human_role: 'not_required',
          ai_role: 'not_required',
          max_model_turns: 0,
          implementation: {
            kind: 'registered_script',
            source: REQUEST,
            version: '1',
            digest: 'sha256:' + 'a'.repeat(64),
            entry: 'q01.py',
            requirement_ids: ['program-execute'],
          },
          inputs: {
            rows: {
              description: '标准化报表行',
              schema: { type: 'array' },
              required: true,
              meaning: { domain_id: 'fin.statement.row', vocab_version: '1' },
              on_missing: 'fail',
            },
          },
          outputs: {
            receipt: {
              description: '核验回执',
              schema: { type: 'object' },
              required: true,
              meaning: { domain_id: 'audit.check_receipt', vocab_version: '1' },
              on_missing: 'fail',
            },
          },
        },
        validation_rules: [],
      },
      projection: {
        public_inputs: [
          {
            name: 'rows',
            description: '标准化报表行',
            required: true,
            domain_id: 'fin.statement.row',
            schema_type: 'array',
            source_policy_mode: 'pinned_material_lineage',
          },
        ],
        what_to_return: [
          {
            name: 'receipt',
            description: '核验回执',
            required: true,
            domain_id: 'audit.check_receipt',
            schema_type: 'object',
            source_policy_mode: undefined,
          },
        ],
        missing_promise_sources: [],
        unconfirmed_paths: [],
        ready_to_freeze: true,
      },
      public_contract: null,
      definition_digest: 'sha256:' + 'c'.repeat(64),
      source: {
        kind: 'registered_script',
        source: REQUEST,
        version: '1',
        digest: 'sha256:' + 'a'.repeat(64),
        entry: 'q01.py',
        asset_id: null,
        asset_revision: null,
        license_basis: 'owner',
      },
      allowed_callers: ['host'],
      feedback: [],
      provenance_verified: true,
      provenance_issues: [],
    }

    vi.spyOn(draftApi, 'fetchSlotVocabulary').mockResolvedValue({
      vocab_version: '1',
      domains: [
        { domain_id: 'fin.statement.row', label: '财务报表行' },
        { domain_id: 'audit.check_receipt', label: '核验回执' },
      ],
      presets: ['tabular_rows'],
      archetypes: ['S1'],
    })
    vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(toolDetail)
    const resources = vi
      .spyOn(formalApi, 'toolResources')
      .mockResolvedValue({ items: [toolDetail.source!], labels: [null] })
    const program = toolProgramSchema.parse({
      caller_limit: null,
      name: '平表核验',
      purpose: '核对差额',
      program_access: programAccess(['rows'], '核对差额'),
      source_id: REQUEST,
      version: 1,
      digest: toolDetail.source!.digest,
      entry: 'q01.py',
      contract_digest: 'sha256:' + '2'.repeat(64),
      kind: 'script_file',
      python: '3.13',
      dependencies: [],
      input_schema: {},
      output_schema: {},
      suggested: (({ inputs, outputs }) => ({ inputs, outputs }))(
        toolDetail.draft_contract.procedure as { inputs: unknown; outputs: unknown },
      ),
    })
    vi.spyOn(formalApi, 'toolProgram').mockResolvedValue(program)
    vi.spyOn(draftApi, 'listMethodVariants').mockResolvedValue({
      method_id: REQUEST,
      frozen_variants: [],
      draft_variants: [],
    })
    const patchSpy = vi.spyOn(draftApi, 'patchMethodDraft').mockResolvedValue({
      ...toolDetail,
      revision: 2,
    })
    const createVarSpy = vi.spyOn(draftApi, 'createMethodVariantDraft').mockResolvedValue({
      ...toolDetail,
      method_id: variantDraftId,
    })
    const rebindSpy = vi.spyOn(draftApi, 'rebindMethodVariants').mockResolvedValue({
      parent_reference: {
        method_id: REQUEST,
        version: 2,
        digest: 'sha256:' + 'c'.repeat(64),
      },
      from_version: 1,
      rebound: [
        {
          ...toolDetail,
          method_id: variantDraftId,
          next_version: 2,
          variant: {
            variant_of: {
              method_id: REQUEST,
              version: 2,
              digest: 'sha256:' + 'c'.repeat(64),
            },
            variant_kind: 'supply',
            label: '从授权财报取数核验',
          },
        },
      ],
      skipped: [],
    })
    const pushSpy = vi.spyOn(router, 'push')

    renderWith(
      <MethodStudioEditor
        actorId={REQUEST}
        methodId={REQUEST}
        resume={{ version: '2' }}
        csrfToken={CSRF}
      />,
    )
    expect(await screen.findByText(/rows\(财务报表行\)\[受管资料溯源\]/)).toBeVisible()

    // Step 2: Edit SlotSourcePolicy on pure tool input slot `rows`
    fireEvent.click(screen.getByRole('tab', { name: '2. ' + zh.studio.steps.procedure }))
    await waitFor(() => expect(resources).toHaveBeenCalledWith(REQUEST, toolDetail.revision))
    expect(screen.queryByText('内联新建脚本/指令源')).toBeNull()
    const refresh = screen.getByRole('button', { name: zh.studio.refreshSources })
    await waitFor(() => expect(refresh).toBeEnabled())
    fireEvent.click(refresh)
    await waitFor(() => expect(resources).toHaveBeenCalledTimes(2))
    const modeSelect = await screen.findByLabelText(`${zh.studio.sourcePolicyMode} (rows)`)
    fireEvent.change(modeSelect, { target: { value: 'pinned_material_lineage' } })
    const allowInput = await screen.findByLabelText(`${zh.studio.allowedMethodIds} (rows)`)
    fireEvent.change(allowInput, { target: { value: allowedProducerId } })
    const save = screen.getByRole('button', { name: zh.studio.saveProcedure })
    await waitFor(() => expect(save).toBeEnabled())
    fireEvent.click(save)

    await waitFor(() =>
      expect(patchSpy).toHaveBeenCalledWith(
        REQUEST,
        {
          revision: toolDetail.revision,
          program_contract_digest: program.contract_digest,
          program_access: program.program_access,
          confirm_paths: [],
          elements: {
            procedure: expect.objectContaining({
              inputs: expect.objectContaining({
                rows: expect.objectContaining({
                  source_policy: {
                    mode: 'pinned_material_lineage',
                    allowed_method_ids: [allowedProducerId],
                  },
                }),
              }),
            }),
          },
        },
        CSRF,
      ),
    )

    // Step 4: Spawn supply variant & trigger one-click rebind for v2
    fireEvent.click(screen.getByRole('tab', { name: '4. ' + zh.studio.steps.freeze }))
    expect(await screen.findByText(zh.studio.variantsPanelTitle)).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', {
        name: zh.studio.rebindVariantsAction.replace('{version}', '2'),
      }),
    )
    await waitFor(() => expect(rebindSpy).toHaveBeenCalledWith(REQUEST, 2, {}, CSRF))
    expect(await screen.findByText(/从授权财报取数核验/)).toBeVisible()

    fireEvent.change(screen.getByLabelText(zh.studio.variantKindLabel), {
      target: { value: 'supply' },
    })
    const sampleRecipe = {
      supply_steps: [
        {
          step_id: 'read_doc',
          provider: {
            method_id: allowedProducerId,
            version: 1,
            digest: 'sha256:' + 'd'.repeat(64),
          },
        },
      ],
      slot_map: { rows: { step_id: 'read_doc', output: 'rows' } },
    }
    fireEvent.change(screen.getByLabelText(zh.studio.variantRecipeInput), {
      target: { value: JSON.stringify(sampleRecipe) },
    })
    fireEvent.click(screen.getByRole('button', { name: zh.studio.createVariantAction }))
    await waitFor(() =>
      expect(createVarSpy).toHaveBeenCalledWith(
        REQUEST,
        expect.objectContaining({
          parent_version: 2,
          variant_kind: 'supply',
          supply_recipe: sampleRecipe,
        }),
        CSRF,
      ),
    )
    expect(pushSpy).toHaveBeenCalledWith(`/studio/${variantDraftId}`)
  })

  it('injects shared upstream supply steps across M02 steps and surfaces unauthorized private supply alert', async () => {
    const q01Id = '00000000-0000-4000-8000-000000000051'
    const q02Id = '00000000-0000-4000-8000-000000000052'
    const m02Detail: draftApi.MethodDraftDetail = {
      method_id: REQUEST,
      request_id: REQUEST,
      workdraft_id: REQUEST,
      revision: 3,
      draft_contract: {
        archetype_id: 'S1',
        method_kind: 'expert',
        title: '三表联合核验 M02',
        purpose: '一次取数供 Q01 与 Q02 共用',
        applies_when: ['提供财报'],
        excludes: [],
        expected_deliverables: [],
        validation_rules: [],
        procedure: {
          kind: 'orchestration',
          instructions: '联合核验',
          steps: [
            {
              id: 'q01',
              candidates: [{ method_id: q01Id, version: 1, digest: 'sha256:' + '1'.repeat(64) }],
              select_when: '始终',
              required_when: '始终',
              always_required: true,
              depends_on: [],
              inputs: {},
              outputs: {},
              on_failure: 'fail',
            },
            {
              id: 'q02',
              candidates: [{ method_id: q02Id, version: 1, digest: 'sha256:' + '2'.repeat(64) }],
              select_when: '始终',
              required_when: '始终',
              always_required: true,
              depends_on: [],
              inputs: {},
              outputs: {},
              on_failure: 'fail',
            },
          ],
          exports: {},
          max_depth: 3,
          max_expansions: 8,
          max_steps: 8,
          max_replans: 0,
        },
      },
      projection: {
        public_inputs: [],
        what_to_return: [],
        missing_promise_sources: [],
        unconfirmed_paths: [],
        ready_to_freeze: false,
      },
      public_contract: null,
      definition_digest: null,
      source: null,
      allowed_callers: ['host'],
      feedback: [],
      provenance_verified: true,
      provenance_issues: [],
    }

    vi.spyOn(draftApi, 'fetchSlotVocabulary').mockResolvedValue({
      vocab_version: '1',
      domains: [],
      presets: [],
      archetypes: ['S1'],
    })
    vi.spyOn(draftApi, 'fetchMethodDraft').mockResolvedValue(m02Detail)
    const resources = vi
      .spyOn(formalApi, 'toolResources')
      .mockResolvedValue({ items: [], labels: [] })
    vi.spyOn(draftApi, 'listMethodVariants').mockResolvedValue({
      method_id: q01Id,
      frozen_variants: [],
      draft_variants: [],
    })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ incubations: [] }))

    const { ApiClientError } = await import('@/lib/common/api-client')
    const injectSpy = vi
      .spyOn(draftApi, 'injectSharedSupply')
      .mockRejectedValueOnce(
        new ApiClientError(400, {
          code: 'supply_provider_unauthorized',
          message_key: 'studio.supplyProviderUnauthorized',
          retryable: false,
          correlation_id: REQUEST,
        }),
      )
      .mockResolvedValueOnce({ ...m02Detail, revision: 4 })

    renderWith(<MethodStudioEditor actorId={REQUEST} methodId={REQUEST} csrfToken={CSRF} />)
    fireEvent.click(await screen.findByRole('tab', { name: '2. ' + zh.studio.steps.procedure }))
    expect(await screen.findByText(zh.studio.sharedSupplyTitle)).toBeVisible()
    expect(resources).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'q01' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'q02' }))
    const recipe = {
      supply_steps: [
        {
          step_id: 'read_doc',
          provider: { method_id: q01Id, version: 1, digest: 'sha256:' + '3'.repeat(64) },
        },
      ],
      slot_map: { rows: { step_id: 'read_doc', output: 'rows' } },
    }
    fireEvent.change(screen.getByLabelText(zh.studio.sharedSupplyRecipeJson), {
      target: { value: JSON.stringify(recipe) },
    })
    fireEvent.click(screen.getByRole('button', { name: zh.studio.applySharedSupply }))

    expect(await screen.findByText(zh.studio.supplyProviderUnauthorized)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: zh.studio.applySharedSupply }))
    await waitFor(() =>
      expect(injectSpy).toHaveBeenLastCalledWith(
        REQUEST,
        {
          revision: 3,
          target_step_ids: ['q01', 'q02'],
          supply_recipe: recipe,
          shared_prefix: 'shared_supply',
        },
        CSRF,
      ),
    )
  })
})

it.each([0, 1.5, 1000000])(
  'rejects invalid frozen version %s before sending the command',
  async (version) => {
    const transport = vi.spyOn(globalThis, 'fetch')
    try {
      await expect(
        formalApi.freezeFormalMethod(
          REQUEST,
          version,
          { request_id: REQUEST, revision: 1, run_id: REQUEST, visibility: 'private' },
          CSRF,
        ),
      ).rejects.toThrow()
      expect(transport).not.toHaveBeenCalled()
    } finally {
      transport.mockRestore()
    }
  },
)
