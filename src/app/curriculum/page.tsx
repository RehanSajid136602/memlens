import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CPP_PRESETS } from "@/data/presets";
import ThemeToggle from "@/components/ThemeToggle";

export default function CurriculumPage() {
  return (
    <div className="min-h-screen bg-background text-text p-6 md:p-10 theme-surface">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between border-b border-border pb-5 mb-8 gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              MemLens C++ Curriculum Map
            </h1>
            <p className="text-sm text-text-muted mt-1">
              Semester 1 Fundamentals through Semester 8 Systems &amp; Concurrency
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link
              href="/"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-accent text-accent-foreground hover:opacity-90 transition-opacity"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Studio</span>
            </Link>
          </div>
        </div>

        <div className="grid gap-4">
          {CPP_PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="rounded-3xl border border-border bg-surface p-5 shadow-xs flex flex-col gap-2"
            >
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-0.5 rounded-full bg-accent-soft text-accent-soft-text font-mono-code text-xs font-semibold">
                  {preset.semester}
                </span>
                <span className="font-mono-code text-[11px] text-text-faint">
                  {preset.id}
                </span>
              </div>
              <h2 className="text-base font-bold text-text">{preset.title}</h2>
              <p className="text-sm text-text-muted">{preset.subtitle}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
