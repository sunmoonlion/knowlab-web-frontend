import { z } from 'zod'
import { formalMethodRefSchema } from '@/contracts/formal-methods'
import { requestJson } from '@/lib/common/api-client'
import { KnowbotContractError } from './client'
import { parseFormalReply } from './formal-methods'

const copySchema = z
  .strictObject({
    reference: formalMethodRefSchema,
    title: z.string(),
    purpose: z.string(),
    method_kind: z.enum(['tool', 'expert']),
    created_at: z.iso.datetime({ offset: true }),
    next_version: z.int().positive(),
    program: z
      .strictObject({
        source_id: z.uuid(),
        version: z.int().positive(),
        digest: formalMethodRefSchema.shape.digest,
      })
      .nullable(),
    workdraft_id: z.uuid(),
    revision: z.int().nonnegative(),
    active: z.boolean(),
    same_program: z.boolean(),
  })
  .refine(
    (c) =>
      c.next_version > c.reference.version &&
      (!c.program || c.method_kind === 'tool') &&
      (!c.same_program || (c.active && c.program)),
  )
export type WorkingCopy = z.infer<typeof copySchema>

const path = (id: string, version: number) =>
  '/api/web/v1/method-units/' +
  encodeURIComponent(id) +
  '/formal-versions/' +
  version +
  '/working-copy'

export async function reviewWorkingCopy(method: string, version: number) {
  const result = parseFormalReply(copySchema, await requestJson(path(method, version)))
  if (result.reference.method_id !== method || result.reference.version !== version)
    throw new KnowbotContractError()
  return result
}

export async function startWorkingCopy(review: WorkingCopy, csrfToken: string) {
  if (review.active) throw new KnowbotContractError()
  const { method_id, version, digest } = review.reference
  const result = parseFormalReply(
    copySchema,
    await requestJson(path(method_id, version), {
      method: 'PUT',
      csrfToken,
      body: { digest, workdraft_id: review.workdraft_id, revision: review.revision },
    }),
  )
  if (
    !result.active ||
    result.revision !== review.revision + 1 ||
    result.reference.method_id !== method_id ||
    result.reference.version !== version ||
    result.reference.digest !== digest ||
    result.program?.source_id !== review.program?.source_id ||
    result.program?.version !== review.program?.version ||
    result.program?.digest !== review.program?.digest ||
    (!!result.program && !result.same_program)
  )
    throw new KnowbotContractError()
  return result
}
