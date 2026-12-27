"use client";

import { Dialog } from "@base-ui/react/dialog";
import { type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

export function Sheet({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30" />
        {children}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SheetContent({
  children,
  onClose,
  title,
  className,
  headerActions,
}: {
  children: ReactNode;
  onClose: () => void;
  title: ReactNode;
  className?: string;
  headerActions?: ReactNode;
}) {
  return (
    <Dialog.Popup
      className={cn("fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col overflow-y-auto border-l bg-white shadow-2xl transition-[max-width] duration-200", className)}
    >
      <div className="flex items-center justify-between border-b p-5">
        <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
        <div className="flex items-center gap-1">
          {headerActions}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close panel"
          >
            <X />
          </Button>
        </div>
      </div>
      {children}
    </Dialog.Popup>
  );
}

export function SheetFooter({ children }: { children: ReactNode }) {
  return (
    <div className="mt-auto flex justify-end gap-2 border-t bg-white p-5">
      {children}
    </div>
  );
}
