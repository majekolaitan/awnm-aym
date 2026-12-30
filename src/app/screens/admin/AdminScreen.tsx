import { useEffect, useState } from 'preact/hooks';
import { CATEGORY_PALETTE, UNIT_LEVEL_LABELS } from '@shared/constants';
import { catDataAttr, formatBytes, formatDateTime } from '@shared/format';
import type { AuditEntry, Category, UnitAdminView, UnitLevel, UsageSummary } from '@shared/types';
import { useApp } from '../../context';
import { apiRequest } from '../../lib/api';
import { Button } from '../../components/Button';
import { CategoryTag } from '../../components/Badge';
import { Checkbox, Field, SelectInput, TextArea, TextInput } from '../../components/Field';
import { AppHeader } from '../../components/Nav';
import { Sheet } from '../../components/Sheet';
import { Banner, ErrorState, ListSkeleton } from '../../components/States';
import styles from './AdminScreen.module.css';

type AdminTab = 'usage' | 'units' | 'categories' | 'audit';

const PALETTE_LABELS: Record<string, string> = {
  '#1D4ED8': 'Royal Blue',
  '#15803D': 'Forest Green',
  '#7C3AED': 'Violet',
  '#B45309': 'Amber',
  '#4D7C0F': 'Olive Green',
  '#0F766E': 'Teal',
  '#0369A1': 'Ocean Blue',
  '#BE123C': 'Crimson',
  '#6D28D9': 'Purple',
  '#A16207': 'Gold',
  '#C2410C': 'Burnt Orange',
  '#047857': 'Emerald',
  '#4B5563': 'Slate Grey',
};

function UsageMeter({
  label,
  used,
  limit,
  format,
}: {
  label: string;
  used: number;
  limit: number;
  format: (n: number) => string;
}) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const meterCls = [
    styles.meter,
    pct >= 90 ? styles.meterDanger : pct >= 70 ? styles.meterWarn : '',
  ]
    .filter(Boolean)
    .join(' ');
  const pctCls = [
    styles.meterPct,
    pct >= 90 ? styles.meterPctDanger : pct >= 70 ? styles.meterPctWarn : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div class={meterCls}>
      <div class={styles.meterHead}>
        <span>{label}</span>
        <span class={`tabular ${pctCls}`}>{pct}%</span>
      </div>
      <div class={`muted tabular ${styles.meterSub}`}>
        {format(used)} of {format(limit)}
      </div>
    </div>
  );
}

function ColourSwatches({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (hex: string) => void;
}) {
  return (
    <div class={styles.swatches} role="radiogroup" aria-label="Category colour">
      {CATEGORY_PALETTE.map((hex) => {
        const isSel = selected.toUpperCase() === hex.toUpperCase();
        return (
          <button
            key={hex}
            type="button"
            role="radio"
            aria-checked={isSel}
            aria-label={PALETTE_LABELS[hex] ?? hex}
            class={`${styles.swatchBtn} ${isSel ? styles.swatchSelected : ''}`}
            data-cat={catDataAttr(hex)}
            onClick={() => onSelect(hex)}
          >
            <span class={styles.swatchDot} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

export default function AdminScreen() {
  const { refreshCatalogue, showToast } = useApp();
  const [tab, setTab] = useState<AdminTab>('usage');
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [units, setUnits] = useState<UnitAdminView[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [csvText, setCsvText] = useState('');
  const [catName, setCatName] = useState('');
  const [catColour, setCatColour] = useState<string>(CATEGORY_PALETTE[0]);

  // Edit category modal
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatColour, setEditCatColour] = useState<string>(CATEGORY_PALETTE[0]);
  const [editCatActive, setEditCatActive] = useState(true);

  // Add / edit unit modal
  const [unitSheetOpen, setUnitSheetOpen] = useState(false);
  const [editUnit, setEditUnit] = useState<UnitAdminView | null>(null);
  const [unitName, setUnitName] = useState('');
  const [unitLevel, setUnitLevel] = useState<UnitLevel>('church');
  const [unitParentId, setUnitParentId] = useState('');
  const [unitActive, setUnitActive] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [uRes, unRes, cRes, aRes] = await Promise.all([
        apiRequest<UsageSummary>('/api/admin/usage'),
        apiRequest<{ units: UnitAdminView[] }>('/api/admin/units'),
        apiRequest<{ categories: Category[] }>('/api/admin/categories'),
        apiRequest<{ entries: AuditEntry[] }>('/api/admin/audit'),
      ]);
      setUsage(uRes);
      setUnits(unRes.units);
      setCategories(cRes.categories);
      setAudit(aRes.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access required.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const importCsv = async (e: Event) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ created: number }>('/api/admin/units/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csv: csvText }),
      });
      setCsvText('');
      showToast(`Imported ${res.created} units.`);
      await refreshCatalogue(true);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import failed.', 'danger');
    }
  };

  const handleCsvFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
    } catch {
      showToast('Could not read CSV file.', 'danger');
    }
  };

  const openAddUnit = () => {
    setEditUnit(null);
    setUnitName('');
    setUnitLevel('zone');
    const mission = units.find((u) => u.level === 'mission');
    setUnitParentId(mission?.id ?? '');
    setUnitActive(true);
    setUnitSheetOpen(true);
  };

  const openEditUnit = (u: UnitAdminView) => {
    setEditUnit(u);
    setUnitName(u.name);
    setUnitLevel(u.level);
    setUnitParentId(u.parentId ?? '');
    setUnitActive(u.active);
    setUnitSheetOpen(true);
  };

  const saveUnit = async (e: Event) => {
    e.preventDefault();
    try {
      if (editUnit) {
        await apiRequest(`/api/admin/units/${encodeURIComponent(editUnit.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            level: editUnit.level,
            name: unitName,
            parentId: unitParentId || null,
            active: unitActive,
          }),
        });
        showToast('Unit updated.');
      } else {
        await apiRequest('/api/admin/units', {
          method: 'POST',
          body: JSON.stringify({
            level: unitLevel,
            name: unitName,
            parentId: unitParentId || null,
            active: unitActive,
          }),
        });
        showToast('Unit created.');
      }
      setUnitSheetOpen(false);
      await refreshCatalogue(true);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save unit.', 'danger');
    }
  };

  const addCategory = async (e: Event) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, colour: catColour, active: true }),
      });
      setCatName('');
      showToast('Category added.');
      await refreshCatalogue(true);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add category.', 'danger');
    }
  };

  const openEditCategory = (cat: Category) => {
    setEditCat(cat);
    setEditCatName(cat.name);
    setEditCatColour(cat.colour);
    setEditCatActive(cat.active);
  };

  const saveCategory = async (e: Event) => {
    e.preventDefault();
    if (!editCat) return;
    try {
      await apiRequest(`/api/admin/categories/${encodeURIComponent(editCat.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editCatName,
          colour: editCatColour,
          active: editCatActive,
        }),
      });
      setEditCat(null);
      showToast('Category updated.');
      await refreshCatalogue(true);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update category.', 'danger');
    }
  };

  const toggleUnitActive = async (u: UnitAdminView) => {
    try {
      await apiRequest(`/api/admin/units/${encodeURIComponent(u.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          level: u.level,
          name: u.name,
          parentId: u.parentId,
          active: !u.active,
        }),
      });
      showToast(u.active ? 'Unit deactivated.' : 'Unit activated.');
      await refreshCatalogue(true);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update unit.', 'danger');
    }
  };

  const parentOptions = units.filter((u) => {
    if (unitLevel === 'zone') return u.level === 'mission';
    if (unitLevel === 'district') return u.level === 'zone';
    if (unitLevel === 'church') return u.level === 'district';
    return u.id !== editUnit?.id;
  });

  return (
    <div>
      <AppHeader backHref="/manage" title="Admin" />
      <div class="container-reading stack-4">
        <div class={styles.tabs}>
          {(['usage', 'units', 'categories', 'audit'] as AdminTab[]).map((t) => (
            <Button
              key={t}
              variant={tab === t ? 'primary' : 'secondary'}
              compact
              onClick={() => setTab(t)}
            >
              {t === 'usage'
                ? 'Usage'
                : t === 'units'
                  ? 'Units'
                  : t === 'categories'
                    ? 'Categories'
                    : 'Audit log'}
            </Button>
          ))}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : loading ? (
          <ListSkeleton count={4} />
        ) : tab === 'usage' && usage ? (
          <div class="stack-3">
            <UsageMeter
              label="Emails sent today (UTC)"
              used={usage.emailsSentToday}
              limit={usage.emailsLimit}
              format={(n) => String(n)}
            />
            <UsageMeter
              label="File storage (KV)"
              used={usage.kvBytesUsed}
              limit={usage.kvBytesLimit}
              format={formatBytes}
            />
            <UsageMeter
              label="Public catalogue (gzip)"
              used={usage.catalogueBytes}
              limit={usage.catalogueBytesLimit}
              format={formatBytes}
            />
            <Banner tone={usage.failedJobsCount > 0 ? 'warn' : 'neutral'} icon="bell">
              Failed jobs: {usage.failedJobsCount}
              {usage.lastJobRunAt ? ` · Last run ${formatDateTime(usage.lastJobRunAt)}` : ''}
            </Banner>
          </div>
        ) : tab === 'units' ? (
          <div class="stack-4">
            <Button variant="primary" fullWidth onClick={openAddUnit}>
              Add unit
            </Button>

            <form class="stack-3" onSubmit={(e) => void importCsv(e)}>
              <h2>Import units from CSV</h2>
              <Field id="unit-csv-file" label="Choose CSV file (optional)">
                <input
                  id="unit-csv-file"
                  type="file"
                  accept=".csv,text/csv"
                  class={styles.fileInput}
                  onChange={(e) =>
                    void handleCsvFile((e.currentTarget as HTMLInputElement).files?.[0])
                  }
                />
              </Field>
              <Field
                id="unit-csv"
                label="CSV rows (zone,district,church)"
                hint="Example: Kubwa Zone,Kubwa District,Kubwa Central"
              >
                <TextArea
                  id="unit-csv"
                  value={csvText}
                  onInput={(e) => setCsvText((e.currentTarget as HTMLTextAreaElement).value)}
                />
              </Field>
              <Button type="submit" variant="secondary" fullWidth>
                Import CSV
              </Button>
            </form>

            <section class="stack-2">
              <h2>All units ({units.length})</h2>
              {units.map((u) => (
                <div key={u.id} class={styles.row}>
                  <div>
                    <strong>{u.name}</strong>
                    <div class={`muted ${styles.rowMeta}`}>
                      {UNIT_LEVEL_LABELS[u.level]} · {u.activeLeaderCount} leaders
                      {u.active ? '' : ' · Inactive'}
                    </div>
                  </div>
                  <div class={styles.rowActions}>
                    <Button variant="secondary" compact onClick={() => openEditUnit(u)}>
                      Edit
                    </Button>
                    <Button variant="secondary" compact onClick={() => void toggleUnitActive(u)}>
                      {u.active ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                </div>
              ))}
            </section>
          </div>
        ) : tab === 'categories' ? (
          <div class="stack-4">
            <form class="stack-3" onSubmit={(e) => void addCategory(e)}>
              <h2>Add category</h2>
              <Field id="cat-name" label="Name" required>
                <TextInput
                  id="cat-name"
                  required
                  value={catName}
                  onInput={(e) => setCatName((e.currentTarget as HTMLInputElement).value)}
                />
              </Field>
              <Field
                id="cat-colour"
                label={`Colour: ${PALETTE_LABELS[catColour] ?? catColour}`}
              >
                <ColourSwatches selected={catColour} onSelect={setCatColour} />
              </Field>
              <Button type="submit" variant="primary" fullWidth>
                Add category
              </Button>
            </form>

            <div>
              {categories.map((cat) => (
                <div key={cat.id} class={styles.row}>
                  <CategoryTag name={cat.name} colour={cat.colour} />
                  <div class={styles.rowActions}>
                    <span class={`muted ${styles.rowMeta}`}>
                      {cat.active ? 'Active' : 'Inactive'}
                    </span>
                    <Button variant="secondary" compact onClick={() => openEditCategory(cat)}>
                      Edit
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div>
            {audit.map((entry) => (
              <div key={entry.id} class={styles.auditItem}>
                <div>
                  <strong>{entry.action}</strong> — {entry.actorLabel}
                </div>
                {entry.details && <div class="muted">{entry.details}</div>}
                <div class={`muted tabular ${styles.auditTime}`}>
                  {formatDateTime(entry.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Sheet
        open={unitSheetOpen}
        title={editUnit ? 'Edit unit' : 'Add unit'}
        onClose={() => setUnitSheetOpen(false)}
      >
        <form class="stack-3" onSubmit={(e) => void saveUnit(e)}>
          {!editUnit && (
            <Field id="un-level" label="Level" required>
              <SelectInput
                id="un-level"
                value={unitLevel}
                onChange={(e) => {
                  const next = (e.currentTarget as HTMLSelectElement).value as UnitLevel;
                  setUnitLevel(next);
                  setUnitParentId('');
                }}
              >
                <option value="zone">Zone</option>
                <option value="district">District</option>
                <option value="church">Local Church</option>
              </SelectInput>
            </Field>
          )}
          <Field id="un-name" label="Unit name" required>
            <TextInput
              id="un-name"
              required
              value={unitName}
              onInput={(e) => setUnitName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          {parentOptions.length > 0 && (
            <Field id="un-parent" label="Parent unit">
              <SelectInput
                id="un-parent"
                value={unitParentId}
                onChange={(e) => setUnitParentId((e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="">Choose parent...</option>
                {parentOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({UNIT_LEVEL_LABELS[p.level]})
                  </option>
                ))}
              </SelectInput>
            </Field>
          )}
          <Checkbox
            id="un-active"
            checked={unitActive}
            onChange={setUnitActive}
            label="Active"
          />
          <Button type="submit" variant="primary" fullWidth>
            Save unit
          </Button>
        </form>
      </Sheet>

      <Sheet
        open={editCat !== null}
        title="Edit category"
        onClose={() => setEditCat(null)}
      >
        <form class="stack-3" onSubmit={(e) => void saveCategory(e)}>
          <Field id="ecat-name" label="Name" required>
            <TextInput
              id="ecat-name"
              required
              value={editCatName}
              onInput={(e) => setEditCatName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <Field
            id="ecat-colour"
            label={`Colour: ${PALETTE_LABELS[editCatColour] ?? editCatColour}`}
          >
            <ColourSwatches selected={editCatColour} onSelect={setEditCatColour} />
          </Field>
          <Checkbox
            id="ecat-active"
            checked={editCatActive}
            onChange={setEditCatActive}
            label="Active"
          />
          <Button type="submit" variant="primary" fullWidth>
            Save category
          </Button>
        </form>
      </Sheet>
    </div>
  );
}
