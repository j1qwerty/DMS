import { useState, type FormEvent } from 'react';
import { CheckCircle, PaperPlaneTilt, ShieldCheck } from '@phosphor-icons/react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Field, FormGrid, TextArea } from '../components/ui/Field';
import { useFlash, useQuery, useService } from '../hooks/useService';
import { dataSource } from '../services';
import type { InquiryRecord } from '../services/impl/inquiries';

export function SupportPage() {
  const service = useService();
  const [form, setForm] = useState({ name: '', email: '', department: '', message: '' });
  const [submitting, setSubmitting] = useState(false);
  const { success, danger } = useFlash();

  const {
    data: submitted,
    loading,
    error,
    reload,
  } = useQuery(() => service.inquiries.list(), [], [] as InquiryRecord[]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    try {
      const result = await service.inquiries.save(form);
      if (!result.ok) {
        danger(result.error);
        return;
      }
      success(
        dataSource === 'api'
          ? `Inquiry saved on the server at ${result.value.createdAt}.`
          : `Inquiry saved to the local demo dataset at ${result.value.createdAt}.`,
      );
      setForm({ name: '', email: '', department: '', message: '' });
      reload();
    } catch (cause) {
      danger(cause instanceof Error ? cause.message : 'Inquiry could not be submitted. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative space-y-7">
      <div className="pointer-events-none absolute -left-4 top-0 w-44 opacity-20">
        <img src="/decorative/geo-04.svg" alt="" className="w-full" />
      </div>
      <PageHeader
        title="Send an implementation inquiry"
        description={
          dataSource === 'api'
            ? 'Inquiries are stored by the server. The current API makes the general inquiry list available to authenticated users.'
            : 'Demo inquiries are kept in the local demo dataset and may be reset with that dataset.'
        }
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_.7fr]">
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <FormGrid>
              <Field label="Name" htmlFor="inq-name" required>
                <input
                  id="inq-name"
                  required
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className="focus-ring h-11 w-full rounded-xl border border-base bg-[var(--rr-bg)] px-3 text-sm outline-none"
                />
              </Field>
              <Field label="Email" htmlFor="inq-email" required>
                <input
                  id="inq-email"
                  required
                  type="email"
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  className="focus-ring h-11 w-full rounded-xl border border-base bg-[var(--rr-bg)] px-3 text-sm outline-none"
                />
              </Field>
            </FormGrid>
            <Field label="Department" htmlFor="inq-department">
              <input
                id="inq-department"
                value={form.department}
                onChange={(event) => setForm({ ...form, department: event.target.value })}
                className="focus-ring h-11 w-full rounded-xl border border-base bg-[var(--rr-bg)] px-3 text-sm outline-none"
              />
            </Field>
            <Field label="Message" htmlFor="inq-message" required>
              <TextArea
                id="inq-message"
                required
                value={form.message}
                onChange={(event) => setForm({ ...form, message: event.target.value })}
                className="min-h-36"
                placeholder="What needs to change in the workflow?"
              />
            </Field>
            <Button type="submit" icon={<PaperPlaneTilt size={17} />} disabled={submitting}>
              {submitting ? 'Submitting…' : 'Submit inquiry'}
            </Button>
          </form>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="flex items-center gap-3">
              <ShieldCheck size={21} className="text-accent" />
              <p className="text-sm font-semibold">Data handling note</p>
            </div>
            <p className="muted mt-4 text-sm leading-7">
              {dataSource === 'api'
                ? 'The server stores submitted inquiries. Its current authenticated endpoint returns the general inquiry collection to signed-in users.'
                : 'In demo mode, inquiry records stay in the local dataset. No third-party SDK or browser-side database is used.'}{' '}
              File scans and PDFs belong in approved object storage on the backend, never in a browser
              database.
            </p>
          </Card>

          <Card>
            <p className="text-sm font-semibold">
              {dataSource === 'api' ? 'Server inquiry list' : 'Local demo inquiries'}
            </p>
            {loading && submitted.length === 0 ? (
              <p className="muted mt-3 text-xs" role="status">
                Loading inquiries…
              </p>
            ) : null}
            {error ? (
              <div className="mt-3 space-y-2" role="alert">
                <p className="text-xs text-[var(--rr-danger)]">
                  Could not load inquiries: {error}
                </p>
                <Button type="button" variant="secondary" size="sm" onClick={reload}>
                  Retry
                </Button>
              </div>
            ) : null}
            {!loading && !error && submitted.length === 0 ? (
              <p className="muted mt-3 text-xs">No inquiries are available.</p>
            ) : null}
            {submitted.length > 0 ? (
              <ul className="mt-4 space-y-3">
                {submitted.map((item) => (
                  <li key={item.id} className="rounded-xl bg-[var(--rr-bg)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold">{item.name}</p>
                      <CheckCircle size={14} className="text-[var(--rr-success)]" />
                    </div>
                    <p className="muted mt-1 text-[11px]">
                      {item.department || 'No department'} · {item.createdAt}
                    </p>
                    <p className="muted mt-1.5 text-[11px] leading-5">{item.message}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        </div>
      </div>
    </div>
  );
}
