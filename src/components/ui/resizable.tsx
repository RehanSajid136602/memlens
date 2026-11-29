"use client";

import * as React from "react";
import { GripHorizontal } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { cn } from "@/lib/utils";

const ResizablePanelGroup = ({
  className,
  ...props
}: React.ComponentProps<typeof Group>) => (
  <Group
    className={cn("flex h-full w-full", className)}
    {...props}
  />
);

const ResizablePanel = Panel;

const ResizableHandle = ({
  withHandle = true,
  className,
  ...props
}: React.ComponentProps<typeof Separator> & {
  withHandle?: boolean;
}) => (
  <Separator
    className={cn(
      "relative flex h-2 w-full items-center justify-center bg-surface-sunken border-y border-border hover:bg-border/60 transition-colors cursor-row-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
      className
    )}
    {...props}
  >
    {withHandle && (
      <div className="z-10 flex h-3.5 w-8 items-center justify-center rounded-full border border-border-strong bg-surface">
        <GripHorizontal className="h-2.5 w-2.5 text-text-faint" />
      </div>
    )}
  </Separator>
);

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };
