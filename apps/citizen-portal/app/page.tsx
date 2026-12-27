"use client";

import { useState, type FormEvent } from "react";
import { api, ApiError, label, post } from "./api";
import { Staff, type Run } from "./staff";

type Draft = {
  id: string; complaint_text: string; language: string; version: number; state: string;
  locality: string | null; taluka: string | null;
};
type Question = { id: string; question: string };
type Preview = {
  draft: Draft; preview_token: string; missing_information: string[];
  clarification_answers: { question_type: string; answer: string | null; is_unknown: boolean }[];
};
type Case = { id: string; reference: string; status: string; complaint_text: string };
type Status = { new_status: string; created_at: string };
const draftsPath = "/grievance-drafts";
const initialForm = { complaint_text: "", language: "en", locality: "", taluka: "" };

export default function Home() {
  const [token, setToken] = useState("");
  const [account, setAccount] = useState("");
  const [register, setRegister] = useState(false);
  const [tab, setTab] = useState("File a complaint");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<Draft[] | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [form, setForm] = useState(initialForm);
  const [cases, setCases] = useState<Case[] | null>(null);
  const [caseOffset, setCaseOffset] = useState(0);
  const [selected, setSelected] = useState<{ grievance: Case; history: Status[] } | null>(null);
  const [reference, setReference] = useState("");

  function signOut() {
    setToken(""); setAccount(""); setDraft(null); setSaved(null); setQuestions([]);
    setPreview(null); setForm(initialForm); setCases(null); setCaseOffset(0); setSelected(null);
    setReference(""); setError(""); setTab("File a complaint");
  }

  const run: Run = async (task) => {
    setBusy(true); setError("");
    try { await task(); }
    catch (cause) {
      if (token && cause instanceof ApiError && cause.status === 401) {
        signOut(); setError("Your session expired. Sign in again to resume saved work.");
      } else {
        setError(cause instanceof Error ? cause.message : "Please try again.");
      }
    } finally { setBusy(false); }
  };

  function auth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const credentials = { email: data.get("email"), password: data.get("password") };
    void run(async () => {
      if (register) {
        await api("/auth/register", "", post({ ...credentials, display_name: data.get("name") }));
        setRegister(false);
      }
      const result = await api<{ access_token: string }>("/auth/login", "", post(credentials));
      const user = await api<{ display_name: string }>("/auth/me", result.access_token);
      setAccount(user.display_name); setToken(result.access_token);
    });
  }

  function loadDraft(item: Draft) {
    setDraft(item); setPreview(null); setQuestions([]);
    setForm({ complaint_text: item.complaint_text, language: item.language, locality: item.locality ?? "", taluka: item.taluka ?? "" });
  }

  async function loadQuestions(item: Draft) {
    setQuestions(await api<Question[]>(`${draftsPath}/${item.id}/clarifications`, token));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const fields = { ...form, locality: form.locality.trim() || null, taluka: form.taluka.trim() || null };
      const item = draft
        ? await api<Draft>(`${draftsPath}/${draft.id}`, token, {
            ...post({ ...fields, expected_version: draft.version }), method: "PATCH",
          })
        : await api<Draft>(draftsPath, token, post(fields));
      loadDraft(item); setSaved(null);
      const result = await api<{ draft: Draft }>(`${draftsPath}/${item.id}/analyze`, token, post({ expected_version: item.version }));
      loadDraft(result.draft);
      await loadQuestions(result.draft);
    });
  }

  async function answer(question: Question, value: string | null) {
    if (!draft) return;
    await run(async () => {
      const item = await api<Draft>(`${draftsPath}/${draft.id}/clarifications/${encodeURIComponent(question.id)}/answer`, token,
        post({ expected_version: draft.version, unknown: value === null, answer: value }));
      loadDraft(item);
      await loadQuestions(item);
    });
  }

  async function openCase(grievance: Case) {
    const history = await api<Status[]>(`/grievances/${grievance.id}/history`, token);
    setSelected({ grievance, history });
  }

  async function fetchCases(offset: number) {
    setCases(await api<Case[]>(`/grievances?offset=${offset}`, token)); setCaseOffset(offset);
  }

  return <>
    <header><div className="shell top"><span className="brand">Samadhan <b>AI</b></span>
      {token && <div className="row"><span>{account}</span><button className="quiet" disabled={busy} onClick={signOut}>Sign out</button></div>}
    </div></header>
    <main className="shell">
      <div className="intro"><h1>Grievance portal</h1><p>Report a civic issue and follow its progress.</p></div>
      {error && <p className="notice error" role="alert">{error}</p>}
      <fieldset disabled={busy} className="portal-controls">
      {!token ? <section className="panel auth">
        <h2>{register ? "Create an account" : "Sign in"}</h2>
        <form className="stack" key={String(register)} onSubmit={auth}>
          {register && <label>Name<input name="name" autoComplete="name" required maxLength={255} /></label>}
          <label>Email<input type="email" name="email" autoComplete="username" required maxLength={320} /></label>
          <label>Password<input name="password" type="password" required minLength={register ? 12 : undefined} maxLength={128}
            autoComplete={register ? "new-password" : "current-password"} /></label>
          <button>{register ? "Create account" : "Sign in"}</button>
        </form>
        <button className="quiet switch" onClick={() => setRegister(!register)}>{register ? "Already have an account? Sign in" : "Create an account"}</button>
      </section> : <>
        <nav aria-label="Portal sections">{["File a complaint", "Track complaints", "Staff workspace"].map((item) =>
          <button className={tab === item ? "current" : "quiet"} aria-current={tab === item ? "page" : undefined}
            key={item} onClick={() => {
              setTab(item); setError("");
              if (item === "Track complaints") void run(() => fetchCases(0));
            }}>{item}</button>)}</nav>

        {tab === "File a complaint" && <div className="columns">
          <section className="panel">
            <h2>{draft ? "Edit complaint draft" : "New complaint"}</h2>
            <form className="stack" onSubmit={save} onChange={() => setPreview(null)}>
              <label>Complaint<textarea required rows={6} maxLength={10000} value={form.complaint_text}
                onChange={(e) => setForm({ ...form, complaint_text: e.target.value })} /></label>
              <label>Complaint language<select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
                <option value="en">English</option><option value="hi">हिन्दी</option><option value="mr">मराठी</option>
              </select></label>
              <div className="pair">
                <label>Locality <small>(optional)</small><input maxLength={255} value={form.locality} onChange={(e) => setForm({ ...form, locality: e.target.value })} /></label>
                <label>Taluka <small>(optional)</small><input maxLength={255} value={form.taluka} onChange={(e) => setForm({ ...form, taluka: e.target.value })} /></label>
              </div>
              <div className="row"><button>Save and analyze</button>
                {draft && <button type="button" className="quiet" onClick={() => {
                  setDraft(null); setForm(initialForm); setQuestions([]); setPreview(null);
                }}>Start another draft</button>}
              </div>
            </form>
          </section>
          <div className="stack">
            <section className="panel">
              <div className="row spread"><h2>Saved drafts</h2><button className="quiet" onClick={() => run(async () => {
                setSaved(await api<Draft[]>(draftsPath + "?limit=100", token));
              })}>Refresh</button></div>
              {saved === null ? <p>Refresh to find a draft you’ve already saved.</p> : saved.filter((item) => !["confirmed", "abandoned"].includes(item.state)).length === 0 ? <p>No open drafts found.</p> :
                <ul className="items">{saved.filter((item) => !["confirmed", "abandoned"].includes(item.state)).map((item) =>
                  <li key={item.id}><button className="quiet" onClick={() => run(async () => {
                    const fresh = await api<Draft>(`${draftsPath}/${item.id}`, token);
                    loadDraft(fresh); await loadQuestions(fresh);
                  })}>{item.complaint_text.slice(0, 64)}</button></li>)}</ul>}
            </section>
            {draft && <section className="panel stack">
              <h2>Review and submit</h2>
              {questions.map((question) => <form className="stack question" key={question.id} onSubmit={(e) => {
                e.preventDefault();
                void answer(question, String(new FormData(e.currentTarget).get("answer")).trim());
              }}>
                <label>{question.question}<input name="answer" required maxLength={255} /></label>
                <div className="row"><button>Save answer</button><button type="button" className="quiet" onClick={() => answer(question, null)}>I don’t know</button></div>
              </form>)}
              <button className="secondary" onClick={() => run(async () => {
                setPreview(await api<Preview>(`${draftsPath}/${draft.id}/preview`, token));
              })}>Preview saved complaint</button>
              {preview && <>
                <blockquote>{preview.draft.complaint_text}</blockquote>
                <p>Location: {[preview.draft.locality, preview.draft.taluka].filter(Boolean).join(", ") || "Unspecified"}</p>
                {preview.clarification_answers.map((item) => <p key={item.question_type}>{label(item.question_type)}: {item.is_unknown ? "Unknown" : item.answer}</p>)}
                {preview.missing_information.length > 0 && <p>Missing details: {preview.missing_information.map(label).join(", ")}.</p>}
                <button onClick={() => run(async () => {
                  const grievance = await api<Case>(`${draftsPath}/${draft.id}/confirm`, token,
                    post({ confirmed: true, expected_version: preview.draft.version, preview_token: preview.preview_token }));
                  setDraft(null); setForm(initialForm); setPreview(null); setQuestions([]); setSaved(null);
                  setTab("Track complaints"); setReference(grievance.reference);
                  setSelected({ grievance, history: [] });
                  await openCase(grievance); await fetchCases(0);
                })}>Confirm and submit</button>
              </>}
            </section>}
          </div>
        </div>}
        {tab === "Track complaints" && <div className="columns">
          <section className="panel stack">
            <h2>Your complaints</h2>
            <form className="row lookup" onSubmit={(e) => {
              e.preventDefault();
              void run(async () => openCase(await api<Case>(`/grievances/by-reference/${encodeURIComponent(reference.trim())}`, token)));
            }}>
              <label>Tracking reference<input required value={reference} onChange={(e) => setReference(e.target.value)} /></label>
              <button>Find complaint</button>
            </form>
            {cases?.length === 0 && <p>No complaints on this page.</p>}
            <ul className="items">{cases?.map((item) => <li key={item.id}>
              <button className="quiet" onClick={() => run(() => openCase(item))}>{item.reference} · {label(item.status)}</button>
            </li>)}</ul>
            <div className="row">
              {caseOffset > 0 && <button className="quiet" onClick={() => run(() => fetchCases(caseOffset - 20))}>Previous</button>}
              {cases?.length === 20 && <button className="quiet" onClick={() => run(() => fetchCases(caseOffset + 20))}>Next</button>}
            </div>
          </section>
          {selected && <section className="panel stack" aria-live="polite">
            <h2>{selected.grievance.reference}</h2>
            <p className="status">{label(selected.grievance.status)}</p>
            <blockquote>{selected.grievance.complaint_text}</blockquote>
            <h3>Status history</h3>
            <ol className="items">{selected.history.map((item, index) =>
              <li key={index}>{label(item.new_status)} · {new Date(item.created_at).toLocaleString()}</li>)}</ol>
          </section>}
        </div>}
        {tab === "Staff workspace" && <Staff token={token} run={run} />}
      </>}
      </fieldset>
      <div aria-live="polite">{busy && <p className="working">Working…</p>}</div>
    </main>
  </>;
}
