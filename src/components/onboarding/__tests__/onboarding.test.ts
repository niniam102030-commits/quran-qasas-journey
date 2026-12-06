import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { ldb } from "../../../db/learningDb";
import { getMeta } from "../../../services/metaStore";
import { completeOnboarding, ONBOARDING_STORAGE_KEY } from "../OnboardingFlow";

describe("OnboardingFlow skip / completion (U2)", () => {
  beforeEach(async () => {
    await ldb.delete();
    await ldb.open();
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(ONBOARDING_STORAGE_KEY);
    }
  });

  it("skipping and completing onboarding marks onboardingDone=true in both IndexedDB and localStorage", async () => {
    expect(await getMeta<boolean>("onboardingDone", false)).toBe(false);

    await completeOnboarding();

    expect(await getMeta<boolean>("onboardingDone", false)).toBe(true);
    if (typeof localStorage !== "undefined") {
      expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe("true");
    }
    expect(await ldb.cards.count()).toBe(0);
    expect(await ldb.unitProgress.count()).toBe(0);
  });
});
