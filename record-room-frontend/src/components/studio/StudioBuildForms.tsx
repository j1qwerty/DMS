import { useState } from 'react';
import { FilePdf } from '@phosphor-icons/react';
import { Button } from '../ui/Button';
import { Field, TextArea, TextInput } from '../ui/Field';

export interface BuildDeliverablePdfFormProps {
  defaultName: string;
  defaultRemarks: string;
  operationId: string;
  requestLocked: boolean;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (name: string, remarks: string, operationId: string) => void;
}

export function BuildDeliverablePdfForm({
  defaultName,
  defaultRemarks,
  operationId,
  requestLocked,
  busy,
  onCancel,
  onSubmit,
}: BuildDeliverablePdfFormProps) {
  const [name, setName] = useState(defaultName);
  const [remarks, setRemarks] = useState(defaultRemarks);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        onSubmit(name.trim(), remarks.trim(), operationId);
      }}
    >
      <Field
        label="Deliverable file name"
        htmlFor="build-pdf-filename"
        hint="Keeps the original base name and appends the next version suffix."
        required
      >
        <TextInput
          id="build-pdf-filename"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Proposal_for_Zila_Panchayat_Mahoba_v3.pdf"
          disabled={busy || requestLocked}
          required
          autoFocus
        />
      </Field>
      <Field
        label="Remarks"
        htmlFor="build-pdf-remarks"
        hint="Optional: describe what changed in this version."
      >
        <TextArea
          id="build-pdf-remarks"
          value={remarks}
          onChange={(event) => setRemarks(event.target.value)}
          placeholder="Reordered pages, added supplementary sheet…"
          rows={3}
          disabled={busy || requestLocked}
        />
      </Field>
      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" icon={<FilePdf size={16} />} disabled={busy || !name.trim()}>
          {busy ? 'Building PDF…' : 'Save & Build Deliverable PDF'}
        </Button>
      </div>
    </form>
  );
}

export interface RejectPdfFormProps {
  onSubmit: (note: string) => void;
}

export function RejectPdfForm({ onSubmit }: RejectPdfFormProps) {
  const [note, setNote] = useState('');

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(note);
      }}
    >
      <Field label="Reason" htmlFor="reject-pdf-note" required>
        <TextArea
          id="reject-pdf-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Wrong page order, two pages missing after page 4…"
        />
      </Field>
      <Button type="submit" disabled={!note.trim()}>
        Reject this build
      </Button>
    </form>
  );
}
