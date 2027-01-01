import { useState } from 'preact/hooks';
import { UNIT_LEVEL_LABELS } from '@shared/constants';
import { EXPECTED_PARENT_LEVEL } from '@shared/permissions';
import type { UnitAdminView, UnitLevel } from '@shared/types';
import { useApp } from '../../../context';
import { apiRequest } from '../../../lib/api';
import { Button } from '../../../components/Button';
import { Checkbox, Field, SelectInput, TextArea, TextInput } from '../../../components/Field';
import { Sheet } from '../../../components/Sheet';
import styles from '../AdminScreen.module.css';

interface Props {
  units: ReadonlyArray<UnitAdminView>;
  onChanged: () => Promise<void>;
}

export function UnitsTab({ units, onChanged }: Props) {
  const { showToast } = useApp();
  const [csvText, setCsvText] = useState('');

  // Add / edit unit modal
  const [unitSheetOpen, setUnitSheetOpen] = useState(false);
  const [editUnit, setEditUnit] = useState<UnitAdminView | null>(null);
  const [unitName, setUnitName] = useState('');
  const [unitLevel, setUnitLevel] = useState<UnitLevel>('church');
  const [unitParentId, setUnitParentId] = useState('');
  const [unitActive, setUnitActive] = useState(true);

  const importCsv = async (e: Event) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ created: number }>('/api/admin/units/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csv: csvText }),
      });
      setCsvText('');
      showToast(`Imported ${res.created} units.`);
      await onChanged();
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
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save unit.', 'danger');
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
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update unit.', 'danger');
    }
  };

  const expectedParent = EXPECTED_PARENT_LEVEL[unitLevel];
  const parentOptions =
    expectedParent === null
      ? []
      : units.filter(
          (u) =>
            u.level === expectedParent &&
            u.id !== editUnit?.id &&
            (u.active || u.id === editUnit?.parentId),
        );

  return (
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
            onChange={(e) => void handleCsvFile((e.currentTarget as HTMLInputElement).files?.[0])}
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
    </div>
  );
}