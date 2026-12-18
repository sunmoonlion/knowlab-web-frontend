// Both author actions use the two-decimal CNY round contract.
export function validRoundBudget(amount: string) {
  return /^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(amount) && Number(amount) > 0
}
