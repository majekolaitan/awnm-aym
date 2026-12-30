import type { ComponentChildren, JSX } from 'preact';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'dangerFilled';

export function Button({
  variant = 'secondary',
  fullWidth = false,
  autoWidthOnDesktop = false,
  compact = false,
  loading = false,
  loadingText,
  disabled,
  type = 'button',
  onClick,
  children,
  className,
  ...rest
}: {
  variant?: ButtonVariant;
  fullWidth?: boolean;
  autoWidthOnDesktop?: boolean;
  compact?: boolean;
  loading?: boolean;
  loadingText?: string;
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
  onClick?: JSX.IntrinsicElements['button']['onClick'];
  children: ComponentChildren;
  className?: string;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
}) {
  const cls = [
    styles.btn,
    styles[variant],
    fullWidth ? styles.full : '',
    autoWidthOnDesktop ? styles.autoWidth : '',
    compact ? styles.compact : '',
    className || '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      class={cls}
      disabled={disabled || loading}
      onClick={onClick}
      {...rest}
    >
      {loading && loadingText ? loadingText : children}
    </button>
  );
}
