import { useEffect, useRef, useState, type CSSProperties } from "react";
import { DOOR_PROFILE_COLORS, DOOR_SIDES, type DoorMaterial, type DoorType } from "@iranyaragh/contracts";
import type { ManufacturingEntry } from "./manufacturing-entry";

/** Visual-only preview. It never computes price; the server quote is authoritative. */
type Finish = { fill: string; mirror: boolean; label: string };

function doorFinish(material: DoorMaterial | undefined): Finish {
  const text = `${material?.configuration.color ?? ""} ${material?.title ?? ""}`;
  const mirror = text.includes("آینه");
  const smoke = text.includes("دودی");
  const dark = text.includes("تیره");
  const light = text.includes("روشن");
  if (mirror && smoke)
    return {
      mirror,
      label: "آینه دودی",
      fill: "linear-gradient(125deg,#2f3236 0%,#6b7076 38%,#3a3d42 55%,#8a9096 78%,#34373b 100%)",
    };
  if (mirror)
    return {
      mirror,
      label: "آینه ساده",
      fill: "linear-gradient(125deg,#b9c1c8 0%,#f4f7f9 35%,#c5ccd2 52%,#ffffff 72%,#aeb6bd 100%)",
    };
  if (text.includes("برنز"))
    return { mirror, label: "برنزی", fill: "rgba(150,98,48,0.62)" };
  if (smoke)
    return {
      mirror,
      label: dark ? "دودی تیره" : light ? "دودی روشن" : "دودی",
      fill: dark ? "rgba(38,40,44,0.8)" : "rgba(96,102,110,0.6)",
    };
  return { mirror, label: "ساده", fill: "rgba(186,226,232,0.45)" };
}

const MAX_BOX = 250; // px for the tallest object in the scene
const PERSON_MM = 1700;

type Side = Exclude<ManufacturingEntry["hingeSide"], "">;
const swing: Record<Side, { origin: string; axis: "X" | "Y"; degrees: number }> = {
  LEFT: { origin: "left center", axis: "Y", degrees: -70 },
  RIGHT: { origin: "right center", axis: "Y", degrees: 70 },
  TOP: { origin: "center top", axis: "X", degrees: 70 },
  BOTTOM: { origin: "center bottom", axis: "X", degrees: -70 },
};

// Illustrative swatches for the existing nominal manufacturing color codes.
// They are not verified physical samples or finish specifications.
const profiles: Record<Exclude<ManufacturingEntry["profileColor"], "">, string> = {
  BLACK: "#262626",
  WHITE: "#e5e5e5",
  GOLD: "#b69037",
  BRONZE: "#8d624a",
};
function faceSide(side: Side, back: boolean): Side {
  if (!back) return side;
  return side === "LEFT" ? "RIGHT" : side === "RIGHT" ? "LEFT" : side;
}
function horizontal(side: Side) {
  return side === "TOP" || side === "BOTTOM";
}
function borderProperty(side: Side): "left" | "right" | "top" | "bottom" {
  return ({ LEFT: "left", RIGHT: "right", TOP: "top", BOTTOM: "bottom" } as const)[side];
}

export function DoorPreview3D({
  widthMm,
  heightMm,
  type,
  material,
  manufacturing,
}: {
  widthMm: number;
  heightMm: number;
  type: DoorType;
  material: DoorMaterial | undefined;
  manufacturing?: Pick<ManufacturingEntry, "handleSide" | "hingeSide" | "handleModel" | "profileColor">;
}) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const [sceneWidth, setSceneWidth] = useState(0);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setSceneWidth(scene.clientWidth));
    observer.observe(scene);
    return () => observer.disconnect();
  }, []);

  const validDimension = (mm: number) => Number.isSafeInteger(mm) && mm > 0 && mm <= 2147483647;
  const sample = !(validDimension(widthMm) && validDimension(heightMm));
  const w = sample ? 900 : widthMm;
  const h = sample ? 2100 : heightMm;
  const maxWidth = sceneWidth > 0 ? Math.min(230, sceneWidth / 1.5) : 230;
  const scale = Math.min(MAX_BOX / Math.max(h, PERSON_MM), maxWidth / w);
  const W = Math.max(1, w * scale);
  const H = Math.max(1, h * scale);
  const framed = type === "DECOFIX";
  const T = Math.min(framed ? 10 : 5, Math.min(W, H) / 5); // illustrative depth, bounded by leaf
  const profile = framed ? Math.min(Math.max(4, 35 * scale), Math.min(W, H) / 5) : 0;
  const finish = doorFinish(material);
  const color = manufacturing?.profileColor;
  const selectedProfile = color && Object.prototype.hasOwnProperty.call(profiles, color) ? profiles[color] : undefined;
  const profileLabel = selectedProfile && color ? DOOR_PROFILE_COLORS[color] : color ? "نامشخص" : "انتخاب نشده";
  const handleSide = manufacturing?.handleSide && Object.prototype.hasOwnProperty.call(swing, manufacturing.handleSide) ? manufacturing.handleSide : undefined;
  const hingeSide = manufacturing?.hingeSide && Object.prototype.hasOwnProperty.call(swing, manufacturing.hingeSide) ? manufacturing.hingeSide : undefined;
  const opening = hingeSide && swing[hingeSide];
  const canOpen = Boolean(opening && handleSide && handleSide !== hingeSide);

  const [angle, setAngle] = useState(-28);
  const [open, setOpen] = useState(false);
  const [rearView, setRearView] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; x: number; a: number } | null>(null);
  const endDrag = (pointerId: number) => {
    if (drag.current?.pointerId !== pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  const handleAlong = handleSide && horizontal(handleSide) ? W : H;
  const handleAcross = handleSide && horizontal(handleSide) ? H : W;
  const handleLength = Math.min(Math.max(18, handleAlong * 0.22), handleAlong * 0.6);
  const handleThickness = Math.min(4, handleAcross * 0.15);
  const handleInset = Math.min(Math.max(6, handleAcross * 0.08), handleAcross * 0.2);
  const fittingAlong = hingeSide && horizontal(hingeSide) ? W : H;
  const fittingAcross = hingeSide && horizontal(hingeSide) ? H : W;
  const fittingLength = Math.min(Math.max(6, fittingAlong * 0.05), fittingAlong * 0.1);
  const fittingThickness = Math.min(Math.max(8, fittingAcross * 0.1), fittingAcross * 0.2);

  const face = (extra: CSSProperties): CSSProperties => ({
    position: "absolute",
    backfaceVisibility: "hidden",
    ...extra,
  });
  const edge = framed ? (selectedProfile ?? "#9aa0a7") : "rgba(170,205,200,0.9)";
  const glass = (
    <div
      data-preview-glass
      style={{
        position: "absolute",
        inset: profile,
        background: finish.fill,
        borderRadius: framed ? 1 : 3,
        boxShadow: framed
          ? "inset 0 0 0 1px rgba(0,0,0,0.25)"
          : "inset 0 0 0 1px rgba(255,255,255,0.5)",
        overflow: "hidden",
      }}
    >
      {/* light streak */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: finish.mirror
            ? "linear-gradient(105deg,transparent 30%,rgba(255,255,255,0.35) 42%,transparent 50%)"
            : "linear-gradient(105deg,transparent 25%,rgba(255,255,255,0.45) 35%,transparent 45%,transparent 60%,rgba(255,255,255,0.25) 66%,transparent 72%)",
        }}
      />
    </div>
  );
  const leafFace = (back: boolean) => (
    <div
      data-preview-face={back ? "back" : "front"}
      style={face({
        width: W,
        height: H,
        transform: `${back ? "rotateY(180deg) " : ""}translateZ(${T / 2}px)`,
        background: "transparent",
        borderRadius: framed ? 2 : 3,
      })}
    >
      {/* Color only the perimeter; opaque frame color must not tint the transparent pane. */}
      {framed && (
        <div
          data-preview-frame
          style={{ position: "absolute", inset: 0, boxSizing: "border-box", border: `${profile}px solid ${edge}`, borderRadius: 2 }}
        />
      )}
      {glass}
      {/* Side positions are expressed in front-view coordinates, mirrored on the back. */}
      {handleSide && (
        <div
          data-preview-handle={faceSide(handleSide, back)}
          style={{
            position: "absolute",
            [borderProperty(faceSide(handleSide, back))]: handleInset,
            ...(horizontal(handleSide)
              ? { left: (W - handleLength) / 2, height: handleThickness, width: handleLength }
              : { top: (H - handleLength) / 2, width: handleThickness, height: handleLength }),
            borderRadius: 3,
            transform: manufacturing?.handleModel === "45" ? (horizontal(handleSide) ? "skewX(-22deg)" : "skewY(-22deg)") : undefined,
            background: "linear-gradient(90deg,#6b7280,#e5e7eb,#6b7280)",
            boxShadow: "0 1px 2px rgba(0,0,0,0.35)",
          }}
        />
      )}
      {!framed && hingeSide &&
        [0.06, 0.88].map((position) => (
          <div
            key={position}
            data-preview-fitting={faceSide(hingeSide, back)}
            style={{
              position: "absolute",
              [borderProperty(faceSide(hingeSide, back))]: 0,
              ...(horizontal(hingeSide)
                ? { left: W * position, width: fittingLength, height: fittingThickness }
                : { top: H * position, width: fittingThickness, height: fittingLength }),
              background: "linear-gradient(180deg,#d1d5db,#9ca3af)",
              borderRadius: 1,
            }}
          />
        ))}
    </div>
  );

  return (
    <div className="rounded-2xl bg-gradient-to-b from-slate-100 to-slate-50 p-4">
      <div
        ref={sceneRef}
        role="img"
        aria-label={`پیش‌نمایش سه‌بعدی درب ${framed ? "دکوفیکس" : "فریم‌لس"} با ${finish.label}، ${sample ? "ابعاد نمونه، " : ""}عرض ${w / 10} و ارتفاع ${h / 10} سانتی‌متر${hingeSide ? `، گازور ${DOOR_SIDES[hingeSide]}` : ""}${handleSide ? ` و دستگیره ${DOOR_SIDES[handleSide]}` : ""}${framed ? `، رنگ پروفیل ${profileLabel}` : ""}، قد انسان نمونه 170 سانتی‌متر، ${rearView ? "نمای پشت" : "نمای روبه‌رو"}`}
        className="relative mx-auto flex h-[300px] cursor-grab touch-pan-y select-none items-end justify-center active:cursor-grabbing"
        style={{ perspective: 900 }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || drag.current) return;
          drag.current = { pointerId: e.pointerId, x: e.clientX, a: angle };
          setDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current?.pointerId === e.pointerId)
            setAngle(
              Math.max(
                -80,
                Math.min(
                  80,
                  drag.current.a + (e.clientX - drag.current.x) * 0.5,
                ),
              ),
            );
        }}
        onPointerUp={(e) => endDrag(e.pointerId)}
        onPointerCancel={(e) => endDrag(e.pointerId)}
        onLostPointerCapture={(e) => endDrag(e.pointerId)}
      >
        {/* scale reference: 170 cm person */}
        <div
          aria-hidden="true"
          className="absolute bottom-6 flex flex-col items-center opacity-30"
          style={{ height: PERSON_MM * scale, insetInlineStart: 8 }}
        >
          <div
            className="aspect-square w-[22%] min-w-[10px] rounded-full bg-slate-500"
            style={{ height: PERSON_MM * scale * 0.13 }}
          />
          <div
            className="mt-0.5 flex-1 rounded-t-full bg-slate-500"
            style={{ width: PERSON_MM * scale * 0.22 }}
          />
          <span className="absolute -bottom-5 whitespace-nowrap text-[10px] text-slate-700">۱۷۰</span>
        </div>
        <div
          data-preview-view
          className="relative mb-6 transition-transform duration-500 ease-in-out motion-reduce:transition-none"
          style={{
            width: W,
            height: H,
            transformStyle: "preserve-3d",
            transform: `rotateX(-6deg) rotateY(${angle + (rearView ? 180 : 0)}deg)`,
            transition: dragging ? "none" : undefined,
          }}
        >
          {/* floor shadow */}
          <div
            style={{
              position: "absolute",
              left: -W * 0.15,
              width: W * 1.3,
              height: 60,
              top: H - 30,
              transform: "rotateX(90deg)",
              background:
                "radial-gradient(ellipse at center,rgba(15,23,42,0.28),transparent 70%)",
            }}
          />
          {/* The virtual pivot follows the selected manufacturing hinge side. */}
          <div
            data-preview-leaf
            style={{
              position: "absolute",
              inset: 0,
              transformStyle: "preserve-3d",
              transformOrigin: opening ? opening.origin : "center",
              transform: opening ? `rotate${opening.axis}(${open && canOpen ? opening.degrees : 0}deg)` : undefined,
            }}
            className="transition-transform duration-700 motion-reduce:transition-none"
          >
            {leafFace(false)}
            {leafFace(true)}
            {/* edges: centred on each border, then turned 90° out of the plane */}
            {[-T / 2, W - T / 2].map((left) => (
              <div
                key={`v${left}`}
                style={{
                  position: "absolute",
                  top: 0,
                  left,
                  width: T,
                  height: H,
                  background: edge,
                  transform: "rotateY(90deg)",
                }}
              />
            ))}
            {[-T / 2, H - T / 2].map((top) => (
              <div
                key={`h${top}`}
                style={{
                  position: "absolute",
                  left: 0,
                  top,
                  width: W,
                  height: T,
                  background: edge,
                  transform: "rotateX(90deg)",
                }}
              />
            ))}
          </div>
        </div>
        {/* dimension labels (2D) */}
        <span
          className="absolute bottom-0 left-1/2 max-w-full -translate-x-1/2 rounded bg-white/90 px-2 text-center text-xs font-bold text-slate-700"
          dir="rtl"
        >
          ← عرض {(w / 10).toLocaleString("fa-IR")} سانتی‌متر →
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          {sample ? "ابعاد نمونه — " : ""}
          {(w / 10).toLocaleString("fa-IR")} ×{" "}
          {(h / 10).toLocaleString("fa-IR")} سانتی‌متر ·{" "}
          {((w * h) / 1e6).toLocaleString("fa-IR", {
            maximumFractionDigits: 2,
          })}{" "}
          متر مربع (مساحت هندسی، نه مبنای قیمت) · {finish.label}
          {framed && ` · رنگ پروفیل: ${profileLabel}`}
        </span>
        <span className="flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold focus-visible:ring-2 focus-visible:ring-brand-700"
            onClick={() => setOpen((v) => !v)}
            disabled={!canOpen}
            aria-pressed={open && canOpen}
          >
            {open && canOpen ? "بستن درب" : "باز کردن درب"}
          </button>
          <button
            type="button"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold focus-visible:ring-2 focus-visible:ring-brand-700"
            onClick={() => setAngle((a) => (a > 0 ? -28 : 28))}
          >
            چرخش
          </button>
          <button
            type="button"
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-bold focus-visible:ring-2 focus-visible:ring-brand-700"
            onClick={() => setRearView((value) => !value)}
            aria-pressed={rearView}
          >
            نمای پشت
          </button>
        </span>
      </div>
      <p className="mt-2 text-center text-[11px] leading-5 text-slate-500">قد انسان نمونه: ۱۷۰ سانتی‌متر</p>
      <p className="mt-2 text-center text-[11px] leading-5 text-slate-500">
        برای چرخاندن، روی تصویر بکشید. پیش‌نمایش تقریبی است و ابعاد و رنگ نهایی
        هنگام ساخت بررسی می‌شود.
      </p>
    </div>
  );
}
