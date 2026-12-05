import { Input, Label, TextField } from "@heroui/react";
import { fmt, t } from "../i18n/es";
import type { Media, Sponsor, ZoneContent } from "../types";
import { SelectField } from "./SelectField";

interface Props {
  role: "image" | "video" | "text";
  label: string;
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
}

/** What goes in a zone: an image or logo (a sponsor's or a file's), a video, or a text. */
export function ContentField({ role, label, value, onChange, media, sponsors }: Props) {
  if (role === "text") {
    return (
      <TextField value={value?.type === "text" ? value.text : ""} onChange={(text) => onChange({ type: "text", text })}>
        <Label>{label}</Label>
        <Input maxLength={500} />
      </TextField>
    );
  }
  const files = media.filter((m) => m.type === role);
  const options = [
    { value: "none", label: t.overlays.nothing },
    ...(role === "image" ? sponsors.map((s) => ({ value: `sponsor:${s.id}`, label: fmt(t.overlays.sponsorOption, { name: s.name }) })) : []),
    ...files.map((m) => ({ value: `media:${m.id}`, label: fmt(role === "image" ? t.overlays.imageOption : t.overlays.videoOption, { name: m.name }) })),
  ];
  const current = value?.type === "sponsor" ? `sponsor:${value.sponsorId}` : value?.type === "media" ? `media:${value.mediaId}` : "none";
  // A file or sponsor that is no longer in the list (someone else's) still shows up, so it is not silently dropped.
  if (!options.some((o) => o.value === current)) options.push({ value: current, label: current.startsWith("sponsor:") ? fmt(t.overlays.sponsorOption, { name: "…" }) : "…" });
  return (
    <SelectField
      label={label}
      value={current}
      options={options}
      onChange={(v) => {
        if (v === "none") return onChange(null);
        const [kind, id] = [v.slice(0, v.indexOf(":")), v.slice(v.indexOf(":") + 1)];
        onChange(kind === "sponsor" ? { type: "sponsor", sponsorId: id } : { type: "media", mediaId: id });
      }}
    />
  );
}
