import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { Action, Field, Form, History, Select, save, t, useApp, useRead } from './core';
import { path, type Locations } from './Physical';
import type { Detail } from './records';
function Label({ r }: { r: Detail }) {
  const svg = useRef<SVGSVGElement>(null),
    { can } = useApp();
  const q = useRead<{ value: string }>('/labels/' + r.id);
  useEffect(() => {
    if (svg.current && q.data)
      JsBarcode(svg.current, q.data.value, { format: 'CODE128', width: 2, height: 55 });
  }, [q.data]);
  return (
    <section className="card stack">
      <h2>{t('Barcode', 'बारकोड')}</h2>
      <svg className="labelprint" ref={svg} />
      {can('barcode.print') && (
        <Action
          run={async () => {
            await save('/labels/' + r.id + '/print');
            window.print();
          }}
        >
          {t('Print label', 'लेबल प्रिंट करें')}
        </Action>
      )}
    </section>
  );
}
export default function Placement({ r }: { r: Detail }) {
  const { flags, can } = useApp(),
    q = useRead<Locations>('/locations', undefined, flags.physical && can('locations.view'));
  const place = q.data?.find((x) => x.place.id === r.physical?.shelf)?.place;
  return (
    <>
      {flags.barcode && can('barcode.view') && <Label r={r} />}
      {r.physical && can('locations.view') && (
        <section className="card stack">
          <h2>{t('Physical location', 'भौतिक स्थान')}</h2>
          <p>
            {r.physical.physical} · {place && path(q.data ?? [], place)} {r.physical.position}
          </p>
          {can('locations.manage') && (
            <Form
              action={t('Relocate', 'स्थान बदलें')}
              submit={async (d) =>
                save('/records/' + r.id + '/place', {
                  version: r.version,
                  shelf: Number(d.get('shelf')),
                  position: d.get('position'),
                })
              }
            >
              <Field label={t('Shelf', 'शेल्फ')}>
                <Select
                  name="shelf"
                  required
                  items={(q.data ?? [])
                    .filter(
                      (x) =>
                        x.place.department === r.department &&
                        x.place.level === 3 &&
                        x.place.state === 'Active',
                    )
                    .map((x) => [x.place.id, path(q.data!, x.place)])}
                  defaultValue={r.physical.shelf ?? ''}
                  placeholder="—"
                />
              </Field>
              <Field label={t('Position', 'स्थिति')}>
                <input name="position" defaultValue={r.physical.position} />
              </Field>
            </Form>
          )}
          {can('issue.view') && <History area="Record" id={r.id} />}
        </section>
      )}
    </>
  );
}
