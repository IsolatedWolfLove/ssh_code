import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface ModalProps {
  children: ReactNode;
  className?: string;
  labelledBy: string;
  onDismiss?: () => void;
  dismissOnBackdrop?: boolean;
  alert?: boolean;
}

/** Let the webview manage focus, keyboard traversal and stacked modal dialogs. */
export function Modal({ children, className, labelledBy, onDismiss, dismissOnBackdrop = true, alert }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      role={alert ? 'alertdialog' : 'dialog'}
      aria-labelledby={labelledBy}
      className="dialog-backdrop"
      onCancel={event => {
        event.preventDefault();
        onDismiss?.();
      }}
      onMouseDown={event => {
        if (dismissOnBackdrop && event.target === event.currentTarget) onDismiss?.();
      }}
    >
      <div className={`dialog-card ${className ?? ''}`}>{children}</div>
    </dialog>
  );
}
