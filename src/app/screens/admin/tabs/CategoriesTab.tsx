import { useState } from 'preact/hooks';
import { CATEGORY_PALETTE } from '@shared/constants';
import { catDataAttr } from '@shared/format';
import type { Category } from '@shared/types';
import { useApp } from '../../../context';
import { apiRequest } from '../../../lib/api';
import { CategoryTag } from '../../../components/Badge';
import { Button } from '../../../components/Button';
import { Checkbox, Field, TextInput } from '../../../components/Field';
import { Sheet } from '../../../components/Sheet';
import styles from '../AdminScreen.module.css';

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

interface Props {
  categories: ReadonlyArray<Category>;
  onChanged: () => Promise<void>;
}

export function CategoriesTab({ categories, onChanged }: Props) {
  const { showToast } = useApp();
  const [catName, setCatName] = useState('');
  const [catColour, setCatColour] = useState<string>(CATEGORY_PALETTE[0]);

  // Edit category modal
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatColour, setEditCatColour] = useState<string>(CATEGORY_PALETTE[0]);
  const [editCatActive, setEditCatActive] = useState(true);

  const addCategory = async (e: Event) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, colour: catColour, active: true }),
      });
      setCatName('');
      showToast('Category added.');
      await onChanged();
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
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update category.', 'danger');
    }
  };

  return (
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
        <Field id="cat-colour" label={`Colour: ${PALETTE_LABELS[catColour] ?? catColour}`}>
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
              <span class={`muted ${styles.rowMeta}`}>{cat.active ? 'Active' : 'Inactive'}</span>
              <Button variant="secondary" compact onClick={() => openEditCategory(cat)}
                aria-label={`Edit ${cat.name}`}>
                Edit
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Sheet open={editCat !== null} title="Edit category" onClose={() => setEditCat(null)}>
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