"use client";

import type { ReactNode } from "react";
import { Dialog as Primitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";

export function Dialog({
  open,
  onOpenChange,
  children,
  className = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Portal>
        <Primitive.Backdrop className="fixed inset-0 z-[70] bg-[#171817]/45 backdrop-blur-[2px]" />
        <Primitive.Viewport className={`fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto p-4 sm:p-6 ${className}`}>
          {children}
        </Primitive.Viewport>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export function DialogContent({
  children,
  label,
  className = "",
}: {
  children: ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <Primitive.Popup aria-label={label}
      className={
        "relative z-10 my-auto max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#dfe8e2] bg-white p-5 shadow-2xl outline-none sm:p-8 " +
        className
      }
    >
      {children}
    </Primitive.Popup>
  );
}

export function DialogClose({
  onClick,
  label = "Close dialog",
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="absolute right-4 top-4 inline-flex size-9 items-center justify-center rounded-full text-[#69736d] outline-none transition-colors hover:bg-[#eef7f1] hover:text-[#3c6355] focus-visible:ring-2 focus-visible:ring-[#3c6355]/40"
    >
      <X className="size-5" />
    </button>
  );
}

export function DialogHeader({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-col items-center ${className || "mb-6"}`}>{children}</div>;
}
