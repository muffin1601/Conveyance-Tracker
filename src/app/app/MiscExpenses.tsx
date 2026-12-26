"use client";

import { useEffect, useId, useRef, useState, useTransition, useCallback, useMemo } from "react";
import { Loader2, Plus, Pencil, Trash2, Check, X, Receipt, Paperclip } from "lucide-react";
import { addMiscExpense, updateMiscExpense, deleteMiscExpense, listMiscExpenses } from "@/app/actions/misc";
import { MISC_CATEGORIES, MISC_CATEGORY_LABEL, type MiscCategory } from "@/lib/enums";
import { Skeleton } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { inr, todayKey, cn } from "@/lib/utils";
import { BillUpload, type BillMetaValue } from "@/components/BillUpload";
import { BillActions } from "@/components/BillActions";
import { t, type Lang } from "@/lib/i18n";
import { useActiveEmployee } from "./ActiveEmployee";

interface Employee { id: string; name: string; designation: string }
interface ProofFile {
  id: string; path: string; name: string; type: string; size: number;
}
interface Expense {
  id: string; workDate: string; category: string; customCategory: string | null;
  amount: number; description: string | null; notes: string | null;
  billPath: string | null; billName: string | null; billType: string | null;
  proofs: ProofFile[];
}

const MAX_PROOF_FILES = 5;

function catLabel(e: Expense) {
  return e.category === "OTHER" ? (e.customCategory || "Other") : MISC_CATEGORY_LABEL[e.category as MiscCategory] ?? e.category;
}

export function MiscExpenses({
  employees, uploadsEnabled, initialEmployeeId = "", lang,
}: {
  employees: Employee[];
  uploadsEnabled: boolean;
  /** Kept for compatibility; the selection now comes from Step 1 (ActiveEmployee). */
  initialEmployeeId?: string;
  lang: Lang;
}) {
  void initialEmployeeId;
  // The same person chosen in Step 1 of the visit form — no second picker.
  const { employeeId } = useActiveEmployee();
  const employeeName = useMemo(
    () => employees.find((e) => e.id === employeeId)?.name ?? "",
    [employees, employeeId],
  );
  /** Ignore a slow response for someone who is no longer selected. */
  const currentEmp = useRef(employeeId);
  const [items, setItems] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loadError, setLoadError] = useState("");

  const refresh = useCallback((empId: string) => {
    if (!empId) { setItems([]); setLoadError(""); return; }
    setLoading(true);
    setLoadError("");
    listMiscExpenses(empId)
      .then((r) => { if (currentEmp.current === empId) setItems(r as Expense[]); })
      .catch((e) => { if (currentEmp.current === empId) { setItems([]); setLoadError(errorMessage(e)); } })
      .finally(() => { if (currentEmp.current === empId) setLoading(false); });
  }, []);

  // Loads this employee's expenses whenever the selection changes. Fetching
  // in response to a changed input is a legitimate effect; `refresh` guards
  // against the empty selection and owns its own loading/error state.
  useEffect(() => {
    currentEmp.current = employeeId;
    // A form open for the previous person must not be saved under the new one.
    /* eslint-disable react-hooks/set-state-in-effect */
    setShowForm(false);
    setEditing(null);
    refresh(employeeId);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [employeeId, refresh]);

  const total = items.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="space-y-4">
      {!employeeId ? (
        <p className="rounded-md bg-bg px-3 py-4 text-center text-sm text-muted">{t(lang, "miscPickNameFirst")}</p>
      ) : (
        <p className="text-sm">
          {t(lang, "miscForName", { name: employeeName })}
        </p>
      )}

      {employeeId && (
        <>
          {!showForm && !editing && (
            <button type="button" onClick={() => setShowForm(true)} className="btn-ghost text-sm">
              <Plus className="h-4 w-4" /> {t(lang, "addExpense")}
            </button>
          )}

          {(showForm || editing) && (
            <ExpenseForm
              employeeId={employeeId}
              expense={editing}
              uploadsEnabled={uploadsEnabled}
              lang={lang}
              onDone={() => { setShowForm(false); setEditing(null); refresh(employeeId); }}
              onCancel={() => { setShowForm(false); setEditing(null); }}
            />
          )}

          {loadError ? (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
              <p>{loadError}</p>
              <button type="button" onClick={() => refresh(employeeId)} className="btn-ghost mt-2 text-xs">
                {t(lang, "tryAgainLower")}
              </button>
            </div>
          ) : loading ? (
            <div role="status" aria-label={t(lang, "loadingExpenses")} className="space-y-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">{t(lang, "noExpensesRecorded")}</p>
          ) : (
            <div className="space-y-2">
              {items.map((e) => (
                <div key={e.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{catLabel(e)}</span>
                      <span className="text-xs text-muted tabular-nums">{e.workDate}</span>
                      {e.billPath && (
                        <span className="inline-flex items-center gap-1">
                          <Paperclip className="h-3 w-3 text-green-600" />
                          <BillActions entity="misc" id={e.id} name={e.billName} type={e.billType} compact lang={lang} />
                        </span>
                      )}
                      {e.proofs.map((proof) => (
                        <span key={proof.id} className="inline-flex items-center gap-1">
                          <Paperclip className="h-3 w-3 text-green-600" />
                          <BillActions entity="misc-proof" id={proof.id} name={proof.name} type={proof.type} compact lang={lang} />
                        </span>
                      ))}
                    </div>
                    {e.description && <p className="text-muted truncate">{e.description}</p>}
                    {e.notes && <p className="text-xs text-muted truncate">{e.notes}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-medium tabular-nums">{inr(e.amount)}</span>
                    <button type="button" onClick={() => { setEditing(e); setShowForm(false); }} className="rounded p-1.5 text-muted hover:bg-bg hover:text-fg" aria-label={t(lang, "editAria")}><Pencil className="h-4 w-4" /></button>
                    <DeleteButton id={e.id} employeeId={employeeId} lang={lang} onDone={() => refresh(employeeId)} />
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between border-t pt-2 text-sm font-medium tabular-nums">
                <span>{t(lang, "miscTotal")}</span><span>{inr(total)}</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DeleteButton({ id, employeeId, lang, onDone }: { id: string; employeeId: string; lang: Lang; onDone: () => void }) {
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  if (confirm) {
    return (
      <span className="flex items-center gap-1">
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => {
            // A thrown action inside a transition used to crash the whole page.
            try { await deleteMiscExpense(id, employeeId); setError(""); onDone(); }
            catch (e) { setError(errorMessage(e)); }
          })}
          className="rounded p-1.5 text-red-600 hover:bg-red-50"
          aria-label={t(lang, "confirmDeleteAria")}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        </button>
        <button type="button" onClick={() => { setConfirm(false); setError(""); }} className="rounded p-1.5 text-muted hover:bg-bg" aria-label={t(lang, "cancelAria")}><X className="h-4 w-4" /></button>
        {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
      </span>
    );
  }
  return <button type="button" onClick={() => setConfirm(true)} className="rounded p-1.5 text-muted hover:bg-bg hover:text-red-600" aria-label={t(lang, "deleteAria")}><Trash2 className="h-4 w-4" /></button>;
}

function ExpenseForm({
  employeeId, expense, uploadsEnabled, lang, onDone, onCancel,
}: {
  employeeId: string;
  expense: Expense | null;
  uploadsEnabled: boolean;
  lang: Lang;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [category, setCategory] = useState<MiscCategory>((expense?.category as MiscCategory) ?? "PARKING");
  const [customCategory, setCustomCategory] = useState(expense?.customCategory ?? "");
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "");
  const [workDate, setWorkDate] = useState(expense?.workDate ?? todayKey());
  const [description, setDescription] = useState(expense?.description ?? "");
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [bill, setBill] = useState<BillMetaValue | null>(null); // newly uploaded
  const [proofUploads, setProofUploads] = useState<{ id: number; file: BillMetaValue | null }[]>([]);
  const [nextProofId, setNextProofId] = useState(0);
  const [removeExisting, setRemoveExisting] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const uid = useId();
  const fid = (name: string) => `${uid}-${name}`;

  const hasExistingBill = !!expense?.billPath && !removeExisting;
  const savedProofCount = (expense?.proofs.length ?? 0) + Number(hasExistingBill);
  const newPrimaryProofCount = Number(!!bill && (!expense?.billPath || removeExisting));
  const proofCount = savedProofCount + newPrimaryProofCount + proofUploads.length;
  const canUploadPrimary = expense?.billPath
    ? replacing || removeExisting
    : proofCount < MAX_PROOF_FILES;

  function submit() {
    setError("");
    const amountNum = parseFloat(amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) { setError(t(lang, "enterAmountPositive")); return; }
    if (amountNum > 1_000_000) { setError(t(lang, "amountTooLarge")); return; }
    if (category === "OTHER" && !customCategory.trim()) { setError(t(lang, "enterCustomCategoryError")); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) { setError(t(lang, "chooseValidDate")); return; }
    if (workDate > todayKey()) { setError(t(lang, "dateNotFuture")); return; }
    if (proofUploads.some((upload) => !upload.file)) {
      setError(t(lang, "finishProofUpload"));
      return;
    }

    const payload = {
      employeeId,
      category,
      customCategory: category === "OTHER" ? customCategory.trim() : undefined,
      amount: amountNum,
      description: description || undefined,
      notes: notes || undefined,
      workDate,
      bill: bill ?? undefined,
      proofs: proofUploads.flatMap((upload) => upload.file ? [upload.file] : []),
      removeBill: expense ? (removeExisting && !bill) : undefined,
    };

    start(async () => {
      try {
        if (expense) await updateMiscExpense(expense.id, payload);
        else await addMiscExpense(payload);
        onDone();
      } catch (e) {
        setError(errorMessage(e));
      }
    });
  }

  return (
    <div className="rounded-lg border p-3 space-y-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Receipt className="h-4 w-4 text-brand" /> {expense ? t(lang, "editExpense") : t(lang, "newExpense")}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor={fid("category")}>{t(lang, "category")}</label>
          <select id={fid("category")} className="input" value={category} onChange={(e) => setCategory(e.target.value as MiscCategory)}>
            {MISC_CATEGORIES.map((c) => <option key={c} value={c}>{MISC_CATEGORY_LABEL[c]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={fid("date")}>{t(lang, "date")}</label>
          <input type="date" id={fid("date")} className="input" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
        </div>
      </div>
      {category === "OTHER" && (
        <div>
          <label className="label" htmlFor={fid("customCategory")}>{t(lang, "customCategory")}</label>
          <input id={fid("customCategory")} className="input" placeholder={t(lang, "enterCategoryPlaceholder")} value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} />
        </div>
      )}
      <div>
        <label className="label" htmlFor={fid("amount")}>{t(lang, "amount")}</label>
        <input type="number" min="0" step="0.01" inputMode="decimal" id={fid("amount")} className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor={fid("description")}>{t(lang, "description")}</label>
        <input id={fid("description")} className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t(lang, "optional")} />
      </div>
      <div>
        <label className="label" htmlFor={fid("notes")}>{t(lang, "notes")}</label>
        <input id={fid("notes")} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t(lang, "optional")} />
      </div>

      {/* Bill / attachment */}
      <div>
        <label className="label">{t(lang, "billAttachment")}</label>
        {!uploadsEnabled ? (
          <p className="text-xs text-muted">{t(lang, "billDisabledNote")}</p>
        ) : hasExistingBill && !replacing && !bill ? (
          <div className="flex items-center justify-between gap-2 rounded-md border p-2">
            <span className="inline-flex items-center gap-1.5 min-w-0 text-sm">
              <Paperclip className="h-3.5 w-3.5 text-green-600 shrink-0" />
              <span className="truncate">{expense?.billName ?? t(lang, "billAttached")}</span>
            </span>
            <span className="flex items-center gap-3 shrink-0">
              <BillActions entity="misc" id={expense!.id} name={expense?.billName} type={expense?.billType} compact lang={lang} />
              <button type="button" onClick={() => setReplacing(true)} className="text-xs text-brand">{t(lang, "replaceLabel")}</button>
              <button type="button" onClick={() => { setRemoveExisting(true); setReplacing(false); }} className="text-xs text-red-600">{t(lang, "removeLabel")}</button>
            </span>
          </div>
        ) : canUploadPrimary ? (
          <>
            <BillUpload employeeId={employeeId} onChange={(m) => setBill(m)} lang={lang} />
            {(replacing || removeExisting) && expense?.billPath && (
              <button type="button" onClick={() => { setReplacing(false); setRemoveExisting(false); setBill(null); }} className="mt-1 text-xs text-muted">{t(lang, "keepExistingBill")}</button>
            )}
          </>
        ) : null}
        {uploadsEnabled && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-muted">{t(lang, "proofFilesLimit", { count: String(MAX_PROOF_FILES) })}</p>
            {expense?.proofs.map((proof) => (
              <div key={proof.id} className="flex items-center justify-between gap-2 rounded-md border p-2">
                <span className="truncate text-sm">{proof.name}</span>
                <BillActions entity="misc-proof" id={proof.id} name={proof.name} type={proof.type} compact lang={lang} />
              </div>
            ))}
            {proofUploads.map((upload) => (
              <BillUpload
                key={upload.id}
                employeeId={employeeId}
                disabled={pending}
                onChange={(file) => {
                  if (file) {
                    setProofUploads((current) => current.map((item) => item.id === upload.id ? { ...item, file } : item));
                  } else {
                    setProofUploads((current) => current.filter((item) => item.id !== upload.id));
                  }
                }}
                lang={lang}
              />
            ))}
            {proofCount < MAX_PROOF_FILES && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setProofUploads((current) => [...current, { id: nextProofId, file: null }]);
                  setNextProofId((id) => id + 1);
                }}
                className="btn-ghost text-xs"
              >
                <Plus className="h-3.5 w-3.5" /> {t(lang, "addProofFile")}
              </button>
            )}
          </div>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={submit} disabled={pending} className="btn-primary text-sm flex-1">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} {expense ? t(lang, "saveChanges") : t(lang, "addExpense")}
        </button>
        <button type="button" onClick={onCancel} className={cn("btn-ghost text-sm")}>{t(lang, "cancel")}</button>
      </div>
    </div>
  );
}
