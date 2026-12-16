DROP TABLE IF EXISTS ai_proposals, ai_requests, outbox, bank_exports, payslip_lines, payslips, payroll_runs,
  payroll_periods, reviews, documents, onboarding_tasks, leave_requests, leave_balances, leave_types,
  attendance_corrections, attendance_events, holidays, shift_assignments, shifts, salary_components,
  employee_salary, audit_log, employees, departments CASCADE;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE departments (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE
);

-- every person is an employee; role decides what they can see and do
CREATE TABLE employees (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('employee', 'manager', 'hr', 'payroll', 'admin')),
  title text NOT NULL,
  department_id text REFERENCES departments(id),
  manager_id text REFERENCES employees(id),
  tz text NOT NULL DEFAULT 'Asia/Kolkata',
  status text NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'active', 'exited')),
  hired_on date NOT NULL,
  exited_on date,
  exit_reason text,
  CHECK (manager_id IS NULL OR manager_id <> id),
  CHECK (exited_on IS NULL OR exited_on >= hired_on),
  CHECK ((status = 'exited') = (exited_on IS NOT NULL))
);
CREATE INDEX ON employees (manager_id);
CREATE INDEX ON employees (department_id);

-- salary history: the row with the latest effective_from on or before a date applies
CREATE TABLE employee_salary (
  employee_id text NOT NULL REFERENCES employees(id),
  effective_from date NOT NULL,
  base_monthly numeric(12, 2) NOT NULL CHECK (base_monthly > 0),
  PRIMARY KEY (employee_id, effective_from)
);

-- payroll rules: allowances and deductions, a fixed amount or a percent of base pay
CREATE TABLE salary_components (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z_]{2,20}$'),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('allowance', 'deduction')),
  calc text NOT NULL CHECK (calc IN ('fixed', 'percent')),
  amount numeric(12, 4) NOT NULL CHECK (amount >= 0),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE shifts (
  id text PRIMARY KEY,
  name text NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  break_minutes int NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 180),
  -- a shift that ends at or before it starts runs past midnight
  overnight boolean GENERATED ALWAYS AS (end_time <= start_time) STORED
);

CREATE TABLE shift_assignments (
  employee_id text NOT NULL REFERENCES employees(id),
  from_date date NOT NULL,
  shift_id text NOT NULL REFERENCES shifts(id),
  PRIMARY KEY (employee_id, from_date)
);

CREATE TABLE holidays (
  day date PRIMARY KEY,
  name text NOT NULL
);

-- raw clock events; a work day is the employee's local date of the clock-in
CREATE TABLE attendance_events (
  id bigserial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  kind text NOT NULL CHECK (kind IN ('in', 'out')),
  at timestamptz NOT NULL,
  source text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'seed', 'correction')),
  UNIQUE (employee_id, at)
);

CREATE TABLE attendance_corrections (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  work_date date NOT NULL,
  clock_in timestamptz NOT NULL,
  clock_out timestamptz NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by text REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (clock_out > clock_in AND clock_out - clock_in <= interval '16 hours')
);
-- one open correction per day
CREATE UNIQUE INDEX ON attendance_corrections (employee_id, work_date) WHERE status = 'pending';

CREATE TABLE leave_types (
  id text PRIMARY KEY,
  name text NOT NULL,
  paid boolean NOT NULL,
  yearly_days numeric(5, 1) NOT NULL
);

CREATE TABLE leave_balances (
  employee_id text NOT NULL REFERENCES employees(id),
  leave_type text NOT NULL REFERENCES leave_types(id),
  year int NOT NULL,
  entitled numeric(5, 1) NOT NULL CHECK (entitled >= 0),
  used numeric(5, 1) NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (employee_id, leave_type, year),
  CHECK (used <= entitled)
);

-- approval chain: pending_manager -> pending_hr -> approved
CREATE TABLE leave_requests (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  leave_type text NOT NULL REFERENCES leave_types(id),
  start_date date NOT NULL,
  end_date date NOT NULL,
  days numeric(5, 1) NOT NULL CHECK (days > 0),
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending_manager'
    CHECK (status IN ('pending_manager', 'pending_hr', 'approved', 'rejected', 'cancelled')),
  manager_by text REFERENCES employees(id),
  hr_by text REFERENCES employees(id),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date),
  CHECK (EXTRACT(year FROM start_date) = EXTRACT(year FROM end_date)),
  -- no two live requests of one employee may overlap
  EXCLUDE USING gist (employee_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
    WHERE (status IN ('pending_manager', 'pending_hr', 'approved'))
);

CREATE TABLE payroll_periods (
  id text PRIMARY KEY CHECK (id ~ '^\d{4}-\d{2}$'),
  start_date date NOT NULL UNIQUE,
  end_date date NOT NULL,
  CHECK (end_date > start_date)
);

-- one run per period, ever: re-running a draft recomputes it, a finalized run is never recomputed
CREATE TABLE payroll_runs (
  id serial PRIMARY KEY,
  period_id text NOT NULL UNIQUE REFERENCES payroll_periods(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized')),
  version int NOT NULL DEFAULT 1,
  input_hash text NOT NULL,
  employees int NOT NULL,
  gross numeric(14, 2) NOT NULL,
  deductions numeric(14, 2) NOT NULL,
  net numeric(14, 2) NOT NULL,
  created_by text NOT NULL REFERENCES employees(id),
  finalized_by text REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finalized_at timestamptz
);

CREATE TABLE payslips (
  id serial PRIMARY KEY,
  run_id int NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id text NOT NULL REFERENCES employees(id),
  base_monthly numeric(12, 2) NOT NULL,
  working_days int NOT NULL,
  paid_days numeric(5, 1) NOT NULL,
  lop_days numeric(5, 1) NOT NULL,
  overtime_hours numeric(6, 2) NOT NULL,
  gross numeric(12, 2) NOT NULL,
  deductions numeric(12, 2) NOT NULL,
  net numeric(12, 2) NOT NULL CHECK (net >= 0),
  UNIQUE (run_id, employee_id)
);

CREATE TABLE payslip_lines (
  id serial PRIMARY KEY,
  payslip_id int NOT NULL REFERENCES payslips(id) ON DELETE CASCADE,
  code text NOT NULL,
  label text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('earning', 'deduction')),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0)
);

-- mock bank transfer file; one per finalized run
CREATE TABLE bank_exports (
  id serial PRIMARY KEY,
  run_id int NOT NULL UNIQUE REFERENCES payroll_runs(id),
  file_name text NOT NULL,
  content text NOT NULL,
  rows int NOT NULL,
  total numeric(14, 2) NOT NULL,
  created_by text NOT NULL REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- performance: self review -> manager review -> closed by HR
CREATE TABLE reviews (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  cycle text NOT NULL,
  status text NOT NULL DEFAULT 'self' CHECK (status IN ('self', 'manager', 'hr', 'closed')),
  self_rating int CHECK (self_rating BETWEEN 1 AND 5),
  self_notes text,
  manager_rating int CHECK (manager_rating BETWEEN 1 AND 5),
  manager_notes text,
  final_rating int CHECK (final_rating BETWEEN 1 AND 5),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, cycle)
);

-- visibility: employee (owner + manager + HR), manager (manager + HR), hr (HR only)
CREATE TABLE documents (
  id serial PRIMARY KEY,
  employee_id text REFERENCES employees(id),
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('policy', 'contract', 'id_proof', 'letter', 'other')),
  visibility text NOT NULL CHECK (visibility IN ('all', 'employee', 'manager', 'hr')),
  body text NOT NULL,
  uploaded_by text REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK (visibility = 'all' OR employee_id IS NOT NULL)
);

CREATE TABLE onboarding_tasks (
  id serial PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  kind text NOT NULL CHECK (kind IN ('onboarding', 'offboarding')),
  title text NOT NULL,
  owner_role text NOT NULL CHECK (owner_role IN ('employee', 'manager', 'hr', 'payroll', 'admin')),
  done_by text REFERENCES employees(id),
  done_at timestamptz
);
CREATE INDEX ON onboarding_tasks (employee_id);

-- mock email / calendar integration: messages land here instead of being sent
CREATE TABLE outbox (
  id bigserial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('email', 'calendar')),
  to_employee text NOT NULL REFERENCES employees(id),
  subject text NOT NULL,
  body text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id text REFERENCES employees(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_log (entity, entity_id);
CREATE INDEX ON audit_log (at DESC);

-- assistant: request metadata (no prompt text) and actions waiting for a human
CREATE TABLE ai_requests (
  id bigserial PRIMARY KEY,
  request_id text NOT NULL UNIQUE,
  user_id text NOT NULL REFERENCES employees(id),
  prompt_version text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('model', 'template')),
  intent text NOT NULL,
  sources int NOT NULL DEFAULT 0,
  latency_ms int,
  outcome text NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok', 'refused', 'error', 'fallback')),
  feedback text CHECK (feedback IN ('up', 'down')),
  correction text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON ai_requests (user_id, created_at DESC);

-- actions the assistant drafted; nothing happens until the user approves one
CREATE TABLE ai_proposals (
  id serial PRIMARY KEY,
  request_id text NOT NULL REFERENCES ai_requests(request_id),
  user_id text NOT NULL REFERENCES employees(id),
  kind text NOT NULL CHECK (kind IN ('leave_request')),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected', 'failed')),
  result jsonb,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
