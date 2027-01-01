import { formatBytes } from '@shared/format';
import { Button } from './Button';
import { Icon } from './Icon';
import styles from './FilePicker.module.css';

export function FilePicker({
  id,
  accept,
  label = 'Choose file',
  disabled = false,
  selectedFileName,
  selectedFileSize,
  previewUrl,
  onSelect,
  onClear,
}: {
  id: string;
  accept: string;
  label?: string;
  disabled?: boolean;
  selectedFileName?: string | null;
  selectedFileSize?: number | null;
  previewUrl?: string | null;
  onSelect: (file: File | undefined) => void;
  onClear?: () => void;
}) {
  return (
    <div class={styles.wrap}>
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        class={styles.input}
        onChange={(e) => {
          const input = e.currentTarget as HTMLInputElement;
          onSelect(input.files?.[0]);
          input.value = '';
        }}
      />
      <label
        for={id}
        class={`${styles.trigger} ${disabled ? styles.triggerDisabled : ''}`}
      >
        <Icon name="download" size={18} />
        <span>{label}</span>
      </label>

      {previewUrl && <img src={previewUrl} alt="Selected image preview" class={styles.thumb} />}

      {selectedFileName && (
        <div class={styles.previewRow}>
          <span class={styles.fileMeta}>
            {selectedFileName}
            {selectedFileSize ? ` (${formatBytes(selectedFileSize)})` : ''}
          </span>
          {onClear && (
            <Button variant="quiet" compact disabled={disabled} onClick={onClear}>
              Remove
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
