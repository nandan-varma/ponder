import { ArrowRight, Command, FolderOpen, HardDrive, Search, X } from "lucide-react";
import { useState } from "react";
import { openPrivacySettings } from "../lib/api";
import { useStore } from "../lib/store";
import { attempt } from "../lib/toast";
import { Button, Sheet } from "./ui";
import appIcon from "../../assets/icon.png";

const steps = [
  {
    icon: FolderOpen,
    title: "Your files, in focus",
    description: "Browse your Mac from the sidebar. Open folders with Return, go back with ⌘[, and preview a file with Space.",
  },
  {
    icon: Search,
    title: "Find what you need",
    description: "Press ⌘F to filter this folder or search through its subfolders. Ponder also understands file types and content.",
  },
  {
    icon: HardDrive,
    title: "Access to your files",
    description: "macOS may ask before Ponder opens Desktop, Documents, Downloads, or removable drives. Choose Allow when prompted. Full Disk Access is optional and can be granted later in System Settings.",
  },
  {
    icon: Command,
    title: "Ready to explore",
    description: "Use ⌘, for settings, ⌘T for a new tab, and ⌘⇧N for a new folder. You can revisit this guide from Settings.",
  },
];

export function Onboarding() {
  const complete = useStore((s) => s.onboardingComplete);
  const home = useStore((s) => s.home);
  const [step, setStep] = useState(0);
  const open = !complete && !!home;
  const current = steps[step]!;
  const Icon = current.icon;
  const finish = () => {
    setStep(0);
    useStore.getState().set({ onboardingComplete: true });
  };

  return (
    <Sheet open={open} onCancel={finish} label="Getting started with Ponder" className="h-[500px] max-h-[calc(100vh-40px)] w-lg overflow-y-auto">
      {open && <section className="flex min-h-full flex-col p-8">
        <button type="button" onClick={finish} aria-label="Skip introduction" className="absolute right-4 top-4 rounded-lg p-1.5 text-muted hover:bg-hover hover:text-fg"><X size={16} /></button>
        <div className="mb-7 flex items-center gap-3 text-body font-medium text-muted"><img src={appIcon} alt="" className="size-9 rounded-lg" /> Ponder <span className="text-faint">/</span> Getting started</div>
        <div className="mb-6 flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent"><Icon size={27} strokeWidth={1.7} /></div>
        <h1 id="welcome-title" className="text-2xl font-semibold tracking-tight">{current.title}</h1>
        <p className="mt-3 text-sm leading-6 text-muted">{current.description}</p>
        <div className="mt-3 min-h-10">
          {step === 2 && <Button onClick={() => void attempt(openPrivacySettings)}>Open Full Disk Access settings</Button>}
        </div>
        <div className="mt-auto flex items-center justify-between gap-4 pt-8">
          <div className="flex gap-1.5" role="img" aria-label={`Step ${step + 1} of ${steps.length}`}>
            {steps.map((_, i) => <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? "w-6 bg-accent" : "w-1.5 bg-raised"}`} />)}
          </div>
          <div className="flex gap-2">
            {step > 0 && <button type="button" onClick={() => setStep(step - 1)} className="rounded-lg px-3 py-2 text-body text-muted hover:bg-hover hover:text-fg">Back</button>}
            <button type="button" onClick={() => step === steps.length - 1 ? finish() : setStep(step + 1)} className="flex items-center gap-2 rounded-lg bg-accent-strong px-4 py-2 text-body font-medium text-on-accent hover:brightness-110">
              {step === steps.length - 1 ? "Start browsing" : "Continue"}<ArrowRight size={14} />
            </button>
          </div>
        </div>
      </section>}
    </Sheet>
  );
}
