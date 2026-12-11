import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface DropdownTriggerState {
  isOpen: boolean;
  toggle: () => void;
}

export interface DropdownHelpers {
  close: () => void;
}

export interface DropdownProps {
  trigger: React.ReactNode | ((state: DropdownTriggerState) => React.ReactNode);
  children: React.ReactNode | ((helpers: DropdownHelpers) => React.ReactNode);
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: 'left' | 'right';
  className?: string;
  menuClassName?: string;
  ariaLabel?: string;
  usePortal?: boolean;
}

interface MenuPosition {
  top: number;
  left: number;
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
  } else {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

export const Dropdown: React.FC<DropdownProps> = ({
  trigger,
  children,
  open: controlledOpen,
  onOpenChange,
  align = 'right',
  className,
  menuClassName,
  ariaLabel,
  usePortal = true,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const close = useCallback(() => {
    setOpen(false);
  }, [setOpen]);

  const toggle = useCallback(() => {
    setOpen(!isOpen);
  }, [isOpen, setOpen]);

  const updatePosition = useCallback(() => {
    if (!usePortal || !isOpen) return;
    const anchor = triggerRef.current ?? containerRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuWidth = menuEl?.offsetWidth || 190;
    const menuHeight = menuEl?.offsetHeight || 200;
    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 768;

    const rawLeft = align === 'left' ? rect.left : rect.right - menuWidth;
    const clampedLeft = Math.min(Math.max(8, rawLeft), Math.max(8, viewportW - menuWidth - 8));

    const fitsBelow = rect.bottom + 6 + menuHeight <= viewportH - 8;
    const rawTop = fitsBelow ? rect.bottom + 6 : rect.top - menuHeight - 6;
    const clampedTop = Math.min(Math.max(8, rawTop), Math.max(8, viewportH - menuHeight - 8));

    setMenuPos({ top: clampedTop, left: clampedLeft });
  }, [align, isOpen, usePortal]);

  useLayoutEffect(() => {
    if (!isOpen || !usePortal) return;
    updatePosition();
  }, [isOpen, usePortal, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      close();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => updatePosition();

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('click', handleOutside);
    document.addEventListener('keydown', handleKeyDown, { capture: true });
    if (usePortal) {
      window.addEventListener('resize', handleReposition);
      window.addEventListener('scroll', handleReposition, true);
    }

    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('click', handleOutside);
      document.removeEventListener('keydown', handleKeyDown, { capture: true });
      if (usePortal) {
        window.removeEventListener('resize', handleReposition);
        window.removeEventListener('scroll', handleReposition, true);
      }
    };
  }, [isOpen, close, updatePosition, usePortal]);

  const renderTrigger = () => {
    const rawTrigger = typeof trigger === 'function' ? trigger({ isOpen, toggle }) : trigger;
    if (React.isValidElement<Record<string, any>>(rawTrigger)) {
      const existingOnClick = rawTrigger.props.onClick;
      const existingRef =
        (rawTrigger.props.ref as React.Ref<HTMLElement> | undefined) ??
        (rawTrigger as unknown as { ref?: React.Ref<HTMLElement> }).ref;
      return React.cloneElement(rawTrigger, {
        ref: (node: HTMLElement | null) => {
          triggerRef.current = node;
          assignRef(existingRef, node);
        },
        'aria-haspopup': 'menu',
        'aria-expanded': isOpen,
        onClick: (e: React.MouseEvent) => {
          existingOnClick?.(e);
          if (!e.defaultPrevented && typeof trigger !== 'function') {
            toggle();
          }
        },
      });
    }
    return (
      <button
        ref={(node) => {
          triggerRef.current = node;
        }}
        type="button"
        className="btn-secondary"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={toggle}
      >
        {rawTrigger}
      </button>
    );
  };

  const menuClasses = [
    'dropdown-menu',
    align === 'left' ? 'is-left' : '',
    menuClassName || '',
  ]
    .filter(Boolean)
    .join(' ');

  const menuStyle: React.CSSProperties | undefined =
    usePortal && menuPos
      ? {
          position: 'fixed',
          top: menuPos.top,
          left: menuPos.left,
          right: 'auto',
        }
      : usePortal
        ? { position: 'fixed', top: 0, left: 0, right: 'auto' }
        : undefined;

  const menuContent = isOpen ? (
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      className={menuClasses}
      style={menuStyle}
    >
      {typeof children === 'function' ? children({ close }) : children}
    </div>
  ) : null;

  return (
    <div ref={containerRef} className={className ? `dropdown ${className}` : 'dropdown'}>
      {renderTrigger()}
      {menuContent && usePortal && typeof document !== 'undefined'
        ? createPortal(menuContent, document.body)
        : menuContent}
    </div>
  );
};
