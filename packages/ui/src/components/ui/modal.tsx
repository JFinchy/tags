"use client";

import * as React from "react";
import { cn } from "../../lib/utils";

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  preventOutsideClick?: boolean;
}

/**
 * Modal component using DaisyUI styling with outside click handling
 * 
 * @example
 * <Modal isOpen={isOpen} onClose={handleClose}>
 *   <div className="modal-box">
 *     <h3>Modal Title</h3>
 *     <p>Modal content</p>
 *     <div className="modal-action">
 *       <button className="btn" onClick={handleClose}>Close</button>
 *     </div>
 *   </div>
 * </Modal>
 */
export function Modal({ 
  isOpen, 
  onClose, 
  children, 
  className,
  preventOutsideClick = false
}: ModalProps) {
  const modalRef = React.useRef<HTMLDivElement>(null);

  // Handle outside click
  const handleOutsideClick = React.useCallback((e: MouseEvent) => {
    if (preventOutsideClick) return;
    
    // If the click is on the modal backdrop (not on modal content)
    if (modalRef.current && e.target === modalRef.current) {
      onClose();
    }
  }, [onClose, preventOutsideClick]);

  // Add event listener on mount, remove on unmount
  React.useEffect(() => {
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      
      // Prevent body scrolling when modal is open
      document.body.style.overflow = 'hidden';
    }
    
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      
      // Restore body scrolling when modal is closed
      document.body.style.overflow = '';
    };
  }, [isOpen, handleOutsideClick]);

  if (!isOpen) return null;

  return (
    <div 
      ref={modalRef}
      className={cn("modal modal-open", className)}
      data-testid="modal-backdrop"
    >
      {children}
    </div>
  );
}

export default Modal;
