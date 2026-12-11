import { getCurrentWindow } from "@tauri-apps/api/window";
import { relaunch } from "@tauri-apps/plugin-process";
import { ArrowRight, Check, Command, FolderOpen, HardDrive, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, openPrivacySettings } from "../lib/api";
import { quiet } from "../lib/log";
import { useListing } from "../lib/listing";
import { useStore } from "../lib/store";
import { attempt } from "../lib/toast";
import { Button, Sheet } from "./ui";
import appIcon from "../../assets/icon.png";

/** Full Disk Access, rechecked whenever the window regains focus (after a trip to System Settings). */
export function useFullDiskAccess() {
  const [granted, setGranted] = useState<boolean | null>(null);
  useEffect(() => {
    // api.ts logs a failure; a check that can't run just leaves the step as it was.
    const check = () => void api.fullDiskAccess().then(setGranted, quiet);
    check();
    const off = getCurrentWindow().onFocusChanged(({ payload }) => payload && check());
    return () => void off.then((f) => f());
  }, []);
  return granted;
}

const ACCESS_STEP = 1;

/** Rendered only on its step, so Full Disk Access is checked while it's on screen, not always. */
function AccessStep() {
  const access = useFullDiskAccess();
  if (access) return <p className="flex items-center gap-2 text-body font-medium text-accent"><Check size={15} /> Full Disk Access is on</p>;
  return (
    <div className="flex gap-2">
      <Button primary onClick={() => void attempt(openPrivacySettings)}>Open Full Disk Access settings</Button>
      <Button onClick={() => void attempt(relaunch)}>Relaunch Ponder</Button>
    </div>
  );
}

const steps = [
  {
    icon: FolderOpen,
    title: "Your files, in focus",
    description: "Browse your Mac from the sidebar. Open folders with Return, go back with ⌘[, and preview a file with Space.",
  },
  {
    icon: HardDrive,
    title: "Give Ponder access to your files",
    description: "Turn on Ponder under Privacy & Security › Full Disk Access. You do this once; macOS then stops asking about Desktop, Documents, Downloads, drives and other folders. If Ponder isn’t listed, add it with +.",
  },
  {
    icon: Search,
    title: "Find what you need",
    description: "Press ⌘F to filter this folder or search through its subfolders. Ponder also understands file types and content.",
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
  // Don't land on a window that is still painting: wait for the first listing, or 400 ms.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!home) return;
    if (!useListing.getState().loading) return setSettled(true);
    const t = setTimeout(() => setSettled(true), 400);
    const unsub = useListing.subscribe((s) => {
      if (!s.loading) setSettled(true);
    });
    return () => {
      clearTimeout(t);
      unsub();
    };
  }, [home]);
  const open = !complete && !!home && settled;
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
          {step === ACCESS_STEP && <AccessStep />}
        </div>
        <div className="mt-auto flex items-center justify-between gap-4 pt-8">
          <div className="flex gap-1.5" role="img" aria-label={`Step ${step + 1} of ${steps.length}`}>
            {steps.map((_, i) => <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? "w-6 bg-accent-fill" : "w-1.5 bg-stroke"}`} />)}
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
