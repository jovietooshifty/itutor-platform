/**
 * Test classes, as far as a parent is concerned.
 *
 * There is no is_test column on `groups`. The team marks internal classes by
 * name — "[TEST] Secure Spot Preview", "[TEST] Credit Scenario A — TT$120" —
 * and those were reaching real parents' Billing as if they were classes their
 * child takes (owner, 13 Dec 2026, P6). The name prefix is the only marker that
 * exists, so it is the rule: a class whose name starts with "[TEST]" (any case,
 * leading spaces allowed) is hidden from parent screens.
 *
 * Hiding is presentation only. Nothing is cancelled, and the enrolment and its
 * charges are still in the database for anyone who needs them.
 */
const TEST_PREFIX = /^\s*\[\s*test\s*\]/i;

export function isTestClassName(name: string | null | undefined): boolean {
  return typeof name === 'string' && TEST_PREFIX.test(name);
}
