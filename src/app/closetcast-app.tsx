"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CHEST, regionShift, THIGHS, VISIBLE_SHIFT } from "@/lib/colour-check";
import { OCCASIONS, pickOutfits, type OccasionId, type OutfitPick, type Weather } from "@/lib/stylist";
import {
  DEMO_PERSON,
  DEMO_PERSON_DRESSY,
  DEMO_WARDROBE,
  imageSrc,
  type ColorFamily,
  type Formality,
  type Garment,
  type GarmentSlot,
  type ImageRef,
  type Warmth,
} from "@/lib/wardrobe";

interface Step {
  id: string;
  slot: GarmentSlot;
  label: string;
  status: "pending" | "succeeded" | "failed";
  imageUrl?: string;
  message?: string;
  latencyMs: number;
  provider: "mock" | "clothsy";
  reused: boolean;
}

// What the colour check measured: how much the garment placed first changed
// during the second pass (ΔE), and, if it changed visibly, the same for the
// re-render in the other order.
interface ColourCheck {
  topFirst: number;
  bottomFirst?: number;
  used: "top-first" | "bottom-first";
}

interface RenderState {
  status: "idle" | "running" | "done" | "error";
  progress?: string;
  steps?: Step[];
  totalMs?: number;
  error?: string;
  finalUrl?: string;
  check?: ColourCheck;
}

const STORE_KEY = "closetcast:v1";
const CODE_KEY = "closetcast:access-code";

interface Stored {
  garments: Garment[]; // the user's own items
  worn: Record<string, number>; // times worn, by garment id (demo items too)
  person?: ImageRef;
  useDemoCloset: boolean;
}

function loadStored(): Stored {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return { useDemoCloset: true, worn: {}, garments: [], ...JSON.parse(raw) };
  } catch {}
  return { garments: [], worn: {}, useDemoCloset: true };
}

// Shrink a photo to at most 1600 px on the long side as JPEG, matching the
// Clothsy AI upload guidance (JPEG/PNG, up to 4 MB, about 1600 px).
async function fileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.88);
}

const outfitKey = (p: OutfitPick) => `${p.top.id}+${p.bottom.id}`;

export default function ClosetCastApp() {
  const [stored, setStored] = useState<Stored | null>(null);
  const [consent, setConsent] = useState(false);
  const [occasion, setOccasion] = useState<OccasionId>("interview");
  const [weather, setWeather] = useState<Weather>("mild");
  const [renders, setRenders] = useState<Record<string, RenderState>>({});
  const [credits, setCredits] = useState<{
    provider: string;
    credits: number | null;
    unlocked: boolean;
    tier?: "judge" | "public" | "locked" | "open";
    publicLeft?: number | null;
    publicDaily?: number;
  } | null>(null);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState("");

  const refreshAccount = useCallback((accessCode: string) => {
    fetch("/api/account", { headers: { "x-access-code": accessCode } })
      .then((r) => r.json())
      .then(setCredits)
      .catch(() => setCredits(null));
  }, []);

  useEffect(() => {
    // Read the saved closet once on the client (localStorage is browser-only).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStored(loadStored());
    const saved = localStorage.getItem(CODE_KEY) ?? "";
    setCode(saved);
    refreshAccount(saved);
  }, [refreshAccount]);

  const save = useCallback((next: Stored) => {
    setStored(next);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch {
      alert("Your browser storage is full. Remove a photo and try again.");
    }
  }, []);

  const wardrobe: Garment[] = useMemo(() => {
    if (!stored) return [];
    const all = [...(stored.useDemoCloset ? DEMO_WARDROBE : []), ...stored.garments];
    return all.map((g) => ({ ...g, timesWorn: stored.worn[g.id] ?? 0 }));
  }, [stored]);

  const picks = useMemo(() => pickOutfits(wardrobe, occasion, weather), [wardrobe, occasion, weather]);
  // The demo model changes shoes with the occasion: a try-on replaces the top
  // and the bottom but keeps the shoes in the photo.
  const dressy = (OCCASIONS.find((o) => o.id === occasion)?.formality ?? 3) >= 3;
  const person = stored?.person ?? (dressy ? DEMO_PERSON_DRESSY : DEMO_PERSON);

  // One pass = start a try-on, then poll it every 2.5 s (give up after 3 min).
  async function runPass(
    slot: GarmentSlot,
    personRef: ImageRef | { fromTryOnId: string; url: string },
    g: Garment,
    onProgress: (msg: string) => void,
    label: string,
  ): Promise<Step> {
    const started = Date.now();
    const res = await fetch("/api/tryon", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-access-code": code },
      body: JSON.stringify({ consent, slot, person: personRef, garment: g.image, title: g.name }),
    });
    let job = await res.json();
    if (!res.ok) throw new Error(job.error ?? `HTTP ${res.status}`);
    const reused = Boolean(job.reused);
    while (job.status === "pending") {
      if (Date.now() - started > 180_000) throw new Error("The try-on took too long. Please try again.");
      onProgress(`${label}: ${Math.round((Date.now() - started) / 1000)} s…`);
      await new Promise((r) => setTimeout(r, 2500));
      const poll = await fetch(`/api/tryon/${encodeURIComponent(job.id)}`);
      job = await poll.json();
    }
    return { ...job, reused, slot, label, latencyMs: Date.now() - started };
  }

  async function render(p: OutfitPick) {
    const key = outfitKey(p);
    const set = (s: RenderState) => setRenders((r) => ({ ...r, [key]: s }));
    set({ status: "running", progress: "Starting…" });
    const started = Date.now();
    const steps: Step[] = [];
    const onProgress = (progress: string) => set({ status: "running", progress, steps: [...steps] });
    // The result of a pass becomes the person image of the next pass.
    const chain = (s: Step) => (s.provider === "clothsy" ? { fromTryOnId: s.id, url: s.imageUrl! } : person);
    const ok = (s: Step | undefined) => s?.status === "succeeded" && !!s.imageUrl;
    const fail = () => {
      const failed = steps.find((s) => s.status === "failed");
      set({ status: "error", steps, totalMs: Date.now() - started, error: failed?.message });
    };
    try {
      const top = await runPass("top", person, p.top, onProgress, "Top pass");
      steps.push(top);
      if (!ok(top)) return fail();
      const bottom = await runPass("bottom", chain(top), p.bottom, onProgress, "Bottom pass");
      steps.push(bottom);
      if (!ok(bottom)) return fail();

      // Colour check: did the bottom pass repaint the top?
      onProgress("Checking that the top kept its colour…");
      const check: ColourCheck = { topFirst: await regionShift(top.imageUrl!, bottom.imageUrl!, CHEST), used: "top-first" };
      let finalUrl = bottom.imageUrl!;
      if (check.topFirst > VISIBLE_SHIFT) {
        // Re-render in the other order: trousers first, then the top on them.
        const b2 = await runPass("bottom", person, p.bottom, onProgress, "Bottom pass (re-render, bottom first)");
        steps.push(b2);
        if (ok(b2)) {
          const t2 = await runPass("top", chain(b2), p.top, onProgress, "Top pass (re-render)");
          steps.push(t2);
          if (ok(t2)) {
            check.bottomFirst = await regionShift(b2.imageUrl!, t2.imageUrl!, THIGHS);
            if (check.bottomFirst < check.topFirst) {
              check.used = "bottom-first";
              finalUrl = t2.imageUrl!;
            }
          }
        }
      }
      set({ status: "done", steps, totalMs: Date.now() - started, finalUrl, check });
      refreshAccount(code);
    } catch (e) {
      set({ status: "error", steps, error: (e as Error).message });
    }
  }

  async function renderAll() {
    for (const p of picks) {
      if (renders[outfitKey(p)]?.status === "done") continue;
      await render(p);
    }
  }

  function markWorn(p: OutfitPick) {
    if (!stored) return;
    const worn = { ...stored.worn };
    worn[p.top.id] = (worn[p.top.id] ?? 0) + 1;
    worn[p.bottom.id] = (worn[p.bottom.id] ?? 0) + 1;
    save({ ...stored, worn });
  }

  if (!stored) return <div className="p-10 text-zinc-500">Loading your closet…</div>;

  const tops = wardrobe.filter((g) => g.slot === "top");
  const bottoms = wardrobe.filter((g) => g.slot === "bottom");
  const combos = tops.length * bottoms.length;
  const anyRunning = Object.values(renders).some((r) => r.status === "running");

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">ClosetCast</h1>
          <p className="mt-1 max-w-xl text-zinc-600">
            Wear what you already own. Pick an occasion, get three outfits from your own closet, and see each
            one on you before you get dressed.
          </p>
        </div>
        <div className="rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-600">
          Try-on engine: <b>{credits?.provider === "clothsy" ? "Clothsy AI" : "offline mock"}</b>
          {credits?.credits != null && <> · {credits.credits} credits left</>}
          {credits && !credits.unlocked && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                localStorage.setItem(CODE_KEY, code);
                refreshAccount(code);
              }}
            >
              <input
                className="w-36 rounded border px-2 py-1 text-xs"
                placeholder="Demo access code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <button className="rounded-full border border-zinc-400 px-3 text-xs">Unlock</button>
            </form>
          )}
          {credits?.unlocked && credits.provider === "clothsy" && code && (
            <div className="mt-1 text-xs text-green-700">
              Unlocked for new renders
              {credits.tier === "public" && credits.publicLeft != null && (
                <>
                  {" "}
                  · {credits.publicLeft} of {credits.publicDaily} new passes left today
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {/* 1. You */}
      <section className="mb-8 grid gap-6 rounded-2xl border border-zinc-200 p-5 sm:grid-cols-[160px_1fr]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageSrc(person)} alt="Your photo" className="aspect-[3/4] w-40 rounded-xl object-cover" />
        <div>
          <h2 className="text-lg font-semibold">1. Your photo</h2>
          <p className="mt-1 text-sm text-zinc-600">
            One full-length photo of an adult, facing the camera, in the shoes you plan to wear: the try-on changes the top
            and the bottom and keeps your shoes.{" "}
            {stored.person
              ? "Using your photo."
              : `Using a synthetic demo model, in ${dressy ? "leather shoes for this dressier occasion" : "trainers for this casual occasion"}.`}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <label className="cursor-pointer rounded-full border border-zinc-300 px-4 py-1.5 hover:bg-zinc-50">
              Upload my photo
              <input
                type="file"
                accept="image/jpeg,image/png"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) save({ ...stored, person: { kind: "data", dataUrl: await fileToDataUrl(f) } });
                }}
              />
            </label>
            {stored.person && (
              <button className="text-zinc-500 underline" onClick={() => save({ ...stored, person: undefined })}>
                Use demo model
              </button>
            )}
          </div>
          <label className="mt-4 flex max-w-xl items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              The person in this photo is an adult who agreed to it being used for a virtual try-on, and I have the
              rights to use the photo and the garment images.
            </span>
          </label>
        </div>
      </section>

      {/* 2. Closet */}
      <section className="mb-8 rounded-2xl border border-zinc-200 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">2. Your closet</h2>
            <p className="text-sm text-zinc-600">
              {tops.length} tops × {bottoms.length} bottoms = {combos} possible outfits
            </p>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={stored.useDemoCloset}
                onChange={(e) => save({ ...stored, useDemoCloset: e.target.checked })}
              />
              Include demo items
            </label>
            <button className="rounded-full bg-zinc-900 px-4 py-1.5 text-white" onClick={() => setAdding(true)}>
              Add a garment
            </button>
          </div>
        </div>
        {adding && (
          <AddGarment
            onCancel={() => setAdding(false)}
            onAdd={(g) => {
              save({ ...stored, garments: [...stored.garments, g] });
              setAdding(false);
            }}
          />
        )}
        <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-6 lg:grid-cols-8">
          {wardrobe.map((g) => (
            <figure key={g.id} className="group relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageSrc(g.image)} alt={g.name} className="aspect-[3/4] w-full rounded-lg bg-zinc-50 object-cover" />
              <figcaption className="mt-1 text-xs leading-tight text-zinc-600">
                {g.name}
                {g.timesWorn ? <span className="text-zinc-400"> · worn {g.timesWorn}×</span> : null}
              </figcaption>
              {!g.id.startsWith("demo-") && (
                <button
                  className="absolute right-1 top-1 hidden rounded bg-white/90 px-1.5 text-xs group-hover:block"
                  onClick={() => save({ ...stored, garments: stored.garments.filter((x) => x.id !== g.id) })}
                >
                  Remove
                </button>
              )}
            </figure>
          ))}
        </div>
      </section>

      {/* 3. Occasion */}
      <section className="mb-6 rounded-2xl border border-zinc-200 p-5">
        <h2 className="text-lg font-semibold">3. Where are you going?</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {OCCASIONS.map((o) => (
            <button
              key={o.id}
              onClick={() => setOccasion(o.id)}
              className={`rounded-full border px-4 py-1.5 text-sm ${occasion === o.id ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 hover:bg-zinc-50"}`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <div className="mt-3 flex gap-2 text-sm">
          {(["hot", "mild", "cold"] as Weather[]).map((w) => (
            <button
              key={w}
              onClick={() => setWeather(w)}
              className={`rounded-full border px-3 py-1 ${weather === w ? "border-zinc-900" : "border-zinc-200 text-zinc-500"}`}
            >
              {w === "hot" ? "Hot" : w === "mild" ? "Mild" : "Cold"} weather
            </button>
          ))}
        </div>
      </section>

      {/* 4. Compare */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">4. Compare three looks</h2>
          {picks.length > 0 && (
            <button
              disabled={!consent || anyRunning}
              onClick={renderAll}
              className="rounded-full bg-zinc-900 px-5 py-2 text-sm text-white disabled:opacity-40"
              title={consent ? "" : "Tick the consent box in step 1 first"}
            >
              Try on all {picks.length} ({picks.length * 2} credits)
            </button>
          )}
        </div>
        {picks.length === 0 && (
          <p className="rounded-xl bg-zinc-50 p-4 text-sm text-zinc-600">
            Nothing in your closet fits this occasion yet. Add a top and a bottom that suit it.
          </p>
        )}
        <div className="grid gap-5 md:grid-cols-3">
          {picks.map((p, i) => {
            const key = outfitKey(p);
            const r = renders[key] ?? { status: "idle" };
            const finalUrl = r.finalUrl;
            return (
              <article key={key} className="flex flex-col rounded-2xl border border-zinc-200 p-4">
                <div className="flex items-baseline justify-between">
                  <h3 className="font-semibold">Look {i + 1}</h3>
                  <span className="text-xs text-zinc-500">match {Math.round(p.score * 100)}%</span>
                </div>
                <div className="relative mt-3 aspect-[3/4] w-full overflow-hidden rounded-xl bg-zinc-100">
                  {r.status === "done" && finalUrl ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={finalUrl} alt={`Look ${i + 1} on you`} className="h-full w-full object-cover" />
                      <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white">
                        AI-generated preview
                      </span>
                    </>
                  ) : (
                    <div className="grid h-full grid-cols-2 gap-1 p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageSrc(p.top.image)} alt={p.top.name} className="h-full w-full rounded-lg bg-white object-contain" />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageSrc(p.bottom.image)} alt={p.bottom.name} className="h-full w-full rounded-lg bg-white object-contain" />
                      {r.status === "running" && (
                        <div className="absolute inset-0 grid place-items-center bg-white/70 text-sm text-zinc-700">
                          {r.progress ?? "Dressing you: top, then bottom…"}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <p className="mt-3 text-sm font-medium">
                  {p.top.name} + {p.bottom.name}
                </p>
                <ul className="mt-1 list-disc pl-5 text-xs text-zinc-600">
                  {p.reasons.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
                {r.status === "done" && r.steps && (
                  <div className="mt-3 rounded-lg bg-zinc-50 p-2 text-xs text-zinc-600">
                    {r.steps.map((s) => (
                      <div key={s.label}>
                        {s.label}: {(s.latencyMs / 1000).toFixed(1)} s
                        {s.reused ? " (same look as before, no new credit)" : ""}
                      </div>
                    ))}
                    {r.check && <ColourCheckNote check={r.check} />}
                    {finalUrl?.startsWith("http") && (
                      <a href={finalUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block underline">
                        Open original image (keeps its AI label metadata)
                      </a>
                    )}
                  </div>
                )}
                {r.status === "error" && <p className="mt-3 text-xs text-red-600">{r.error}</p>}
                <div className="mt-auto flex gap-2 pt-4">
                  <button
                    disabled={!consent || r.status === "running"}
                    onClick={() => render(p)}
                    className="flex-1 rounded-full border border-zinc-900 px-3 py-1.5 text-sm disabled:opacity-40"
                  >
                    {r.status === "done" ? "Render again" : "Try it on"}
                  </button>
                  <button onClick={() => markWorn(p)} className="rounded-full border border-zinc-300 px-3 py-1.5 text-sm">
                    I wore this
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        {!consent && picks.length > 0 && (
          <p className="mt-3 text-sm text-zinc-500">Tick the consent box in step 1 to render the looks on the photo.</p>
        )}
      </section>

      <footer className="mt-12 border-t border-zinc-200 pt-4 text-xs text-zinc-500">
        Try-on images are made with the Clothsy AI try-on API and are labelled as AI-generated, both on screen and in
        the image file. Demo model and garments are synthetic images (Glance VTON Synthetic Pairs, CC BY 4.0;
        OpenVTO demo assets, MIT). See <a className="underline" href="/demo/CREDITS.md">credits</a>.
      </footer>
    </div>
  );
}

function ColourCheckNote({ check }: { check: ColourCheck }) {
  if (check.bottomFirst === undefined)
    return check.topFirst > VISIBLE_SHIFT ? (
      <p className="mt-1 text-amber-700">
        Colour check: the bottom pass changed the top&apos;s colour (ΔE {check.topFirst}), and the re-render did not finish.
      </p>
    ) : (
      <p className="mt-1 text-green-700">Colour check: the top kept its colour through the bottom pass (ΔE {check.topFirst}).</p>
    );
  return (
    <p className={`mt-1 ${check.used === "bottom-first" && check.bottomFirst <= VISIBLE_SHIFT ? "text-green-700" : "text-amber-700"}`}>
      Colour check: the bottom pass changed the top&apos;s colour (ΔE {check.topFirst}), so the look was re-rendered bottom
      first; the trousers then changed by ΔE {check.bottomFirst}
      {check.used === "bottom-first" ? ", and that render is shown." : ", so the first render is shown."}
    </p>
  );
}

function AddGarment({ onAdd, onCancel }: { onAdd: (g: Garment) => void; onCancel: () => void }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [slot, setSlot] = useState<GarmentSlot>("top");
  const [color, setColor] = useState<ColorFamily>("neutral");
  const [formality, setFormality] = useState<Formality>(3);
  const [warmth, setWarmth] = useState<Warmth>(2);
  return (
    <div className="mt-4 grid gap-4 rounded-xl bg-zinc-50 p-4 sm:grid-cols-[120px_1fr]">
      <label className="grid aspect-[3/4] w-28 cursor-pointer place-items-center overflow-hidden rounded-lg border border-dashed border-zinc-400 bg-white text-xs text-zinc-500">
        {dataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={dataUrl} alt="New garment" className="h-full w-full object-cover" />
        ) : (
          "Photo of the garment, laid flat"
        )}
        <input
          type="file"
          accept="image/jpeg,image/png"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setDataUrl(await fileToDataUrl(f));
          }}
        />
      </label>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <input className="rounded border px-2 py-1" placeholder="Name, e.g. White linen shirt" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="rounded border px-2 py-1" value={slot} onChange={(e) => setSlot(e.target.value as GarmentSlot)}>
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
        </select>
        <select className="rounded border px-2 py-1" value={color} onChange={(e) => setColor(e.target.value as ColorFamily)}>
          {["neutral", "navy", "blue", "brown", "denim", "green", "red", "other"].map((c) => (
            <option key={c} value={c}>
              Colour: {c}
            </option>
          ))}
        </select>
        <select className="rounded border px-2 py-1" value={formality} onChange={(e) => setFormality(Number(e.target.value) as Formality)}>
          <option value={1}>Lounge / sport</option>
          <option value={2}>Casual</option>
          <option value={3}>Smart casual</option>
          <option value={4}>Business</option>
          <option value={5}>Formal</option>
        </select>
        <select className="rounded border px-2 py-1" value={warmth} onChange={(e) => setWarmth(Number(e.target.value) as Warmth)}>
          <option value={1}>Light (hot days)</option>
          <option value={2}>Medium</option>
          <option value={3}>Warm (cold days)</option>
        </select>
        <div className="flex gap-2">
          <button
            disabled={!dataUrl || !name.trim()}
            className="rounded-full bg-zinc-900 px-4 py-1 text-white disabled:opacity-40"
            onClick={() =>
              dataUrl &&
              onAdd({
                id: `g-${Date.now().toString(36)}`,
                name: name.trim(),
                slot,
                color,
                formality,
                warmth,
                image: { kind: "data", dataUrl },
              })
            }
          >
            Add
          </button>
          <button className="text-zinc-500 underline" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
