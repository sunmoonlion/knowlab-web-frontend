// The target rechecks this version for the signed-in user before offering it.
export function formalVersion({
  method_id,
  version,
  digest,
}: {
  method_id: string
  version: number
  digest: string
}) {
  return { mode: 'expert', formal_method: JSON.stringify({ method_id, version, digest }) }
}
