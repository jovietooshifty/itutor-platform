# Welcome back flow: staging test accounts and Playwright run

STAGING ONLY. Staging holds real customer data, so everything here is plus-addressed to
`jovangoodluck+...@myitutor.com` and refuses any project but `thjsdcbzlvjradczhgso`.

1. `node scripts/welcome-back-e2e/make-test-accounts.cjs <out>/accounts.json`
   Creates or resets four logins (tutor, student, parent in the "pending" state, plus a
   control that is already done) with fresh random passwords, written to the JSON file.
2. Start the app with the flow on and outbound mail off:
   `WELCOME_BACK_ENABLED=true NEXT_PUBLIC_WELCOME_BACK_ENABLED=true CUSTOMERIO_ENABLED=false EMAIL_ALLOWLIST= npx next dev -p 3100`
3. `node scripts/welcome-back-e2e/run-flow.cjs <out> tutor|student|parent|control`
   Needs `playwright-core` and a Chromium; edit `executablePath` to the one installed.
   Screenshots go to `<out>/shots`.
4. `node scripts/welcome-back-e2e/verify-saved.cjs <out>` prints what each answer saved.
   Re-run step 1 to put the accounts back to "pending".
