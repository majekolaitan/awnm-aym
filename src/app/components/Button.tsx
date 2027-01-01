import type { ComponentChildren, JSX } from 'preact';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'dangerFilled';

function buttonClassName({
  variant,
  fullWidth,
  autoWidthOnDesktop,
  compact,
  className,
}: {
  variant: ButtonVariant;
  fullWidth: boolean;
  autoWidthOnDesktop: boolean;
  compact: boolean;
  className?: string;
}): string {
  return [
    styles.btn,
    styles[variant],
    fullWidth ? styles.full : '',
    autoWidthOnDesktop ? styles.autoWidth : '',
    compact ? styles.compact : '',
    className || '',
  ]
    .filter(Boolean)
    .join(' ');
}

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
  const cls = buttonClassName({ variant, fullWidth, autoWidthOnDesktop, compact, className });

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

export function LinkButton({
  href,
  variant = 'secondary',
  fullWidth = false,
  autoWidthOnDesktop = false,
  compact = false,
  target,
  rel,
  download,
  onClick,
  children,
  className,
  ...rest
}: {
  href: string;
  variant?: ButtonVariant;
  fullWidth?: boolean;
  autoWidthOnDesktop?: boolean;
  compact?: boolean;
  target?: string;
  rel?: string;
  download?: boolean | string;
  onClick?: JSX.IntrinsicElements['a']['onClick'];
  children: ComponentChildren;
  className?: string;
  'aria-label'?: string;
}) {
  const cls = buttonClassName({ variant, fullWidth, autoWidthOnDesktop, compact, className });

  return (
    <a
      href={href}
      class={cls}
      target={target}
      rel={rel}
      download={download}
      onClick={onClick}
      {...rest}
    >
      {children}
    </a>
  );
}
