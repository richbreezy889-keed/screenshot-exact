import { describe, expect, it } from "vitest"
import {
  FAKE_COMPLETE_AFTER_MS,
  PRODUCTION_REF,
  fakeAllowed,
  fakeStatus,
  getProvider,
  normalizeTzPhone,
} from "../../supabase/functions/_shared/provider"

const created = "2026-12-15T10:00:00.000Z"
const at = (ms: number) => Date.parse(created) + ms

describe("fake provider", () => {
  const base = { reference: "BD1234567890ABCDEF", createdAt: created }

  it("stays pending until the delay has passed, then completes", () => {
    expect(fakeStatus({ ...base, amount: 25_000, now: at(0) })).toEqual({ state: "pending" })
    expect(fakeStatus({ ...base, amount: 25_000, now: at(FAKE_COMPLETE_AFTER_MS - 1) })).toEqual({
      state: "pending",
    })
    const done = fakeStatus({ ...base, amount: 25_000, now: at(FAKE_COMPLETE_AFTER_MS) })
    expect(done.state).toBe("completed")
    expect(done.providerRef).toBe("FAKE-BD1234567890ABCDEF")
  })

  it("uses the same provider reference every time, so confirming twice is safe", () => {
    const a = fakeStatus({ ...base, amount: 25_000, now: at(20_000) })
    const b = fakeStatus({ ...base, amount: 25_000, now: at(90_000) })
    expect(a.providerRef).toBe(b.providerRef)
  })

  it("declines amounts ending in 13, straight away", () => {
    const r = fakeStatus({ ...base, amount: 10_013, now: at(0) })
    expect(r.state).toBe("failed")
    expect(r.reason).toBeTruthy()
  })

  it("never completes amounts ending in 99", () => {
    expect(fakeStatus({ ...base, amount: 10_099, now: at(10 * 60_000) })).toEqual({
      state: "pending",
    })
  })

  it("stays pending when the creation time cannot be read", () => {
    expect(fakeStatus({ ...base, amount: 25_000, createdAt: "not a date" }).state).toBe("pending")
  })

  it("createCollection starts as pending", async () => {
    await expect(
      getProvider(undefined).createCollection({
        reference: "BD1234567890ABCDEF",
        amount: 25_000,
        method: "mpesa",
        phone: "255712345678",
        buyerName: "Test",
        buyerEmail: "t@biboh.test",
      }),
    ).resolves.toEqual({ state: "pending" })
  })
})

describe("provider selection", () => {
  it("defaults to the fake and accepts its name", () => {
    expect(getProvider(undefined).name).toBe("fake")
    expect(getProvider("fake").name).toBe("fake")
  })

  it("refuses providers that are not built yet", () => {
    expect(() => getProvider("selcom")).toThrow("provider_not_configured")
  })

  it("never allows the fake on the production project", () => {
    expect(fakeAllowed(`https://${PRODUCTION_REF}.supabase.co`)).toBe(false)
    expect(fakeAllowed("https://uuecbteiwktanpictcwy.supabase.co")).toBe(true)
  })
})

describe("normalizeTzPhone", () => {
  it.each([
    ["0712345678", "255712345678"],
    ["+255712345678", "255712345678"],
    ["255712345678", "255712345678"],
    ["0712 345 678", "255712345678"],
    ["071-234-5678", "255712345678"],
    ["0654321098", "255654321098"],
  ])("accepts %s", (raw, expected) => {
    expect(normalizeTzPhone(raw)).toBe(expected)
  })

  it.each(["", "12345", "0812345678", "07123456", "071234567890", "abc", "+254712345678"])(
    "rejects %s",
    (raw) => {
      expect(normalizeTzPhone(raw)).toBeNull()
    },
  )
})