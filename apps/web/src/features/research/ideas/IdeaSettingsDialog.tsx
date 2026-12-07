import {
  RESEARCH_IDEA_DEFAULTS,
  RESEARCH_IDEA_LIMITS,
  type ResearchIdeaSettings,
  SUBREDDIT_RE,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@loomcast/ui/components/dialog";
import { Input } from "@loomcast/ui/components/input";
import { Label } from "@loomcast/ui/components/label";
import { Switch } from "@loomcast/ui/components/switch";
import { Textarea } from "@loomcast/ui/components/textarea";
import { SlidersHorizontalIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api";
import { useSaveIdeaSettings } from "./queries";

/** Subreddit names from free text: commas, spaces or lines, with or without `r/`. */
export function parseSubreddits(text: string): { names: string[]; invalid: string[] } {
  const words = text
    .split(/[\s,]+/)
    .map((word) => word.trim().replace(/^\/?r\//i, ""))
    .filter((word) => word !== "");
  const names = [...new Map(words.map((word) => [word.toLowerCase(), word])).values()];
  return {
    names: names.filter((name) => SUBREDDIT_RE.test(name)),
    invalid: names.filter((name) => !SUBREDDIT_RE.test(name)),
  };
}

function NumberField({
  id,
  label,
  help,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  id: string;
  label: string;
  help: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : ""}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <p id={`${id}-help`} className="text-muted-foreground text-xs">
        {help}
      </p>
    </div>
  );
}

/** How the daily ideas are found: the cap, the window, the bar, the run hour and the sources. */
export function IdeaSettingsDialog({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: ResearchIdeaSettings;
}) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFormKey((key) => key + 1);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <SlidersHorizontalIcon aria-hidden="true" />
          Settings
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <SettingsForm
          key={formKey}
          workspaceId={workspaceId}
          settings={settings}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({
  workspaceId,
  settings,
  onDone,
}: {
  workspaceId: string;
  settings: ResearchIdeaSettings;
  onDone: () => void;
}) {
  const id = useId();
  const save = useSaveIdeaSettings(workspaceId);
  const [form, setForm] = useState(settings);
  const [subreddits, setSubreddits] = useState(settings.reddit.subreddits.join(", "));
  const parsed = parseSubreddits(subreddits);
  const set = <K extends keyof ResearchIdeaSettings>(key: K, value: ResearchIdeaSettings[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (parsed.invalid.length > 0) return;
    save.mutate(
      { ...form, reddit: { ...form.reddit, subreddits: parsed.names } },
      {
        onSuccess: () => {
          toast.success("Ideas settings saved", { description: "The next run uses them." });
          onDone();
        },
        onError: (error) => toast.error(errorMessage(error, "Couldn't save the settings.")),
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Daily ideas</DialogTitle>
        <DialogDescription>
          Once a day, after the run hour, the ideas are drawn from your tracked pages' breakouts and
          from what people talk about on Reddit and Hacker News.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <NumberField
          id={`${id}-per-day`}
          label="Ideas a day"
          help={`The best ones, 1 to ${RESEARCH_IDEA_LIMITS.perDayMax}.`}
          value={form.perDay}
          min={1}
          max={RESEARCH_IDEA_LIMITS.perDayMax}
          onChange={(value) => set("perDay", value)}
        />
        <NumberField
          id={`${id}-window`}
          label="Window, in days"
          help="How far back proven ideas look."
          value={form.windowDays}
          min={RESEARCH_IDEA_LIMITS.windowDaysMin}
          max={RESEARCH_IDEA_LIMITS.windowDaysMax}
          onChange={(value) => set("windowDays", value)}
        />
        <NumberField
          id={`${id}-outlier`}
          label="Breakout bar (× median)"
          help="A post beats its page's median views by this much."
          value={form.outlierMin}
          min={2}
          max={1000}
          onChange={(value) => set("outlierMin", value)}
        />
        <NumberField
          id={`${id}-pages`}
          label="Pages needed"
          help="Different pages that broke out with the topic."
          value={form.minPages}
          min={1}
          max={20}
          onChange={(value) => set("minPages", value)}
        />
        <div className="sm:col-span-2">
          <NumberField
            id={`${id}-hour`}
            label="Run hour"
            help="Local hour (0 to 23) the daily run starts at or after."
            value={form.runHour}
            min={0}
            max={23}
            onChange={(value) => set("runHour", value)}
          />
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-hn`}>Hacker News</Label>
          <Switch
            id={`${id}-hn`}
            checked={form.hackernews.enabled}
            onCheckedChange={(checked) => set("hackernews", { enabled: checked })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-reddit`}>Reddit</Label>
          <Switch
            id={`${id}-reddit`}
            checked={form.reddit.enabled}
            onCheckedChange={(checked) => set("reddit", { ...form.reddit, enabled: checked })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-subs`}>Subreddits</Label>
          <Textarea
            id={`${id}-subs`}
            rows={3}
            value={subreddits}
            disabled={!form.reddit.enabled}
            aria-invalid={parsed.invalid.length > 0 ? true : undefined}
            aria-describedby={`${id}-subs-help`}
            onChange={(event) => setSubreddits(event.target.value)}
          />
          <p
            id={`${id}-subs-help`}
            role={parsed.invalid.length > 0 ? "alert" : undefined}
            className={
              parsed.invalid.length > 0
                ? "text-destructive text-xs"
                : "text-muted-foreground text-xs"
            }
          >
            {parsed.invalid.length > 0
              ? `Not subreddit names: ${parsed.invalid.join(", ")}`
              : `Separated by commas. Default: ${RESEARCH_IDEA_DEFAULTS.reddit.subreddits.slice(0, 4).join(", ")}…`}
          </p>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || parsed.invalid.length > 0}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
