"use client";

import { useState } from "react";
import { api, label, post } from "./api";

export type Run = (task: () => Promise<void>) => Promise<void>;
type TriageCase = { id: string; reference: string; language: string; version: number };
type Category = { id: string; name: string; department: string };
type RoutedCase = { reference: string; status: string; department: string; category: string | null };
type Queue = "triage" | "department-queue";

export function Staff({ token, run }: { token: string; run: Run }) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [triage, setTriage] = useState<TriageCase[]>([]);
  const [routed, setRouted] = useState<RoutedCase[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selection, setSelection] = useState<(TriageCase & { complaint_text: string }) | null>(null);
  const [category, setCategory] = useState("");
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");

  async function load(next: Queue, page: number) {
    setSelection(null); setQueue(null);
    if (next === "triage") {
      const [items, catalog] = await Promise.all([
        api<TriageCase[]>(`/staff/triage?offset=${page}`, token),
        api<Category[]>("/staff/triage/categories", token),
      ]);
      setTriage(items); setCategories(catalog);
    } else {
      setRouted(await api<RoutedCase[]>(`/staff/department-queue?offset=${page}`, token));
    }
    setQueue(next); setOffset(page);
  }

  const count = queue === "triage" ? triage.length : routed.length;

  return <div className="columns">
    <section className="panel stack">
      <h2>Staff queues</h2>
      <div className="row">
        <button className={queue === "triage" ? "current" : "secondary"} onClick={() => run(() => load("triage", 0))}>Unassigned cases</button>
        <button className={queue === "department-queue" ? "current" : "secondary"} onClick={() => run(() => load("department-queue", 0))}>Department queue</button>
      </div>
      {message && <p className="notice" role="status">{message}</p>}
      {queue && count === 0 && <p>No cases on this page.</p>}
      {queue === "triage" && <ul className="items">{triage.map((item) => <li key={item.id}>
        <button className="quiet" onClick={() => run(async () => {
          setSelection(null); setCategory(""); setMessage("");
          const detail = await api<{ complaint_text: string }>(`/staff/triage/${item.id}`, token);
          setSelection({ ...item, ...detail });
        })}>{item.reference} · {item.language.toUpperCase()}</button>
      </li>)}</ul>}
      {queue === "department-queue" && <ul className="items">{routed.map((item) =>
        <li key={item.reference}><strong>{item.reference}</strong><p>{item.category ?? "Uncategorized"} · {item.department} · {label(item.status)}</p></li>
      )}</ul>}
      {queue && <div className="row">
        {offset > 0 && <button className="quiet" onClick={() => run(() => load(queue, offset - 25))}>Previous</button>}
        {count === 25 && <button className="quiet" onClick={() => run(() => load(queue, offset + 25))}>Next</button>}
      </div>}
    </section>
    {selection && <section className="panel stack">
      <h2>{selection.reference}</h2>
      <blockquote>{selection.complaint_text}</blockquote>
      {categories.length === 0 ? <p>The category directory is empty. Import the category master before routing.</p> :
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await api(`/staff/triage/${selection.id}/route`, token, post({ category_id: category, expected_version: selection.version }));
            setMessage(`${selection.reference} was routed.`);
            await load("triage", offset);
          });
        }}>
          <label>Category and assigned department<select required value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">Choose a category</option>
            {categories.map((item) => <option value={item.id} key={item.id}>{item.name} — {item.department}</option>)}
          </select></label>
          <button>Route to department</button>
        </form>}
    </section>}
  </div>;
}
