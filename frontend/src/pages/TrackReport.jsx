import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { scopeReports, trackReport, useSession } from '../store/AppStore';
import ReportView from '../components/ReportView';
import { Button, Field, Stepper, StatusBadge, fmt, useTitle } from '../components/ui';
import '../styles/dashboard.css';
const REF = /^INC-\d{4}-\d{4,}$/;
export default function TrackReport() {
  useTitle('Track a report');
  const { db, me } = useSession();
  const [sp, setSp] = useSearchParams();
  const [value, setValue] = useState('');
  const [looked, setLooked] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mine = scopeReports(db, me, 'mine').slice(0, 5);
  // A report you can open stays live, so a status change shows without searching again.
  const report = result && !result.restricted ? (db.reports.find((r) => r.id === result.id) ?? result) : result;

  async function lookup(raw) {
    const id = raw.trim().toUpperCase();
    setValue(id);
    setResult(null);
    if (!REF.test(id)) {
      setError('Enter the ID in this format: INC-2026-0001.');
      setLooked(null);
      return;
    }
    setError('');
    setLooked(id);
    setBusy(true);
    try {
      setResult(await trackReport(id));
    } catch {
      setResult(null);
    }
    setBusy(false);
  }
  function search(ev, override) {
    ev.preventDefault();
    const id = (override ?? value).trim().toUpperCase();
    // Keep the address in sync so the page can be refreshed or shared.
    setSp(id ? { id } : {}, { replace: true });
    lookup(id);
  }

  // Links such as /app/track?id=INC-2026-0007 (from "Assigned to me" or a notification) open the report straight away.
  const wanted = sp.get('id');
  const done = useRef(null);
  useEffect(() => {
    if (wanted && done.current !== wanted) {
      done.current = wanted;
      lookup(wanted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const full = looked && !busy && report && !report.restricted;
  return (
    <>
      <div className="head">
        <div>
          <h1>Track a report</h1>
          <p>Look up a report by its reference ID.</p>
        </div>
      </div>
      <form className="card" onSubmit={search} noValidate style={{ maxWidth: 560 }}>
        <Field id="ref" label="Reference ID" error={error}>
          {(p) => (
            <input
              {...p}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="INC-2026-0001"
              autoComplete="off"
            />
          )}
        </Field>
        <Button type="submit" loading={busy}>
          Find report
        </Button>
        {mine.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <p className="hint">Your recent reports</p>
            <div className="chips">
              {mine.map((r) => (
                <button type="button" key={r.id} className="chip" onClick={(e) => search(e, r.id)}>
                  {r.id}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
      {looked && !busy && !report && (
        <div className="alert" role="alert" style={{ maxWidth: 560 }}>
          No report with the ID {looked} is available to your account. Check the ID and try again.
        </div>
      )}
      {looked && !busy && report?.restricted && (
        <section className="card" aria-live="polite" style={{ maxWidth: 560 }}>
          <h2>
            {report.id} <StatusBadge status={report.status} />
          </h2>
          <Stepper status={report.status} />
          <p>Last updated {fmt(report.updatedAt)}.</p>
          <p className="hint">This report was submitted anonymously, so only its status is shown.</p>
        </section>
      )}
      {/* The full report (details, timeline and, for the assigned staff member, the manage panel) opens right here. */}
      {full && (
        <div style={{ marginTop: 24 }} aria-live="polite">
          <ReportView report={report} />
        </div>
      )}
    </>
  );
}
