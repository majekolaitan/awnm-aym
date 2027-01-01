import { cloneElement, isValidElement, type ComponentChildren, type JSX, type VNode } from 'preact';
import { Icon } from './Icon';
import styles from './Field.module.css';

export function Field({
  id,
  label,
  hint,
  error,
  required,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ComponentChildren;
}) {
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = errId ?? hintId;

  const enhancedChildren = (() => {
    if (!describedBy) return children;
    if (isValidElement(children)) {
      const vnode = children as VNode<{ 'aria-describedby'?: string }>;
      if (vnode.props['aria-describedby']) return children;
      return cloneElement(vnode, { 'aria-describedby': describedBy });
    }
    return children;
  })();

  return (
    <div class={styles.field}>
      <label class={styles.label} for={id}>
        {label}
        {required ? ' *' : ''}
      </label>
      {enhancedChildren}
      {hint && !error && (
        <p id={hintId} class={styles.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} class={styles.error} role="alert">
          <Icon name="alertTriangle" size={16} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function TextInput({
  invalid,
  className,
  ...props
}: JSX.IntrinsicElements['input'] & { invalid?: boolean; className?: string }) {
  return (
    <input
      {...(props as JSX.IntrinsicElements['input'])}
      class={`${styles.input} ${invalid ? styles.invalid : ''} ${className ?? ''}`}
      aria-invalid={invalid || undefined}
    />
  );
}

export function SelectInput({
  invalid,
  className,
  children,
  ...props
}: JSX.IntrinsicElements['select'] & {
  invalid?: boolean;
  className?: string;
  children: ComponentChildren;
}) {
  return (
    <select
      {...(props as JSX.IntrinsicElements['select'])}
      class={`${styles.select} ${invalid ? styles.invalid : ''} ${className ?? ''}`}
      aria-invalid={invalid || undefined}
    >
      {children}
    </select>
  );
}

export function TextArea({
  invalid,
  className,
  ...props
}: JSX.IntrinsicElements['textarea'] & { invalid?: boolean; className?: string }) {
  return (
    <textarea
      {...(props as JSX.IntrinsicElements['textarea'])}
      class={`${styles.textarea} ${invalid ? styles.invalid : ''} ${className ?? ''}`}
      aria-invalid={invalid || undefined}
    />
  );
}

export function Checkbox({
  id,
  checked,
  onChange,
  label,
  error,
  disabled,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ComponentChildren;
  error?: string;
  disabled?: boolean;
}) {
  const errId = error ? `${id}-err` : undefined;
  return (
    <div>
      <label class={styles.checkRow} for={id}>
        <input
          id={id}
          type="checkbox"
          class={styles.checkbox}
          checked={checked}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={errId}
          onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
        />
        <span class={styles.checkLabel}>{label}</span>
      </label>
      {error && (
        <p id={errId} class={styles.error} role="alert">
          <Icon name="alertTriangle" size={16} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
