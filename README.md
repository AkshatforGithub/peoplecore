# PeopleCore

**Live:** https://peoplecore-ecru.vercel.app

An HR system for a small company. It covers the employee directory and org chart, onboarding and offboarding, attendance with night shifts, leave with an approval chain, salary and payroll runs, payslips, performance reviews, documents and an audit log. An "Ask HR" assistant answers questions from your own records and the HR policies.

Built with Next.js (App Router, TypeScript, Tailwind), PostgreSQL on Neon through `pg`, zod for input validation, decimal.js for money, and the AI SDK for the assistant.

## Features

- **Directory and org chart.** People, departments and reporting lines. Moving someone under one of their own reports is refused. Colleagues see a short directory card; salary, documents and full records follow the access rules below.
- **Access rules, enforced in SQL.**

  | Role | Sees | Can do |
  |---|---|---|
  | Employee | Their own record, pay and documents | Clock in/out, request leave and corrections, write a self review |
  | Manager | Themselves and everyone under them (whole reporting tree) | Approve leave and corrections for their team, rate reviews |
  | HR | Everyone | Hire, onboard, offboard, change salaries, final leave approval, close reviews |
  | Payroll | Everyone's pay | Run, finalize and export payroll |
  | Admin | Their own reporting tree, the audit log | Change roles |

  Salary is visible only to the person, HR and payroll; managers don't see their team's pay. A record you can't see returns 404. Every salary view, private document view and change is written to the audit log.
- **Onboarding and offboarding.**
  - Hiring creates the employee, salary, shift, pro-rated leave balances and a checklist (tasks for the new hire, payroll, admin and the manager) in one transaction, and queues a welcome email.
  - The person becomes active only when every task is done.
  - Offboarding sets the exit date, cancels leave after it (refunding approved days), moves their reports to their manager and creates exit tasks. Exited people can no longer sign in.
- **Attendance and shifts.**
  - Clock in and out. Days are worked out in each person's own time zone; a night shift (22:00 to 06:00) belongs to the day it starts.
  - Split shifts on one day are added up. A missing clock-out is flagged. Hours past the shift length count as overtime.
  - A working day with no clock-in and no approved leave counts as absent.
  - Correction requests (for example a forgotten clock-out) go to the manager; approving one replaces that day's punches.
- **Leave.**
  - Annual, sick and unpaid leave with yearly balances. Weekends and public holidays inside a range are free.
  - Requests go to the manager, then HR (straight to HR for people with no manager). The balance is spent in the same transaction as the final approval, and requests waiting for approval already count against it.
  - Overlapping requests are blocked by the database. Approved leave can be cancelled and the days come back.
  - Once a month's payroll is finalized, leave and corrections in that month are locked.
- **Payroll.**
  - Salary history with effective dates, and components: allowances and deductions as a fixed amount or a percentage of basic pay (HRA 40%, transport ₹1,600, provident fund 12%, professional tax ₹200).
  - Pay is pro-rated for people who join or leave mid-month. Unpaid leave and absences are deducted as loss of pay. Overtime is paid at 1.5× the hourly rate.
  - Every line is rounded half up to the paisa, and totals add the rounded lines.
  - **One run per month, and running it again never duplicates it.** Each run stores a fingerprint of its inputs:
    - same inputs: the existing run is returned unchanged;
    - inputs changed and the run is still a draft: it is recalculated in place and its version goes up;
    - finalized: it is never recalculated. Finalizing checks the fingerprint again, so a draft that went stale must be re-run first.
  - Payslips appear once the run is finalized. A mock bank transfer file (CSV) can be exported once per run.
- **Performance reviews.** Self review, then the manager's rating and feedback, then HR closes it.
- **Documents.** Policies for everyone and private files (visible to the person, their managers, HR, or HR only). Opening someone else's private file is audited. The assistant finds policies with Postgres full-text search.
- **Workforce analytics.** Headcount by department, a 12-month trend with hires, exits and attrition, last month's attendance rate and this year's leave use. Each number shows its formula.
- **Notifications.** Leave decisions, approvals and welcome emails go to an email/calendar outbox (sandbox, no real email is sent), each sent at most once.
- **Ask HR assistant.**
  - Answers questions about your leave balance, payslip, attendance, team and HR policies, citing its sources.
  - It only sees what you can see. Asking about someone else's pay is refused before any data is loaded.
  - Policy text is cleaned of instruction-like lines before use, and emails, phone numbers and ID numbers are masked.
  - "Book leave on …" creates a draft; nothing is submitted until you press *Send request*.
  - Answers stream in and can be stopped. Each answer can be rated, with an optional correction.
  - Requests are logged with the prompt version, intent, outcome and latency. Rate limit: 10 a minute per person.
  - It uses a model through the AI Gateway when `AI_GATEWAY_API_KEY` is set; otherwise the answer is written from a template.
- **Audit log** of views and changes. Each entry has the request id, which every API response also returns in `x-request-id`.

## Demo accounts

There is no password login. Pick an account on the start page; the choice is kept in `localStorage` and sent as the `x-demo-user` header.

| Account | Role | Notes |
|---|---|---|
| Rohan Mehta | Employee | Overtime in November, a raise from December, leave waiting for his manager |
| Priya Menon | Employee | |
| Leo Fernandes | Employee | Works from London; forgot to clock out on 14 Dec |
| Tara Singh | Employee | Night shift |
| Anita Desai | Manager | Engineering: Rohan, Priya, Dev, Sara, and Isha (joining 21 Dec) |
| Farhan Ali | Manager | Operations: Leo, Omar, Tara; Neha left on 20 Nov |
| Meera Iyer | HR | |
| Kabir Shah | Payroll | |
| Vikram Rao | Admin | Head of the company |

Things to try:
- As Kabir, run payroll for October and November, open a run, finalize it and download the bank file. Run it again and nothing changes.
- As Anita, approve Rohan's leave; then as Meera give the final approval and watch the balance change.
- As Meera, approve Leo's attendance correction, finish Isha's onboarding checklist, or hire someone new.
- As Rohan, open *Ask HR* and ask "what's my leave balance?", "show my last payslip", "what's Priya's salary?" or "book annual leave on 2027-01-04 and 2027-01-05".

## Run locally

```bash
npm install
cp .env.example .env.local     # set DATABASE_URL to a Postgres connection string
npm run db:setup               # creates the tables and loads the demo data (also resets it)
npm run dev                    # http://localhost:3000
```

Optional settings in `.env.local`:

- `AI_GATEWAY_API_KEY` and `AI_MODEL`: model-written answers
- `AI_ENABLED=false`: turns the assistant off (everything else keeps working)
- `HR_PROMPT_VERSION`: which prompt version to use (default `hr-help@1`)

## Tests

```bash
npm test          # everything
npm run eval      # the assistant's evaluation set
```

The suite runs against the database in `DATABASE_URL` and resets it before each file. It covers:
- the payroll engine: rounding, pro-rating, loss of pay, overtime, leap years and bad input;
- payroll runs: idempotent re-runs, recalculation of drafts, stale finalize, locked months, one export per run;
- attendance: night shifts, time zones, split shifts, missing clock-outs, corrections;
- leave: the approval chain, balances, overlaps, holidays, cancellation;
- employees: access rules, hiring, onboarding, offboarding;
- reviews, documents and analytics formulas;
- the assistant: access checks, injected policy text, masking, drafts, rate limit, template fallback and the evaluation set.

## API

Every request needs an `x-demo-user` header. Errors come back as `{ "error": { "code", "message", "request_id" } }`.

| Method | Path | What |
|---|---|---|
| GET / POST | `/api/employees` | Directory / hire someone (HR) |
| GET / PATCH | `/api/employees/:id` | Profile / update title, manager, role |
| GET / POST | `/api/employees/:id/salary` | Salary history / new salary from a date |
| GET | `/api/employees/:id/tasks` | Onboarding and offboarding checklist |
| POST | `/api/tasks/:id/complete` | Tick off a checklist task |
| POST | `/api/employees/:id/activate` | Finish onboarding |
| POST | `/api/employees/:id/offboard` | Set exit date and start offboarding |
| GET | `/api/org` | Org tree and departments |
| GET | `/api/attendance` | One person's month (`employee`, `from`, `to`) |
| GET | `/api/attendance/team` | Summary for everyone you can see |
| GET / POST | `/api/attendance/clock` | Clock status / clock in or out |
| GET / POST | `/api/attendance/corrections` | Pending corrections / request one |
| POST | `/api/attendance/corrections/:id/decide` | Approve or reject |
| GET / POST | `/api/shifts` | Shifts / assign a shift |
| GET / POST | `/api/leave` | Requests (`view=mine|approvals|all`) / request leave |
| POST | `/api/leave/:id/decide` | Approve or reject (manager, then HR) |
| POST | `/api/leave/:id/cancel` | Withdraw or cancel |
| GET | `/api/leave/balances`, `/api/leave/types` | Balances / leave types |
| GET / POST | `/api/payroll/runs` | Runs / run payroll for a month (201 new, 200 reused) |
| GET | `/api/payroll/runs/:id` | Run with every payslip |
| POST | `/api/payroll/runs/:id/finalize` | Finalize |
| POST | `/api/payroll/runs/:id/export` | Bank file (`?download=1` for the CSV) |
| GET | `/api/payroll/components` | Salary components |
| GET | `/api/payslips`, `/api/payslips/:id` | My payslips / one payslip with its lines |
| GET / POST | `/api/reviews` | Reviews / start a cycle (HR) |
| POST | `/api/reviews/:id/self`, `/manager`, `/close` | Each review step |
| GET / POST | `/api/documents` | List (`employee`, `kind`) / add |
| GET / DELETE | `/api/documents/:id` | Read / delete |
| GET | `/api/analytics` | Workforce numbers |
| GET | `/api/audit`, `/api/outbox` | Audit log / sent notifications |
| POST | `/api/assistant` | Ask HR, streamed as NDJSON |
| POST | `/api/assistant/proposals/:id` | Send or discard a drafted request |
| POST | `/api/assistant/feedback` | Rate an answer |
| GET | `/api/assistant/stats` | Assistant usage (HR, admin) |
