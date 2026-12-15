// The payment provider boundary. Everything provider-specific lives behind
// this interface. The fake provider below stands in for Selcom on biboh-test;
// the real Selcom adapter will implement the same interface.

export type CollectionState = "pending" | "completed" | "failed"

export interface CollectionInput {
  reference: string
  amount: number
  method: string
  phone: string | null
  buyerName: string
  buyerEmail: string
}

export interface StatusInput {
  reference: string
  amount: number
  createdAt: string
  now?: number
}

export interface StatusResult {
  state: CollectionState
  providerRef?: string
  reason?: string
}

export interface PaymentProvider {
  name: string
  createCollection(input: CollectionInput): Promise<{ state: "pending" }>
  getCollectionStatus(input: StatusInput): Promise<StatusResult>
}

export const PRODUCTION_REF = "dxqsawbhyhvxzicdjgdl"

/** The fake provider completes a payment this long after the deposit was created. */
export const FAKE_COMPLETE_AFTER_MS = 10_000

/**
 * Deterministic, stateless fake. Amounts whose last two digits are 13 are
 * declined, amounts ending in 99 never complete, everything else completes
 * after FAKE_COMPLETE_AFTER_MS. The provider reference is derived from the
 * deposit reference, so confirming twice always uses the same reference.
 */
export function fakeStatus(input: StatusInput): StatusResult {
  const tail = input.amount % 100
  if (tail === 13) return { state: "failed", reason: "fake provider: payment declined" }
  if (tail === 99) return { state: "pending" }
  const age = (input.now ?? Date.now()) - Date.parse(input.createdAt)
  if (Number.isNaN(age) || age < FAKE_COMPLETE_AFTER_MS) return { state: "pending" }
  return { state: "completed", providerRef: `FAKE-${input.reference}` }
}

export const fakeProvider: PaymentProvider = {
  name: "fake",
  async createCollection() {
    return { state: "pending" }
  },
  async getCollectionStatus(input) {
    return fakeStatus(input)
  },
}

export function getProvider(name: string | undefined | null): PaymentProvider {
  if (!name || name === "fake") return fakeProvider
  throw new Error("provider_not_configured")
}

/** The fake must never run against the production project. */
export function fakeAllowed(supabaseUrl: string): boolean {
  return !supabaseUrl.includes(PRODUCTION_REF)
}

/** Normalises a Tanzanian mobile number to 255XXXXXXXXX, or null when invalid. */
export function normalizeTzPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-().]/g, "")
  let digits: string | null = null
  if (/^\+255\d{9}$/.test(cleaned)) digits = cleaned.slice(1)
  else if (/^255\d{9}$/.test(cleaned)) digits = cleaned
  else if (/^0\d{9}$/.test(cleaned)) digits = `255${cleaned.slice(1)}`
  if (!digits) return null
  return /^255[67]\d{8}$/.test(digits) ? digits : null
}